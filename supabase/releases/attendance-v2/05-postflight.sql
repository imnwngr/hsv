-- Read-only after 01..04; compare the final aggregate rows with 00 under a write freeze.
begin read only;
set local timezone='UTC';
select current_setting('server_version') as postgres_version,
       current_database() as database_name, current_user as operator,
       public.hsv4_capabilities() as hsv4,public.account_role_capabilities() as account_roles,
       to_regclass('supabase_migrations.schema_migrations') as ledger,
       to_regprocedure('public.can_staff_verify()') as role_step,
       to_regclass('attendance_private.requirements') as core_step,
       to_regclass('attendance_private.pending_checkins') as staff_step,
       to_regprocedure('public.attendance_requirements(text)') as admin_step;
-- The ledger is not present in every disposable database.
do $$ declare entry record;
begin
  if to_regclass('supabase_migrations.schema_migrations') is null then
    raise notice 'No migration ledger: isolated fixture only; STOP for an actual rollout';
  else
    for entry in select version,name from supabase_migrations.schema_migrations order by version loop
      raise notice 'Migration %: %',entry.version,entry.name;
    end loop;
  end if;
end $$;
select p.oid::regprocedure as signature,p.prosecdef as security_definer,p.proconfig,
       md5(pg_get_functiondef(p.oid)) as definition_md5,
       has_function_privilege('anon',p.oid,'EXECUTE') as anon_execute,
       has_function_privilege('authenticated',p.oid,'EXECUTE') as authenticated_execute,
       has_function_privilege('service_role',p.oid,'EXECUTE') as service_execute
from pg_proc p join pg_namespace n on p.pronamespace=n.oid
where p.prokind='f' and
  (n.nspname='attendance_private' or (n.nspname='public' and (
    p.proname like 'attendance_%' or p.proname in (
      'save_event','duplicate_event','is_admin','can_edit_content','can_staff_verify',
      'set_account_role','set_editor_role','begin_account_add','finish_account_add',
      'begin_editor_add','finish_editor_add','effective_role','role_directory','account_role_capabilities'
    ))))
order by 1;
select n.nspname,c.relname,c.relrowsecurity as rls,
       has_table_privilege('anon',c.oid,'SELECT,UPDATE,DELETE,INSERT') as anon_access,
       has_table_privilege('authenticated',c.oid,'SELECT,UPDATE,DELETE,INSERT') as auth_access,
       (select array_agg(a.attname||' '||format_type(a.atttypid,a.atttypmod) order by a.attnum)
          from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped) as columns,
       (select array_agg(pg_get_constraintdef(k.oid) order by k.conname)
          from pg_constraint k where k.conrelid=c.oid) as constraints_including_fk,
       (select array_agg(pg_get_indexdef(i.indexrelid) order by i.indexrelid)
          from pg_index i where i.indrelid=c.oid) as indexes,
       (select array_agg(pg_get_triggerdef(t.oid) order by t.tgname)
          from pg_trigger t where t.tgrelid=c.oid and not t.tgisinternal) as triggers,
       (select array_agg(p.polname order by p.polname) from pg_policy p where p.polrelid=c.oid) as policies
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind='r' and (n.nspname='attendance_private'
  or (n.nspname='public' and c.relname in (
    'events','event_guests','invitation_aliases','admin_users','editor_users','editor_add_operations'
  )))
order by 1,2;

do $$
declare spec record; f oid; a name;
begin
  if not coalesce(public.hsv4_capabilities() @>
      '{"version":4,"duplicate_event":true,"attendance":{"version":2,"duration_minutes":true,
        "staff_verified":true,"audit":true,"student_locked":true}}'::jsonb,false)
      or not coalesce(public.account_role_capabilities() @>
      '{"version":2,"staff":true,"admin_assignment":true,"last_admin_guard":true}'::jsonb,false)
      or public.hsv4_capabilities()->'attendance' is distinct from public.attendance_capabilities() then
    raise exception 'Release capabilities incomplete';
  end if;
  if exists(select 1 from public.admin_users a join public.editor_users b using(user_id)) then
    raise exception 'Conflicting memberships';
  end if;
  if not exists(select 1 from public.admin_users u where attendance_private.account_enabled(u.user_id)) then
    raise warning 'No active Admin: STOP before enabling account changes';
  end if;
  -- One exact overload per name. No stale routine may bypass the body checks.
  for spec in select * from (values
      ('public.attendance_status(text,text)','student'),
      ('public.attendance_own(text,uuid,text)','student'),
      ('public.attendance_edit(text,uuid,text,text,text)','student'),
      ('public.attendance_submit(text,text,uuid,text,text,text,text,jsonb)','student'),
      ('public.attendance_request_staff_qr(text,text,uuid,text,text,text)','student'),
      ('public.attendance_refresh_staff_qr(text,text,uuid,text,uuid,integer)','student'),
      ('public.attendance_staff_status(text,text,uuid,text)','student'),
      ('public.attendance_display(text)','signed'),
      ('public.attendance_results(text)','signed'),
      ('public.attendance_pending(text)','signed'),
      ('public.attendance_requirements(text)','signed'),
      ('public.attendance_history(text,uuid,integer,integer)','signed'),
      ('public.attendance_admin_correct_student_id(text,uuid,bigint,text,text,text)','signed'),
      ('public.attendance_staff_events()','signed'),
      ('public.attendance_scanner_status(text)','signed'),
      ('public.attendance_staff_preview(text,text)','signed'),
      ('public.attendance_staff_confirm(text,text,uuid,integer,uuid,uuid)','signed'),
      ('public.effective_role()','signed'),
      ('public.can_staff_verify()','signed'),
      ('public.role_directory()','signed'),
      ('public.editor_add_recovery()','signed'),
      ('public.account_add_recovery()','signed'),
      ('public.set_account_role(uuid,uuid,text,text)','edge'),
      ('public.set_editor_role(uuid,uuid,boolean)','edge'),
      ('public.begin_account_add(uuid,text,uuid,boolean,text)','edge'),
      ('public.finish_account_add(uuid,text,uuid,uuid)','edge'),
      ('public.begin_editor_add(uuid,text,uuid,boolean)','edge'),
      ('public.finish_editor_add(uuid,text,uuid,uuid)','edge'),
      ('public.attendance_capabilities()','shared'),
      ('public.account_role_capabilities()','shared'),
      ('public.is_admin()','shared'),
      ('public.can_edit_content()','shared')
  ) v(signature,audience) loop
    f:=to_regprocedure(spec.signature);
    if f is null or (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
        and p.proname=split_part(split_part(spec.signature,'.',2),'(',1))<>1 then
      raise exception 'Missing or unexpected overload for %',spec.signature;
    end if;
    if has_function_privilege('anon',f,'EXECUTE') is distinct from (spec.audience in ('student','shared'))
       or has_function_privilege('authenticated',f,'EXECUTE') is distinct from (spec.audience<>'edge')
       or has_function_privilege('service_role',f,'EXECUTE') is distinct from (spec.audience in ('edge','shared'))
       or exists(select 1 from pg_proc p where p.oid=f and
             (not coalesce('search_path=""'=any(p.proconfig),false)
              or exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) x
                where x.grantee=0 and x.privilege_type='EXECUTE'))) then
      raise exception 'Incorrect EXECUTE/search_path for %',spec.signature;
    end if;
  end loop;
  if (select count(*) from pg_proc p where p.pronamespace='public'::regnamespace
       and starts_with(p.proname,'attendance_'))<>18 then
    raise exception 'Unreviewed Attendance RPC; inspect inventory';
  end if;
  if exists(select 1 from pg_class c where c.relnamespace='attendance_private'::regnamespace
        and c.relkind in ('r','p') and not c.relrowsecurity) then
    raise exception 'RLS not enabled on private storage';
  end if;
  foreach a in array array['anon','authenticated','service_role'] loop
    if has_schema_privilege(a,'attendance_private','USAGE,CREATE') or exists(
      select 1 from pg_class c where c.relnamespace='attendance_private'::regnamespace
       and ((c.relkind in ('r','p','v','m') and
            (has_table_privilege(a,c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER,REFERENCES')
              or has_any_column_privilege(a,c.oid,'SELECT,INSERT,UPDATE,REFERENCES')))
         or (c.relkind='S' and has_sequence_privilege(a,c.oid,'USAGE,SELECT,UPDATE')))
    ) or exists(
      select 1 from pg_proc p where p.pronamespace='attendance_private'::regnamespace
        and has_function_privilege(a,p.oid,'EXECUTE')
    ) then raise exception 'Unexpected private access for %',a; end if;
  end loop;
  if exists(select 1 from public.events e
     left join attendance_private.requirements q on q.event_id=e.id
     where attendance_private.config_error(e) is not null or (
      e.attendance_config->'enabled'='true'::jsonb and q.methods<>attendance_private.methods(e.attendance_config))
  ) or exists(
    select 1 from attendance_private.records r
    left join attendance_private.requirements q on q.event_id=r.event_id
    where q.event_id is null
       or (q.methods->>'staff_verified')::boolean<>(r.staff_verified_at is not null)
       or ((q.methods->>'self_checkin')::boolean=false and (r.round_one_at is not null or r.round_two_at is not null))
       or attendance_private.record_v2(r)->'attendance_completed' is null
  ) then raise exception 'Invalid configuration, evidence or frozen criteria'; end if;
end $$;

select
  (select count(*) from attendance_private.records where staff_verified_at is not null) as staff_records,
  (select count(*) from attendance_private.requirements) as locked_events,
  (select count(*) from attendance_private.records r
    where attendance_private.record_v2(r)->'attendance_completed'='true'::jsonb) as completed,
  (select count(*) from attendance_private.attempts) as audited_attempts,
  (select count(*) from public.editor_users where member_role='staff') as staff_accounts;
-- Aggregate fingerprints only. Never export the source rows or per-person hashes.
-- Use a write freeze and identical timezone/encoding on both sides.
with snapshot(kind,id,payload) as (
  select 'events',id::text,to_jsonb(e) from public.events e
  union all select 'guests',id::text,to_jsonb(g) from public.event_guests g
  union all select 'aliases',id::text,to_jsonb(a) from public.invitation_aliases a
  union all select 'admins',user_id::text,to_jsonb(u) from public.admin_users u
  union all select 'editors',user_id::text,to_jsonb(u)-'member_role' from public.editor_users u
  union all select 'attendance',id::text,
    jsonb_build_array(id,event_id,invitation_id,browser_id,key_hash,full_name,student_id,
                      round_one_at,round_two_at,created_at,updated_at)
    from attendance_private.records
  union all select 'edits',id::text,
    jsonb_build_array(id,record_id,changed_at,old_name,new_name,old_student_id,new_student_id)
    from attendance_private.edits
)
select groups.kind,count(s.id) as row_count,
  encode(sha256(convert_to(coalesce(string_agg(encode(sha256(convert_to(s.payload::text,'UTF8')),'hex'),
      '' order by s.id),'') ,'UTF8')),'hex') as sha256
from (values('events'),('guests'),('aliases'),('admins'),('editors'),('attendance'),('edits')) groups(kind)
  left join snapshot s using(kind)
group by groups.kind order by groups.kind;
commit;
