-- Read only. Inspect results and provider ledger before any authorized release.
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

select
  (select count(*) from (select 1 from attendance_private.records
     group by event_id,upper(btrim(student_id)) having count(*)>1) conflicts) as duplicate_normalized_ids,
  (select count(*) from attendance_private.records r left join public.event_guests g
     on g.id=r.invitation_id and g.event_id=r.event_id
     where r.invitation_id is not null and (g.id is null or g.kind<>'group')) as inconsistent_links,
  (select count(*) from attendance_private.records where invitation_id is null) as detached_historical_invitations,
  (select count(*) from public.events e where not coalesce(e.attendance_config->'enabled'='true'::jsonb,false)
     and exists(select 1 from attendance_private.records r where r.event_id=e.id)) as disabled_with_history,
  (select count(*) from public.events where attendance_config is not null
     and not attendance_config?'duration_minutes') as legacy_missing_duration,
  (select count(*) from public.admin_users a join public.editor_users b using(user_id)) as overlapping_roles,
  (select count(*) from public.admin_users a join auth.users u on u.id=a.user_id
     where not coalesce(u.is_anonymous,false) and (u.banned_until is null or u.banned_until<=now())) as active_admins,
  (select count(*) from public.editor_add_operations where state not in ('granted','revoked')) as pending_role_operations;

-- Read-only validation of existing v1 configuration, catching malformed individual
-- rows instead of exposing row contents. 02 revalidates under lock before commit.
do $$
declare e public.events; c jsonb; bad bigint:=0; a timestamptz; b timestamptz; d interval;
begin
  if public.attendance_capabilities()->>'version'='1' then
    for e in select * from public.events where attendance_config is not null loop
      begin
        c:=e.attendance_config;
        if jsonb_typeof(c) is distinct from 'object' or c?'methods'
          or jsonb_typeof(c->'enabled') is distinct from 'boolean'
          or jsonb_typeof(c->'radius_m') is distinct from 'number'
          or jsonb_typeof(c->'qr_seconds') is distinct from 'number'
          or (c->>'radius_m')::integer not between 10 and 1000
          or (c->>'qr_seconds')::integer not between 3 and 60
          or coalesce((c->>'duration_minutes')::integer,15) not between 1 and 60 then
          bad:=bad+1; continue;
        end if;
        if (c->>'enabled')::boolean and e.event_type='invitation' then
          a:=(c->>'round_one')::timestamptz; b:=(c->>'round_two')::timestamptz;
          d:=attendance_private.duration(c);
          if a is null or b is null or not isfinite(a) or not isfinite(b)
            or (c->>'round_one') !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$'
            or (c->>'round_two') !~ '(Z|[+-][0-9]{2}(:?[0-9]{2})?)$'
            or a<e.starts_at or a+d>b or b+d>e.ends_at
            or c->'pin_confirmed' is distinct from 'true'::jsonb
            or jsonb_typeof(c->'latitude') is distinct from 'number'
            or jsonb_typeof(c->'longitude') is distinct from 'number'
            or (c->>'pin_source')::jsonb is distinct from attendance_private.location_source(e)
            then bad:=bad+1; end if;
        end if;
      exception when data_exception then bad:=bad+1;
      end;
    end loop;
    raise notice 'Incompatible legacy attendance configurations: % (must be zero)',bad;
  else
    raise notice 'Not a v1 baseline. Reconcile ledger and schema; do not replay.';
  end if;
end $$;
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
