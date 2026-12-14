-- Attendance 2.0 / 03. Private gate requests, single-use personal QR and receipts.
-- No change to the public HSV1 Self QR format or to the student's browser credential.
begin;
set local lock_timeout = '5s';
set local search_path = pg_catalog;
lock table public.events,public.event_guests,public.invitation_aliases in share row exclusive mode;
do $$
begin
  if to_regprocedure('public.can_staff_verify()') is null
    or to_regprocedure('attendance_private.staff_state(jsonb,timestamptz)') is null
    or to_regprocedure('attendance_private.record_v2(attendance_private.records)') is null
    or to_regclass('attendance_private.attempts') is null
    or to_regclass('attendance_private.retention') is null
    or public.account_role_capabilities()->>'version' is distinct from '2' then
    raise exception 'Missing Attendance 2.0 / 01 or 02';
  end if;
  if to_regclass('attendance_private.pending_checkins') is not null
    or exists(select 1 from pg_proc where pronamespace='public'::regnamespace and proname in (
      'attendance_request_staff_qr','attendance_refresh_staff_qr','attendance_staff_status',
      'attendance_staff_events','attendance_scanner_status','attendance_staff_preview','attendance_staff_confirm'
    )) then raise exception 'Staff verification already applied or partially installed; do not replay'; end if;
end $$;

create table attendance_private.pending_checkins (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events on delete cascade,
  -- Keep the original snapshot id even if a guest is removed. An invalidation trigger
  -- and a fresh lookup of both sides of the link prevent reuse of a retired snapshot.
  invitation_id uuid not null,
  alias text not null,
  browser_id uuid not null,
  key_hash bytea not null check(octet_length(key_hash)=32),
  full_name text not null check(full_name=attendance_private.trim_identity(full_name) and length(full_name) between 2 and 120),
  student_id text not null check(student_id ~ '^[A-Z0-9][A-Z0-9._-]{2,29}$'),
  revision integer not null default 1 check(revision>0),
  state text not null default 'pending' check(state in ('pending','confirmed','expired')),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  record_id uuid unique references attendance_private.records(id),
  check((state='confirmed')=(record_id is not null))
);
-- Pending does not reserve a student id. Official records enforce both uniqueness rules.
create unique index attendance_pending_browser on attendance_private.pending_checkins(event_id,browser_id)
  where state='pending';
create index attendance_pending_owner on attendance_private.pending_checkins(event_id,browser_id,created_at desc,id desc);
create index attendance_pending_list on attendance_private.pending_checkins(event_id,created_at,id)
  where state='pending';
create index attendance_pending_expiry on attendance_private.pending_checkins(expires_at,id);

create table attendance_private.staff_tokens (
  hash bytea primary key check(octet_length(hash)=32),
  event_id uuid not null references public.events on delete cascade,
  pending_id uuid references attendance_private.pending_checkins on delete set null,
  revision integer not null check(revision>0),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  invalidated_at timestamptz,
  consumed_at timestamptz,
  check(invalidated_at is null or consumed_at is null)
);
create unique index attendance_staff_active_token on attendance_private.staff_tokens(pending_id)
  where invalidated_at is null and consumed_at is null;
create index attendance_staff_token_pending on attendance_private.staff_tokens(pending_id);
create index attendance_staff_token_event on attendance_private.staff_tokens(event_id);
create index attendance_staff_token_expiry on attendance_private.staff_tokens(expires_at);

-- One preview per authenticated operator and token; re-scanning is not a confirmation.
-- The token hash binds the pending revision, event and invitation without exposing them.
create table attendance_private.staff_previews (
  id uuid primary key default gen_random_uuid(),
  token_hash bytea not null references attendance_private.staff_tokens(hash) on delete cascade,
  actor_id uuid not null,
  expires_at timestamptz not null,
  unique(token_hash,actor_id)
);
create index attendance_staff_preview_expiry on attendance_private.staff_previews(expires_at);

-- Receipts outlive token/preview/pending retention. All bindings must match on retry.
create table attendance_private.staff_operations (
  operation_id uuid primary key,
  actor_id uuid not null,
  event_id uuid not null references public.events on delete cascade,
  event_code text not null,
  pending_id uuid not null,
  revision integer not null,
  preview_id uuid not null,
  token_hash bytea not null check(octet_length(token_hash)=32),
  record_id uuid not null unique references attendance_private.records(id),
  student_id text not null check(student_id ~ '^[A-Z0-9][A-Z0-9._-]{2,29}$'),
  verified_at timestamptz not null,
  verified_count bigint not null check(verified_count>0),
  expires_at timestamptz not null
);
create index attendance_staff_operation_event on attendance_private.staff_operations(event_id);
create index attendance_staff_operation_expiry on attendance_private.staff_operations(expires_at);

alter table attendance_private.pending_checkins enable row level security;
alter table attendance_private.staff_tokens enable row level security;
alter table attendance_private.staff_previews enable row level security;
alter table attendance_private.staff_operations enable row level security;
revoke all on attendance_private.pending_checkins,attendance_private.staff_tokens,
  attendance_private.staff_previews,attendance_private.staff_operations from public,anon,authenticated,service_role;

-- Prefer the actual pgcrypto extension member (not an untrusted look-alike).
-- Baselines without pgcrypto use the built-in CSPRNG: three independent v4 UUIDs
-- supply 366 random bits before SHA-256 compression to the 32-byte token.
do $$
declare ext_schema name;
begin
  select n.nspname into ext_schema from pg_extension x
    join pg_namespace n on n.oid=x.extnamespace
    join pg_proc f on f.pronamespace=n.oid and f.proname='gen_random_bytes' and f.proargtypes='23'::oidvector
    join pg_depend d on d.classid='pg_proc'::regclass and d.objid=f.oid
      and d.refclassid='pg_extension'::regclass and d.refobjid=x.oid and d.deptype='e'
    where x.extname='pgcrypto' and n.nspname in ('extensions','public');
  if ext_schema is not null then
    execute format($sql$
      create function attendance_private.staff_token_bytes() returns bytea
      language sql volatile set search_path='' as 'select %I.gen_random_bytes(32)'
    $sql$,ext_schema);
  else
    create function attendance_private.staff_token_bytes() returns bytea
    language sql volatile set search_path='' as $body$
      select sha256(uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()) || uuid_send(gen_random_uuid()))
    $body$;
  end if;
end $$;

-- Hiding and reopening, or deleting and recreating a link, never revives an old QR.
create function attendance_private.invalidate_staff() returns trigger
language plpgsql security definer set search_path='' as $$
declare ev uuid; guest uuid; old_alias text; t timestamptz:=clock_timestamp();
begin
  if tg_table_name='events' then
    ev:=old.id;
  elsif tg_table_name='event_guests' then
    ev:=old.event_id; guest:=old.id;
  else
    ev:=old.event_id; guest:=old.event_guest_id; old_alias:=old.alias;
  end if;
  with retired as (
    update attendance_private.pending_checkins set state='expired',expires_at=least(expires_at,t)
      where state='pending' and event_id=ev and (guest is null or invitation_id=guest)
        and (old_alias is null or alias=old_alias)
      returning id
  )
  update attendance_private.staff_tokens set invalidated_at=t where pending_id in (select id from retired)
    and consumed_at is null and invalidated_at is null;
  return null;
end $$;
create trigger invalidate_staff_event after update on public.events
  for each row when (old.attendance_config is distinct from new.attendance_config
    or old.status is distinct from new.status or old.event_type is distinct from new.event_type
    or old.code is distinct from new.code or old.starts_at is distinct from new.starts_at
    or old.ends_at is distinct from new.ends_at)
  execute function attendance_private.invalidate_staff();
create trigger invalidate_staff_alias after delete or update of alias,event_id,event_guest_id on public.invitation_aliases
  for each row execute function attendance_private.invalidate_staff();
create trigger invalidate_staff_guest after delete or update of kind,primary_alias,event_id on public.event_guests
  for each row execute function attendance_private.invalidate_staff();

create function attendance_private.gate_error(c jsonb,t timestamptz) returns text
language sql stable set search_path='' as $$
  select case when not coalesce((c->>'enabled')::boolean,false) then 'attendance_disabled'
    else case attendance_private.staff_state(c,t)
      when 'open' then null
      when 'not_open' then 'staff_verification_not_open'
      when 'closed' then 'staff_verification_closed'
      else 'method_disabled' end end
$$;

create function attendance_private.pending_response(
  p attendance_private.pending_checkins,t timestamptz,qr_expiry timestamptz
) returns jsonb language sql stable set search_path='' as $$
  select jsonb_build_object('ok',true,'server_time',t,'state','pending',
    'pending',jsonb_build_object('id',p.id,'revision',p.revision,'full_name',p.full_name,
      'student_id',p.student_id,'expires_at',p.expires_at,'token_expires_at',qr_expiry))
$$;

-- Only issuance rotates a token. Polling never revokes a code displayed in another
-- tab, changes a deadline, creates a pending row or generates a submission audit.
create function attendance_private.personal_qr(
  action text,p_code text,p_alias text,p_browser_id uuid,p_secret text,p_name text,p_student_id text,
  p_pending_id uuid,p_revision integer
) returns jsonb language plpgsql set search_path='' as $$
declare
  e public.events; p attendance_private.pending_checkins; r attendance_private.records;
  link uuid; t timestamptz; gate_end timestamptz; qr_expiry timestamptz; err text; proof bytea;
  student text; supplied_name text; token text; settings attendance_private.retention;
begin
  if action not in ('request','refresh','status') or action is null then
    return '{"ok":false,"error":"internal_error"}'::jsonb; end if;
  if p_browser_id is null or p_secret is null or p_secret !~ '^[0-9a-f]{64}$' then
    return '{"ok":false,"error":"invalid_credential"}'::jsonb; end if;
  proof:=sha256(convert_to(p_secret,'UTF8'));
  if action='status' then
    select * into e from public.events where code=p_code;
    link:=attendance_private.group_link(e.id,p_alias);
  else
    select * into e from public.events where code=p_code for no key update;
    select g.id into link from public.invitation_aliases a
      join public.event_guests g on a.event_id=g.event_id and a.event_guest_id=g.id
      where a.event_id=e.id and a.alias=p_alias and a.alias=g.primary_alias and g.kind='group'
      for share of g,a;
  end if;
  if e.id is null or e.status<>'published' or e.event_type<>'invitation' or link is null then
    return '{"ok":false,"error":"event_unavailable"}'::jsonb; end if;

  if action='status' then
    -- Pending first: a confirmation committed between these reads can only turn
    -- a pending result into verified, never a spurious "expired" result.
    select * into p from attendance_private.pending_checkins
      where event_id=e.id and browser_id=p_browser_id and key_hash=proof and invitation_id=link and alias=p_alias
      order by created_at desc,id desc limit 1;
    select * into r from attendance_private.records
      where event_id=e.id and browser_id=p_browser_id and key_hash=proof and invitation_id=link;
  else
    perform pg_advisory_xact_lock(hashtextextended(e.id::text||p_browser_id::text,0));
    select * into r from attendance_private.records
      where event_id=e.id and browser_id=p_browser_id for update;
    select * into p from attendance_private.pending_checkins
      where event_id=e.id and browser_id=p_browser_id order by created_at desc,id desc limit 1 for update;
    if (r.id is not null and (r.key_hash<>proof or r.invitation_id is distinct from link))
      or (p.id is not null and p.key_hash<>proof) then
      return '{"ok":false,"error":"invalid_credential"}'::jsonb; end if;
  end if;
  t:=clock_timestamp();
  -- Confirm won the race: proof of ownership is still required, even after gate close.
  if r.staff_verified_at is not null then
    return jsonb_build_object('ok',true,'state','verified','server_time',t,'record',attendance_private.record_v2(r));
  end if;
  err:=attendance_private.gate_error(e.attendance_config,t);
  if action='status' then
    if p.id is null then return jsonb_build_object('ok',true,'state','none','server_time',t); end if;
    if p.state<>'pending' or t>=p.expires_at or err is not null then
      return jsonb_build_object('ok',true,'state','expired','server_time',t); end if;
    select expires_at into qr_expiry from attendance_private.staff_tokens
      where pending_id=p.id and invalidated_at is null and consumed_at is null and revision=p.revision;
    return attendance_private.pending_response(p,t,qr_expiry);
  end if;
  if err is not null then return jsonb_build_object('ok',false,'error',err); end if;
  if r.id is not null then return '{"ok":false,"error":"method_disabled"}'::jsonb; end if;
  if p.state='pending' and p.expires_at>t and (p.invitation_id<>link or p.alias<>p_alias) then
    return '{"ok":false,"error":"invalid_credential"}'::jsonb; end if;
  select * into strict settings from attendance_private.retention where id;
  gate_end:=(e.attendance_config#>>'{staff_verification,ends_at}')::timestamptz;

  if action='refresh' then
    if p.id is null or p.id is distinct from p_pending_id or p.revision is distinct from p_revision then
      return '{"ok":false,"error":"stale_preview"}'::jsonb; end if;
    if p.state<>'pending' or p.expires_at<=t then
      return '{"ok":false,"error":"token_expired"}'::jsonb; end if;
    -- Every issue is a new revision, even when deadlines coincide at gate close.
    -- Another tab can retire its local QR using just the polled revision.
    update attendance_private.pending_checkins set revision=revision+1
      where id=p.id returning * into p;
  else
    if length(p_student_id)<=256 then student:=upper(attendance_private.trim_identity(p_student_id)); end if;
    if length(p_name)<=512 then supplied_name:=attendance_private.trim_identity(p_name); end if;
    if student is null or student !~ '^[A-Z0-9][A-Z0-9._-]{2,29}$' then
      return '{"ok":false,"error":"invalid_student_id"}'::jsonb; end if;
    if supplied_name is null or length(supplied_name) not between 2 and 120 then
      return '{"ok":false,"error":"invalid_name"}'::jsonb; end if;
    if p.id is null or p.state<>'pending' or p.expires_at<=t then
      if p.state='pending' then
        update attendance_private.pending_checkins set state='expired' where id=p.id;
      end if;
      insert into attendance_private.pending_checkins(
        event_id,invitation_id,alias,browser_id,key_hash,full_name,student_id,created_at,expires_at
      ) values(
        e.id,link,p_alias,p_browser_id,proof,supplied_name,student,t,least(t+settings.pending_ttl,gate_end)
      ) returning * into p;
    else
      update attendance_private.pending_checkins set
        full_name=supplied_name,student_id=student,revision=revision+1
        where id=p.id returning * into p;
    end if;
  end if;

  update attendance_private.staff_tokens set invalidated_at=t
    where pending_id=p.id and invalidated_at is null and consumed_at is null;
  qr_expiry:=least(t+settings.qr_ttl,p.expires_at,gate_end);
  token:='HSVS:'||encode(attendance_private.staff_token_bytes(),'hex');
  insert into attendance_private.staff_tokens(hash,event_id,pending_id,revision,issued_at,expires_at)
    values(sha256(convert_to(token,'UTF8')),e.id,p.id,p.revision,t,qr_expiry);
  return attendance_private.pending_response(p,t,qr_expiry)||jsonb_build_object('token',token);
exception when others then
  -- A failed rotation must leave the previous token intact.
  return '{"ok":false,"error":"internal_error"}'::jsonb;
end $$;

create function public.attendance_request_staff_qr(
  p_code text,p_alias text,p_browser_id uuid,p_secret text,p_name text,p_student_id text
) returns jsonb language sql security definer set search_path='' as $$
  select attendance_private.personal_qr('request',p_code,p_alias,p_browser_id,p_secret,p_name,p_student_id,null,null)
$$;
create function public.attendance_refresh_staff_qr(
  p_code text,p_alias text,p_browser_id uuid,p_secret text,p_pending_id uuid,p_revision integer
) returns jsonb language sql security definer set search_path='' as $$
  select attendance_private.personal_qr('refresh',p_code,p_alias,p_browser_id,p_secret,null,null,p_pending_id,p_revision)
$$;
create function public.attendance_staff_status(
  p_code text,p_alias text,p_browser_id uuid,p_secret text
) returns jsonb language sql security definer set search_path='' as $$
  select attendance_private.personal_qr('status',p_code,p_alias,p_browser_id,p_secret,null,null,null,null)
$$;

-- A published invitation is discoverable before/after the gate window. No draft
-- events, guest lists, GPS, browser identifiers, staff identities or student data.
create function public.attendance_staff_events() returns jsonb
language plpgsql security definer set search_path='' as $$
declare t timestamptz:=clock_timestamp();
begin
  if not public.can_staff_verify() then raise exception 'permission_denied' using errcode='42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object(
    'id',e.id,'code',e.code,'title',e.title,'starts_at',e.starts_at,'ends_at',e.ends_at,
    'staff_state',attendance_private.staff_state(e.attendance_config,t),
    'staff_verification',case when attendance_private.methods(e.attendance_config)->>'staff_verified'='true'
      then e.attendance_config->'staff_verification' end,
    'methods',attendance_private.methods(e.attendance_config)
    ) order by e.starts_at desc nulls last,e.id),'[]'::jsonb)
    from public.events e where e.status='published' and e.event_type='invitation');
end $$;

create function public.attendance_scanner_status(p_code text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare e public.events; t timestamptz; gate text;
begin
  if not public.can_staff_verify() then
    return '{"ok":false,"error":"permission_denied"}'::jsonb; end if;
  select * into e from public.events where code=p_code and status='published' and event_type='invitation';
  if not found then return '{"ok":false,"error":"event_unavailable"}'::jsonb; end if;
  t:=clock_timestamp(); gate:=attendance_private.staff_state(e.attendance_config,t);
  return jsonb_build_object('ok',true,'code',e.code,'title',e.title,'server_time',t,
    'staff_state',gate,'staff_verification',case when gate<>'disabled' then e.attendance_config->'staff_verification' end,
    'verified_count',(select count(*) from attendance_private.records where event_id=e.id and staff_verified_at is not null));
exception when others then return '{"ok":false,"error":"internal_error"}'::jsonb;
end $$;

-- Both routes use precisely the same eligibility checks. The public entry points
-- hard-code the action. Every confirm which commits contributes exactly one attempt;
-- preview, QR issuance, refresh and status never do.
create function attendance_private.scan_staff(
  confirming boolean,p_code text,p_token text,p_pending_id uuid,p_revision integer,p_preview_id uuid,p_operation_id uuid
) returns jsonb language plpgsql set search_path='' as $$
declare
  e public.events; p attendance_private.pending_checkins; qr attendance_private.staff_tokens;
  seen attendance_private.staff_previews; receipt attendance_private.staff_operations;
  actor uuid:=auth.uid(); operator_name text; digest bytea; link uuid; t timestamptz;
  err text; response jsonb; replay boolean:=false; confirmed bigint;
  evidence uuid; audit_student text; decision_time timestamptz; lifetime interval;
begin
  begin
    <<decision>>
    begin
      -- Role changes take the exclusive version of this lock. A queued request
      -- cannot use a stale role after a committed reassignment or revocation.
      perform pg_advisory_xact_lock_shared(194827,112);
      if actor is null or not public.can_staff_verify() then
        err:='permission_denied'; exit decision; end if;
      select left(coalesce(nullif(btrim(email),''),actor::text),254) into operator_name
        from auth.users where id=actor for share;
      if not found or not public.can_staff_verify() then err:='permission_denied'; exit decision; end if;
      if confirming then
        if p_operation_id is null then err:='invalid_operation'; exit decision; end if;
        -- Serialize reuse even when the second request specifies a different event.
        perform pg_advisory_xact_lock(hashtextextended('staff-operation:'||p_operation_id::text,0));
      end if;
      select * into e from public.events where code=p_code for no key update;
      if not found or e.status<>'published' or e.event_type<>'invitation' then
        err:='event_unavailable'; exit decision; end if;
      if octet_length(p_token)=69 and p_token ~ '^HSVS:[0-9a-f]{64}$' then
        digest:=sha256(convert_to(p_token,'UTF8'));
      end if;

      if confirming then
        select * into receipt from attendance_private.staff_operations
          where operation_id=p_operation_id for share;
        if found then
          if receipt.actor_id<>actor or receipt.event_id<>e.id or receipt.event_code<>p_code
            or receipt.pending_id is distinct from p_pending_id or receipt.revision is distinct from p_revision
            or receipt.preview_id is distinct from p_preview_id or receipt.token_hash is distinct from digest
            or receipt.expires_at<=clock_timestamp() then
            err:='invalid_operation'; exit decision; end if;
          -- No new attendance write. A valid receipt is independent of the gate,
          -- current QR expiry and even the existence of the old pending/preview.
          replay:=true; evidence:=receipt.record_id; audit_student:=receipt.student_id;
          response:=jsonb_build_object('ok',true,'verified_at',receipt.verified_at,
            'verified_count',receipt.verified_count,'replayed',true);
          exit decision;
        end if;
      end if;

      err:=attendance_private.gate_error(e.attendance_config,clock_timestamp());
      if err is not null then exit decision; end if;
      if p_token like 'HSV1:%' then err:='wrong_qr_type'; exit decision; end if;
      if digest is null then err:='invalid_token'; exit decision; end if;

      -- These first reads locate the invitation to lock. They are NOT the
      -- authorization decision: reread the pending and token after acquiring locks.
      select * into qr from attendance_private.staff_tokens where hash=digest;
      if not found then err:='invalid_token'; exit decision; end if;
      if qr.event_id<>e.id then err:='wrong_event'; exit decision; end if;
      if qr.consumed_at is not null then err:='already_staff_verified'; exit decision; end if;
      select * into p from attendance_private.pending_checkins where id=qr.pending_id and event_id=e.id;
      if not found then err:='token_expired'; exit decision; end if;
      select g.id into link from public.invitation_aliases a
        join public.event_guests g on a.event_id=g.event_id and a.event_guest_id=g.id
        where a.event_id=e.id and a.alias=p.alias and a.alias=g.primary_alias
          and g.id=p.invitation_id and g.kind='group' for share of g,a;
      if link is null then err:='event_unavailable'; exit decision; end if;
      perform pg_advisory_xact_lock(hashtextextended(e.id::text||p.browser_id::text,0));
      select * into p from attendance_private.pending_checkins
        where id=qr.pending_id and event_id=e.id and invitation_id=link for update;
      select * into qr from attendance_private.staff_tokens where hash=digest for update;
      if p.id is null or qr.hash is null then err:='token_expired'; exit decision; end if;
      if confirming then
        select * into seen from attendance_private.staff_previews
          where id=p_preview_id and actor_id=actor and token_hash=digest for share;
        select operation_age into strict lifetime from attendance_private.retention where id;
      end if;
      -- All competing official writers serialize on this event. Get decision
      -- time only after the locks, not at receipt of a request or transaction start.
      t:=clock_timestamp();
      err:=attendance_private.gate_error(e.attendance_config,t);
      if err is not null then exit decision; end if;
      if qr.consumed_at is not null or p.state='confirmed' then
        err:='already_staff_verified'; exit decision; end if;
      if qr.invalidated_at is not null or qr.revision<>p.revision or qr.pending_id is distinct from p.id
        or qr.event_id<>e.id or (confirming and (seen.id is null or p.id is distinct from p_pending_id
          or p.revision is distinct from p_revision)) then
        err:='stale_preview'; exit decision; end if;
      if p.state<>'pending' or t>=p.expires_at or t>=qr.expires_at or t<qr.issued_at
        or (confirming and t>=seen.expires_at) then err:='token_expired'; exit decision; end if;

      if not confirming then
        insert into attendance_private.staff_previews(actor_id,token_hash,expires_at)
          values(actor,digest,qr.expires_at)
          on conflict(token_hash,actor_id) do update set expires_at=excluded.expires_at
          returning * into seen;
        response:=jsonb_build_object('ok',true,'pending_id',p.id,'revision',p.revision,
          'preview_id',seen.id,'full_name',p.full_name,'student_id',p.student_id,
          'server_time',t,'expires_at',seen.expires_at);
        exit decision;
      end if;

      audit_student:=p.student_id;
      if exists(select 1 from attendance_private.records where event_id=e.id and browser_id=p.browser_id) then
        err:='already_staff_verified'; exit decision; end if;
      if exists(select 1 from attendance_private.records where event_id=e.id and student_id=p.student_id) then
        err:='conflict_mssv'; exit decision; end if;
      -- Identity and proof are copied only from the locked, reviewed pending row.
      -- There is deliberately no ON CONFLICT UPDATE or caller-supplied actor.
      decision_time:=t;
      insert into attendance_private.records(event_id,invitation_id,browser_id,key_hash,full_name,
        student_id,staff_verified_at,staff_verified_by,staff_name,created_at,updated_at)
        values(e.id,p.invitation_id,p.browser_id,p.key_hash,p.full_name,p.student_id,t,actor,operator_name,t,t)
        returning id into evidence;
      update attendance_private.pending_checkins set state='confirmed',record_id=evidence where id=p.id;
      update attendance_private.staff_tokens set consumed_at=t where hash=digest;
      select count(*) into confirmed from attendance_private.records
        where event_id=e.id and staff_verified_at is not null;
      insert into attendance_private.staff_operations(operation_id,actor_id,event_id,event_code,pending_id,
        revision,preview_id,token_hash,record_id,student_id,verified_at,verified_count,expires_at)
        values(p_operation_id,actor,e.id,e.code,p.id,p.revision,seen.id,digest,evidence,p.student_id,
          decision_time,confirmed,decision_time+lifetime);
      response:=jsonb_build_object('ok',true,'verified_at',decision_time,
        'verified_count',confirmed,'replayed',false);
    end decision;

    if confirming then
      perform attendance_private.log_attempt(
        'staff_verified',e.id,evidence,audit_student,null,err,p_operation_id,replay
      );
    end if;
  exception when others then
    -- The entire write, including a failed success audit, has been rolled back.
    -- Never return a receipt or an id from the rolled-back transaction.
    err:='internal_error';
    if confirming then
      begin
        perform attendance_private.log_attempt(
          'staff_verified',e.id,null,audit_student,null,err,p_operation_id,false
        );
      exception when others then
        -- No audit possible: fail the transaction with a sanitized message.
        raise exception 'internal_error' using errcode='P0001';
      end;
    end if;
  end;
  if err is not null then return jsonb_build_object('ok',false,'error',err); end if;
  return response;
end $$;

create function public.attendance_staff_preview(p_code text,p_token text)
returns jsonb language sql security definer set search_path='' as $$
  select attendance_private.scan_staff(false,p_code,p_token,null,null,null,null)
$$;
create function public.attendance_staff_confirm(
  p_code text,p_token text,p_pending_id uuid,p_revision integer,p_preview_id uuid,p_operation_id uuid
) returns jsonb language sql security definer set search_path='' as $$
  select attendance_private.scan_staff(true,p_code,p_token,p_pending_id,p_revision,p_preview_id,p_operation_id)
$$;

-- Called only from the privileged retention job. Token and pending retention can
-- differ; dropping one never destroys an official record or an unexpired receipt.
create function attendance_private.prune_staff(p_limit integer default 1000) returns jsonb
language plpgsql set search_path='' as $$
declare
  cfg attendance_private.retention; t timestamptz:=clock_timestamp();
  lim integer:=greatest(1,least(10000,coalesce(p_limit,1000)));
  pending_removed integer; previews_removed integer; tokens_removed integer; receipts_removed integer;
begin
  select * into strict cfg from attendance_private.retention where id;
  delete from attendance_private.staff_operations where operation_id in (
    select operation_id from attendance_private.staff_operations where expires_at<t
    order by expires_at,operation_id limit lim for update skip locked
  );
  get diagnostics receipts_removed = row_count;
  delete from attendance_private.pending_checkins where id in (
    select id from attendance_private.pending_checkins where expires_at<t-cfg.pending_age
    order by expires_at,id limit lim for update skip locked
  );
  get diagnostics pending_removed = row_count;
  delete from attendance_private.staff_previews where id in (
    select id from attendance_private.staff_previews where expires_at<t-cfg.token_age
    order by expires_at,id limit lim for update skip locked
  );
  get diagnostics previews_removed = row_count;
  delete from attendance_private.staff_tokens where hash in (
    select hash from attendance_private.staff_tokens where expires_at<t-cfg.token_age
    order by expires_at,hash limit lim for update skip locked
  );
  get diagnostics tokens_removed = row_count;
  return jsonb_build_object('pending',pending_removed,'previews',previews_removed,
    'tokens',tokens_removed,'operations',receipts_removed);
end $$;

revoke all on schema attendance_private from public,anon,authenticated,service_role;
revoke all on all functions in schema attendance_private from public,anon,authenticated,service_role;
revoke all on function
  public.attendance_request_staff_qr(text,text,uuid,text,text,text),
  public.attendance_refresh_staff_qr(text,text,uuid,text,uuid,integer),
  public.attendance_staff_status(text,text,uuid,text),
  public.attendance_staff_events(),public.attendance_scanner_status(text),
  public.attendance_staff_preview(text,text),public.attendance_staff_confirm(text,text,uuid,integer,uuid,uuid)
  from public,anon,authenticated,service_role;
grant execute on function public.attendance_request_staff_qr(text,text,uuid,text,text,text),
  public.attendance_refresh_staff_qr(text,text,uuid,text,uuid,integer),
  public.attendance_staff_status(text,text,uuid,text) to anon,authenticated;
grant execute on function public.attendance_staff_events(),public.attendance_scanner_status(text),
  public.attendance_staff_preview(text,text),public.attendance_staff_confirm(text,text,uuid,integer,uuid,uuid)
  to authenticated;
notify pgrst,'reload schema';
commit;
