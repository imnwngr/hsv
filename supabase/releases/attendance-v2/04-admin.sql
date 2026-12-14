-- 04/04. Activate v2 only after the complete data + verification surface exists.
begin;
set local lock_timeout = '5s';
set local search_path = pg_catalog;
do $$
begin
  if to_regprocedure('attendance_private.prune_staff(integer)') is null
     or to_regclass('attendance_private.pending_checkins') is null
     or to_regclass('attendance_private.staff_operations') is null
     or to_regprocedure('attendance_private.record_v2(attendance_private.records)') is null
     or public.account_role_capabilities()->>'version' is distinct from '2'
     or to_regprocedure('public.attendance_request_staff_qr(text,text,uuid,text,text,text)') is null
     or to_regprocedure('public.attendance_refresh_staff_qr(text,text,uuid,text,uuid,integer)') is null
     or to_regprocedure('public.attendance_staff_status(text,text,uuid,text)') is null
     or to_regprocedure('public.attendance_staff_events()') is null
     or to_regprocedure('public.attendance_scanner_status(text)') is null
     or to_regprocedure('public.attendance_staff_preview(text,text)') is null
     or to_regprocedure('public.attendance_staff_confirm(text,text,uuid,integer,uuid,uuid)') is null then
    raise exception 'Attendance verification prerequisites missing';
  end if;
  if public.attendance_capabilities()->>'version' is distinct from '1'
     or to_regprocedure('public.attendance_requirements(text)') is not null then
    raise exception 'Attendance administration already applied or partially installed; do not replay';
  end if;
end $$;

create function attendance_private.require_editor() returns void
language plpgsql set search_path='' as $$
begin
  perform pg_advisory_xact_lock_shared(194827,112);
  if not coalesce(public.can_edit_content(),false) then
    raise exception 'permission_denied' using errcode='42501';
  end if;
end $$;

create function public.attendance_requirements(p_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform attendance_private.require_editor();
  return (select q.methods from attendance_private.requirements q
            join public.events e on e.id=q.event_id where e.code=p_code);
end $$;

create function attendance_private.admin_record(r attendance_private.records) returns jsonb
language sql stable set search_path='' as $$
  select attendance_private.record_v2(r) || jsonb_build_object(
    'staff_verified_by',r.staff_verified_by,'staff_name',r.staff_name,'history','[]'::jsonb)
$$;

create or replace function public.attendance_results(p_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
begin
  perform attendance_private.require_editor();
  return coalesce((
    select jsonb_agg(attendance_private.admin_record(r) order by r.created_at,r.id)
    from attendance_private.records r join public.events e on e.id=r.event_id
    where e.code=p_code
  ),'[]'::jsonb);
end $$;

create function public.attendance_pending(p_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare t timestamptz;
begin
  perform attendance_private.require_editor();
  t:=clock_timestamp();
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id',p.id,'full_name',p.full_name,'student_id',p.student_id,
      'invitation_id',p.invitation_id,'created_at',p.created_at,'expires_at',p.expires_at
    ) order by p.created_at,p.id)
    from attendance_private.pending_checkins p join public.events e on p.event_id=e.id
    where e.code=p_code and e.status='published' and e.event_type='invitation'
      and attendance_private.staff_state(e.attendance_config,t)='open'
      and p.state='pending' and p.expires_at>t
      and p.invitation_id=attendance_private.group_link(e.id,p.alias)
  ),'[]'::jsonb);
end $$;

-- Each list has its own stable (time,id) order; both advance by the same offset.
-- A NULL record id deliberately fetches *only* this event's unlinked attempts.
create function public.attendance_history(
  p_code text,p_record_id uuid,p_offset integer default 0,p_limit integer default 50
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  eid uuid; page_size integer:=least(greatest(coalesce(p_limit,50),1),100);
  page_start integer:=greatest(0,coalesce(p_offset,0));
  changes jsonb; attempts jsonb; more boolean;
begin
  perform attendance_private.require_editor();
  select e.id into eid from public.events e where e.code=p_code;
  if eid is null or (p_record_id is not null and not exists(
     select 1 from attendance_private.records where event_id=eid and id=p_record_id
  )) then raise exception 'event_unavailable' using errcode='P0002'; end if;
  select coalesce(jsonb_agg(to_jsonb(h) order by h.changed_at desc,h.id desc),'[]'::jsonb)
    into changes from (
      select id,changed_at,old_name,new_name,old_student_id,new_student_id,reason,kind,actor_id
      from attendance_private.edits where record_id=p_record_id
      order by changed_at desc,id desc limit page_size+1 offset page_start
    ) h;
  select coalesce(jsonb_agg(to_jsonb(a) order by a.server_time desc,a.id desc),'[]'::jsonb)
    into attempts from (
      select id,event_id,record_id,operation_id,replayed,student_id,method,round,
             server_time,captured_at,fixation,distance_m,client_ip,user_agent,actor_id,outcome,error_code
      from attendance_private.attempts where event_id=eid and record_id is not distinct from p_record_id
      order by server_time desc,id desc limit page_size+1 offset page_start
    ) a;
  more:=jsonb_array_length(changes)>page_size or jsonb_array_length(attempts)>page_size;
  return jsonb_build_object('edits',changes-page_size,'attempts',attempts-page_size,'has_more',more);
end $$;

create function public.attendance_admin_correct_student_id(
  p_code text,p_record_id uuid,p_revision bigint,p_name text,p_student_id text,p_reason text
) returns jsonb language plpgsql security definer set search_path='' as $$
declare
  eid uuid; r attendance_private.records; sid text:=upper(attendance_private.trim_identity(p_student_id));
  full_value text:=attendance_private.trim_identity(p_name); reason_value text:=nullif(attendance_private.trim_identity(p_reason),''); id_changed boolean;
begin
  perform pg_advisory_xact_lock_shared(194827,112);
  if not coalesce(public.can_edit_content(),false) then
    return '{"ok":false,"error":"permission_denied"}'::jsonb;
  end if;
  select id into eid from public.events where code=p_code for no key update;
  select * into r from attendance_private.records where event_id=eid and id=p_record_id for update;
  if r.id is null or p_revision is distinct from r.revision then
    return '{"ok":false,"error":"stale_record"}'::jsonb;
  end if;
  if sid is null or sid !~ '^[A-Z0-9][A-Z0-9._-]{2,29}$' then
    return '{"ok":false,"error":"invalid_student_id"}'::jsonb;
  end if;
  if full_value is null or length(full_value) not between 2 and 120 then
    return '{"ok":false,"error":"invalid_name"}'::jsonb;
  end if;
  id_changed:=sid<>r.student_id;
  if (id_changed and (reason_value is null or reason_value !~ '[^[:space:]]'))
     or length(reason_value)>1000 then
    return '{"ok":false,"error":"correction_reason_required"}'::jsonb;
  end if;
  if not id_changed and r.full_name=full_value then
    return '{"ok":false,"error":"no_change"}'::jsonb;
  end if;
  insert into attendance_private.edits(record_id,old_name,new_name,old_student_id,new_student_id,kind,reason,actor_id)
    values(r.id,r.full_name,full_value,r.student_id,sid,
      case when id_changed then 'student_id' else 'admin_name' end,reason_value,auth.uid());
  update attendance_private.records
    set full_name=full_value,student_id=sid,revision=revision+1,updated_at=clock_timestamp()
    where id=r.id returning * into r;
  return jsonb_build_object('ok',true,'record',attendance_private.admin_record(r));
exception
  when unique_violation then return '{"ok":false,"error":"conflict_mssv"}'::jsonb;
  when others then return '{"ok":false,"error":"internal_error"}'::jsonb;
end $$;

-- Invoker only: the database owner/authorized maintenance role, not app users.
create function attendance_private.prune(p_limit integer default 1000) returns jsonb
language plpgsql set search_path='' as $$
declare
  cfg attendance_private.retention; t timestamptz:=clock_timestamp();
  lim integer:=greatest(1,least(10000,coalesce(p_limit,1000)));
  attempts_removed integer; tokens_removed integer; staff jsonb;
begin
  select * into strict cfg from attendance_private.retention where id;
  delete from attendance_private.attempts where id in (
    select id from attendance_private.attempts where server_time<t-cfg.audit_ttl
    order by server_time,id limit lim for update skip locked
  );
  get diagnostics attempts_removed = row_count;
  delete from attendance_private.tokens where token in (
    select token from attendance_private.tokens where expires_at<t-cfg.token_age
    order by expires_at limit lim for update skip locked
  );
  get diagnostics tokens_removed = row_count;
  staff:=attendance_private.prune_staff(lim);
  return jsonb_build_object('attempts',attempts_removed,'self_tokens',tokens_removed,'staff',staff);
end $$;

revoke all on all functions in schema attendance_private from public,anon,authenticated,service_role;
revoke all on all tables in schema attendance_private from public,anon,authenticated,service_role;
revoke all on all sequences in schema attendance_private from public,anon,authenticated,service_role;
revoke all on function public.attendance_results(text),public.attendance_pending(text),
  public.attendance_requirements(text),public.attendance_history(text,uuid,integer,integer),
  public.attendance_admin_correct_student_id(text,uuid,bigint,text,text,text)
  from public,anon,authenticated,service_role;
grant execute on function public.attendance_results(text),public.attendance_pending(text),
  public.attendance_requirements(text),public.attendance_history(text,uuid,integer,integer),
  public.attendance_admin_correct_student_id(text,uuid,bigint,text,text,text)
  to authenticated;

create or replace function public.attendance_capabilities() returns jsonb
language sql immutable set search_path='' as $$
  select '{"version":2,"duration_minutes":true,"staff_verified":true,"audit":true,"student_locked":true}'::jsonb
$$;
revoke all on function public.attendance_capabilities() from public,anon,authenticated,service_role;
grant execute on function public.attendance_capabilities() to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
