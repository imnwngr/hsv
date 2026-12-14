-- Attendance 2.0 / 01. Extend the existing account ledger, not per-event assignments.
-- Apply only after the reviewed role-management baseline. No invitation is sent here.
begin;
set local lock_timeout = '5s';
select pg_advisory_xact_lock(194827,112);
lock table public.admin_users, public.editor_users, public.editor_add_operations in share row exclusive mode;

do $$
begin
  if to_regprocedure('public.account_role_capabilities()') is null
    or to_regprocedure('public.finish_account_add(uuid,text,uuid,uuid)') is null
    or to_regprocedure('public.hsv4_capabilities()') is null
    or to_regnamespace('attendance_private') is null then
    raise exception 'Missing HSV4 / account role management baseline';
  end if;
  if public.account_role_capabilities()->>'version' is distinct from '1'
    or to_regprocedure('public.can_staff_verify()') is not null
    or to_regclass('attendance_private.role_history') is not null then
    raise exception 'Roles v2 already applied or partial; do not replay';
  end if;
  if exists (select 1 from public.admin_users a join public.editor_users e using(user_id)) then
    raise exception 'Resolve overlapping memberships before upgrading; no roles changed';
  end if;
end $$;

-- No rows move. Existing editor rows and older, explicitly Editor-only inserts remain Editor.
alter table public.editor_users add column member_role text not null default 'editor'
  check(member_role in ('editor','staff'));
alter table public.editor_add_operations drop constraint editor_add_operations_requested_role_check;
alter table public.editor_add_operations add constraint editor_add_operations_requested_role_check
  check(requested_role in ('admin','editor','staff'));

create table attendance_private.role_history (
  id bigint generated always as identity primary key,
  changed_at timestamptz not null default clock_timestamp(),
  actor_id uuid not null, subject_id uuid not null,
  old_role text check (old_role in ('admin','editor','staff')),
  new_role text check (new_role in ('admin','editor','staff')),
  check(old_role is distinct from new_role)
);
create index role_history_subject on attendance_private.role_history(subject_id,changed_at desc,id desc);
alter table attendance_private.role_history enable row level security;
revoke all on attendance_private.role_history from public,anon,authenticated,service_role;
revoke all on sequence attendance_private.role_history_id_seq from public,anon,authenticated,service_role;
revoke insert,update,delete,truncate on public.admin_users,public.editor_users from public,anon,authenticated,service_role;
revoke all on public.editor_add_operations from public,anon,authenticated,service_role;

-- Assigned membership is used for recovery/revocation even for a disabled account.
-- Authorization additionally requires a current, eligible Auth user.
create function attendance_private.assigned_role(p_user uuid) returns text
language sql stable set search_path='' as $$
  select case when exists(select 1 from public.admin_users where user_id=p_user) then 'admin'
    else (select member_role from public.editor_users where user_id=p_user) end
$$;
create function attendance_private.account_enabled(p_user uuid) returns boolean
language sql stable set search_path='' as $$
  select exists(select 1 from auth.users where id=p_user and not coalesce(is_anonymous,false)
    and (banned_until is null or banned_until<=statement_timestamp()))
$$;

create or replace function public.effective_role() returns text
language sql stable security definer set search_path='' as $$
  select case when attendance_private.account_enabled(auth.uid())
    then attendance_private.assigned_role(auth.uid()) end
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.effective_role()='admin',false)
$$;
create or replace function public.can_edit_content() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.effective_role() in ('admin','editor'),false)
$$;
create function public.can_staff_verify() returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(public.effective_role() in ('admin','staff'),false)
$$;

create or replace function public.role_directory() returns table(user_id uuid,email text,role text,status text)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.can_edit_content() then raise exception 'Content access required' using errcode='42501'; end if;
  return query
    select u.id,u.email::text,case when a.user_id is not null then 'admin' else e.member_role end,
      case when u.email_confirmed_at is not null then 'confirmed'
           when u.invited_at is not null then 'invited' else 'unconfirmed' end
    from auth.users u left join public.admin_users a on a.user_id=u.id
      left join public.editor_users e on e.user_id=u.id
    where a.user_id is not null or e.user_id is not null order by lower(u.email),u.id;
end $$;

-- The only role mutation path. All callers hold the same advisory lock and validate
-- the actual Edge-authenticated actor. Never bind a Staff invitation to Editor.
create function attendance_private.write_role(p_actor uuid,p_target uuid,p_before text,p_after text)
returns void language plpgsql set search_path='' as $$
begin
  if p_before is not distinct from p_after then return; end if;
  if p_before='admin' then
    delete from public.admin_users where user_id=p_target;
  elsif p_before is not null and (p_after is null or p_after='admin') then
    delete from public.editor_users where user_id=p_target;
  end if;
  if p_after='admin' then
    insert into public.admin_users(user_id) values(p_target);
  elsif p_after is not null then
    insert into public.editor_users(user_id,member_role) values(p_target,p_after)
      on conflict(user_id) do update set member_role=excluded.member_role;
  end if;
  insert into attendance_private.role_history(actor_id,subject_id,old_role,new_role)
    values(p_actor,p_target,p_before,p_after);
end $$;

create or replace function public.set_account_role(p_actor uuid,p_target uuid,p_role text,p_expected_role text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare existing_role text;
begin
  perform pg_advisory_xact_lock(194827,112);
  lock table public.admin_users in share row exclusive mode;
  if attendance_private.assigned_role(p_actor) is distinct from 'admin'
    or not attendance_private.account_enabled(p_actor) then
    raise exception 'Admin required' using errcode='42501';
  end if;
  if (p_role is not null and p_role not in ('admin','editor','staff'))
    or p_expected_role is null or p_expected_role not in ('admin','editor','staff') then
    raise exception 'Invalid role' using errcode='22023';
  end if;
  existing_role:=attendance_private.assigned_role(p_target);
  if existing_role is distinct from p_expected_role then return '{"state":"role_changed"}'::jsonb; end if;
  if p_role is not null and not attendance_private.account_enabled(p_target) then
    return '{"state":"account_ineligible"}'::jsonb;
  end if;
  if existing_role='admin' and p_role is distinct from 'admin' and not exists (
    select 1 from public.admin_users a join auth.users u on u.id=a.user_id
    where a.user_id<>p_target and u.email_confirmed_at is not null
      and attendance_private.account_enabled(a.user_id)
  ) then return '{"state":"last_admin"}'::jsonb; end if;
  if p_role is not distinct from existing_role then
    return jsonb_build_object('state','unchanged','role',p_role);
  end if;
  perform attendance_private.write_role(p_actor,p_target,existing_role,p_role);
  update public.editor_add_operations set state='revoked',lease=null,lease_until=null,updated_at=clock_timestamp()
    where target=p_target or email in (select lower(email) from auth.users where id=p_target);
  return jsonb_build_object('state',case when p_role is null then 'revoked' else 'updated' end,'role',p_role);
end $$;

create or replace function public.begin_account_add(p_actor uuid,p_email text,p_request_id uuid,p_allow_invite boolean,p_role text)
returns jsonb language plpgsql security definer set search_path='' as $$
declare email_value text:=lower(btrim(p_email)); target_user auth.users; op public.editor_add_operations;
  token uuid:=gen_random_uuid(); existing_role text;
begin
  perform pg_advisory_xact_lock(194827,112);
  lock table public.admin_users in share row exclusive mode;
  if not exists(select 1 from public.admin_users a join auth.users u on u.id=a.user_id where a.user_id=p_actor
    and not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until<=clock_timestamp())) then
    raise exception 'Admin required' using errcode='42501';
  end if;
  if p_role is null or p_role not in ('admin','editor','staff') or p_request_id is null or email_value is null
    or length(email_value)>254 or email_value !~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$' then
    raise exception 'Invalid email/request/role' using errcode='22023';
  end if;
  if (select count(*) from auth.users where lower(email)=email_value)>1 then return jsonb_build_object('state','ambiguous_account'); end if;
  select * into target_user from auth.users where lower(email)=email_value;
  if target_user.id is not null and (coalesce(target_user.is_anonymous,false) or target_user.banned_until>clock_timestamp()) then
    return jsonb_build_object('state','account_ineligible');
  end if;
  existing_role:=attendance_private.assigned_role(target_user.id);
  select * into op from public.editor_add_operations where email=email_value for update;
  if op.request_id=p_request_id and (op.requested_role<>p_role or op.state='revoked'
    or (op.state='granted' and existing_role is distinct from p_role)) then return jsonb_build_object('state','role_changed'); end if;
  if existing_role is not null then
    if existing_role<>p_role then return jsonb_build_object('state','role_conflict'); end if;
    return jsonb_build_object('state','already_'||existing_role,'role',existing_role,'account_status',
      case when target_user.email_confirmed_at is not null then 'confirmed' when target_user.invited_at is not null then 'invited' else 'unconfirmed' end);
  end if;
  if op.lease is not null and op.lease_until>clock_timestamp() then return jsonb_build_object('state','processing'); end if;
  -- Recovery must preserve the role originally chosen, even after a lost invitation response.
  if op.email is not null and op.state not in ('granted','revoked') and op.requested_role<>p_role then
    return jsonb_build_object('state','role_conflict');
  end if;
  if target_user.id is null and op.email is not null then
    update public.editor_add_operations set state='delivery_unknown',lease=null,lease_until=null,updated_at=clock_timestamp() where email=email_value;
    return jsonb_build_object('state','delivery_unknown');
  end if;
  if target_user.id is null and not coalesce(p_allow_invite,false) then return jsonb_build_object('state','invitation_not_ready'); end if;
  insert into public.editor_add_operations(email,actor,request_id,lease,lease_until,state,target,requested_role)
    values(email_value,p_actor,p_request_id,token,clock_timestamp()+interval '90 seconds',case when target_user.id is null then 'sending' else 'granting' end,target_user.id,p_role)
    on conflict(email) do update set actor=excluded.actor,request_id=excluded.request_id,lease=excluded.lease,
      lease_until=excluded.lease_until,state=excluded.state,target=excluded.target,requested_role=excluded.requested_role,updated_at=clock_timestamp();
  return jsonb_build_object('state',case when target_user.id is null then 'invite' else 'grant' end,'lease',token,'target',target_user.id,'role',p_role);
end $$;

create or replace function public.finish_account_add(p_actor uuid,p_email text,p_lease uuid,p_target uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare email_value text:=lower(btrim(p_email)); op public.editor_add_operations; target_user auth.users; existing_role text;
begin
  perform pg_advisory_xact_lock(194827,112);
  lock table public.admin_users in share row exclusive mode;
  select * into op from public.editor_add_operations where email=email_value for update;
  if op.state='revoked' then return jsonb_build_object('state','role_changed'); end if;
  if op.email is null or op.lease is distinct from p_lease or op.lease is null or op.actor is distinct from p_actor then return jsonb_build_object('state','processing'); end if;
  if not exists(select 1 from public.admin_users a join auth.users u on u.id=a.user_id where a.user_id=p_actor
    and not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until<=clock_timestamp())) then
    update public.editor_add_operations set state='grant_failed',lease=null,lease_until=null,updated_at=clock_timestamp() where email=email_value;
    return jsonb_build_object('state','grant_failed');
  end if;
  if p_target is null then
    update public.editor_add_operations set state='delivery_unknown',lease=null,lease_until=null,updated_at=clock_timestamp() where email=email_value;
    return jsonb_build_object('state','delivery_unknown');
  end if;
  select * into target_user from auth.users where id=p_target and lower(email)=email_value;
  existing_role:=attendance_private.assigned_role(p_target);
  if target_user.id is null or (op.target is not null and op.target<>p_target)
    or coalesce(target_user.is_anonymous,false) or target_user.banned_until>clock_timestamp()
    or (existing_role is not null and existing_role<>op.requested_role) then
    update public.editor_add_operations set state='grant_failed',lease=null,lease_until=null,updated_at=clock_timestamp() where email=email_value;
    return jsonb_build_object('state','grant_failed');
  end if;
  begin
    perform attendance_private.write_role(p_actor,p_target,existing_role,op.requested_role);
    update public.editor_add_operations set state='granted',target=p_target,lease=null,lease_until=null,updated_at=clock_timestamp() where email=email_value;
  exception when others then
    update public.editor_add_operations set state='grant_failed',target=p_target,lease=null,lease_until=null,updated_at=clock_timestamp() where email=email_value;
    return jsonb_build_object('state','grant_failed');
  end;
  return jsonb_build_object('state','granted','role',op.requested_role,'account_status',
    case when target_user.email_confirmed_at is not null then 'confirmed' when target_user.invited_at is not null then 'invited' else 'unconfirmed' end);
end $$;

-- Preserve the service-only legacy Editor entry point. A stale Editor screen
-- must never demote, grant, overwrite, revoke, or recover a Staff membership.
create or replace function public.set_editor_role(p_actor uuid,p_target uuid,p_grant boolean)
returns void language plpgsql security definer set search_path='' as $$
declare current_role_name text;
begin
  perform pg_advisory_xact_lock(194827,112);
  lock table public.admin_users in share row exclusive mode;
  if attendance_private.assigned_role(p_actor) is distinct from 'admin'
     or not attendance_private.account_enabled(p_actor) then
    raise exception 'Admin required' using errcode='42501';
  end if;
  current_role_name:=attendance_private.assigned_role(p_target);
  if current_role_name in ('admin','staff') then
    raise exception 'Not an Editor target' using errcode='42501';
  end if;
  if p_grant is true then
    if not attendance_private.account_enabled(p_target) then
      raise exception 'Account not found' using errcode='22023';
    end if;
    if current_role_name is not null then raise exception 'Already Editor' using errcode='23505'; end if;
    if exists(select 1 from public.editor_add_operations o join auth.users u on lower(u.email)=o.email
              where u.id=p_target and o.requested_role<>'editor') then
      raise exception 'Role changed' using errcode='42501';
    end if;
    perform attendance_private.write_role(p_actor,p_target,null,'editor');
  elsif p_grant is false then
    if current_role_name is distinct from 'editor' then raise exception 'Editor not found' using errcode='22023'; end if;
    perform public.set_account_role(p_actor,p_target,null,'editor');
  else raise exception 'Action required' using errcode='22023'; end if;
end $$;

create or replace function public.editor_add_recovery()
returns table(email text,state text,updated_at timestamptz)
language plpgsql stable security definer set search_path='' as $$
begin
  if not public.is_admin() then raise exception 'Admin required' using errcode='42501'; end if;
  return query select o.email,o.state,o.updated_at from public.editor_add_operations o
    where o.requested_role='editor' and o.state not in ('granted','revoked')
      and not exists(select 1 from auth.users u join public.editor_users e on e.user_id=u.id where lower(u.email)=o.email)
    order by o.updated_at desc;
end $$;

create or replace function public.account_role_capabilities() returns jsonb
language sql immutable set search_path='' as $$
  select '{"version":2,"admin_assignment":true,"last_admin_guard":true,"staff":true}'::jsonb
$$;

revoke all on function attendance_private.assigned_role(uuid),attendance_private.account_enabled(uuid),
  attendance_private.write_role(uuid,uuid,text,text) from public,anon,authenticated,service_role;
revoke all on function public.set_editor_role(uuid,uuid,boolean),public.set_account_role(uuid,uuid,text,text),
  public.begin_account_add(uuid,text,uuid,boolean,text),public.finish_account_add(uuid,text,uuid,uuid),
  public.begin_editor_add(uuid,text,uuid,boolean),public.finish_editor_add(uuid,text,uuid,uuid),
  public.is_admin(),public.effective_role(),public.can_edit_content(),public.can_staff_verify(),
  public.role_directory(),public.editor_add_recovery(),public.account_add_recovery(),
  public.account_role_capabilities() from public,anon,authenticated,service_role;
grant execute on function public.set_editor_role(uuid,uuid,boolean),public.set_account_role(uuid,uuid,text,text),
  public.begin_account_add(uuid,text,uuid,boolean,text),public.finish_account_add(uuid,text,uuid,uuid),
  public.begin_editor_add(uuid,text,uuid,boolean),public.finish_editor_add(uuid,text,uuid,uuid) to service_role;
grant execute on function public.is_admin(),public.can_edit_content(),public.account_role_capabilities()
  to anon,authenticated,service_role;
grant execute on function public.effective_role(),public.can_staff_verify(),public.role_directory(),
  public.editor_add_recovery(),public.account_add_recovery() to authenticated;
notify pgrst,'reload schema';
commit;
