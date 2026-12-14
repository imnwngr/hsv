import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";

// Called only by test-attendance-concurrency in a disposable loopback cluster.
// Race results are checked from fresh connections, never from an open transaction.
export async function attendanceV2Races({
  query,
  worker,
  race,
  literal,
  resultOf,
  adminId,
  group,
  legacyEventId,
}) {
  const release = (filename) =>
    readFileSync(
      "supabase/releases/attendance-v2/" + filename + ".sql",
      "utf8",
    );
  const read = (expression) =>
    JSON.parse(query(`select jsonb_build_object('v', ${expression})`)).v;
  const count = (table, condition = "true") =>
    Number(
      query(
        `select count(*) from attendance_private.${table} where ${condition}`,
      ),
    );
  const protectedRows = () =>
    query(`select md5(jsonb_agg(jsonb_build_array(id, event_id, invitation_id,
      browser_id, key_hash, full_name, student_id, round_one_at, round_two_at,
      created_at, updated_at) order by id)::text) from attendance_private.records
      where event_id='${legacyEventId}'`);
  const legacyRows = protectedRows();
  assert.equal(count("records"), 3);
  query(
    readFileSync(
      "supabase/migrations/202611200002_editor_add_operations.sql",
      "utf8",
    ),
  );
  query(
    readFileSync(
      "supabase/releases/role-management/01-account-roles.sql",
      "utf8",
    ),
  );
  query(release("00-preflight"));
  query(release("01-roles"));
  query(release("02-core"));

  // A failed transaction between release steps must not activate the public gate.
  assert.equal(read("attendance_capabilities()").version, 1);
  await assert.rejects(worker(release("04-admin")), /prerequisites missing/);
  assert.equal(read("attendance_capabilities()").version, 1);
  assert.equal(
    read("to_regprocedure('public.attendance_requirements(text)')"),
    null,
  );
  query(release("03-staff"));
  query(release("04-admin"));
  query(release("05-postflight"));
  assert.equal(read("attendance_capabilities()").version, 2);
  assert.equal(protectedRows(), legacyRows);
  assert.equal(count("edits"), 1);
  assert.equal(count("records", "staff_verified_at is not null"), 0);
  assert.deepEqual(read("attendance_requirements('attendance-concurrency')"), {
    self_checkin: true,
    staff_verified: false,
  });
  await assert.rejects(worker(release("01-roles")), /already applied/);
  assert.equal(protectedRows(), legacyRows);

  const [staffA, staffB, editorA, editorB, adminB] = Array.from(
    { length: 5 },
    () => randomUUID(),
  );
  const actors = [staffA, staffB, editorA, editorB, adminB];
  for (const [i, id] of actors.entries()) {
    query(`insert into auth.users(id,email,email_confirmed_at)
      values('${id}', 'actor-${i}@fixture.invalid', clock_timestamp())`);
  }
  query(`insert into public.admin_users(user_id) values ('${adminB}');
    insert into public.editor_users(user_id,member_role)
      values ('${staffA}','staff'), ('${staffB}','staff'),
             ('${editorA}','editor'), ('${editorB}','editor');`);
  const acting = (id) =>
    `set "request.jwt.claim.sub"='${id ?? ""}';set role ${id ? "authenticated" : "anon"};`;
  const rpc = (who, call) => `${acting(who)}select ${call}`;
  const result = (sql) => resultOf(query(sql));
  const owner = () => ({
    id: randomUUID(),
    secret: randomUUID().replaceAll("-", "") + randomUUID().replaceAll("-", ""),
  });
  const staffOnly = { self_checkin: false, staff_verified: true };
  const gate = (seconds = 3600) =>
    `jsonb_build_object('enabled',true,'methods','${JSON.stringify(staffOnly)}'::jsonb,
      'staff_verification',jsonb_build_object(
        'starts_at',clock_timestamp()-interval '5 minutes',
        'ends_at',clock_timestamp()+interval '${seconds} seconds'))`;
  const newGate = (code, seconds, others = []) => {
    const payload = {
      code,
      title: "Synthetic gate " + code,
      status: "draft",
      starts_at: new Date(Date.now() - 3600000).toISOString(),
      ends_at: new Date(Date.now() + 7200000).toISOString(),
      maps_url: "https://www.google.com/maps?q=10,105",
      location_method: "url",
    };
    const { id } = read(
      `save_event(${literal(JSON.stringify(payload))},${literal([group, ...others])}::uuid[])`,
    );
    query(`update public.events set status='published',attendance_config=${gate(seconds)}
      where id='${id}'`);
    return { id, code, where: `event_id='${id}'` };
  };
  const proof = (event, user) =>
    `'${event.code}','nhom-test','${user.id}','${user.secret}'`;
  const issue = (event, user, student) =>
    rpc(
      null,
      `attendance_request_staff_qr(${proof(event, user)},'Sinh viên thử','${student}')`,
    );
  const status = (event, user) =>
    result(rpc(null, `attendance_staff_status(${proof(event, user)})`));
  const refresh = (event, user, pending) =>
    rpc(
      null,
      `attendance_refresh_staff_qr(${proof(event, user)},'${pending.id}',${pending.revision})`,
    );
  const preview = (event, actor, ticket) => {
    const check = result(
      rpc(actor, `attendance_staff_preview('${event.code}','${ticket.token}')`),
    );
    assert.equal(check.ok, true, check.error);
    assert.equal(check.pending_id, ticket.pending.id);
    assert.equal(check.revision, ticket.pending.revision);
    return {
      actor,
      event,
      token: ticket.token,
      ...check,
      operation: randomUUID(),
    };
  };
  const confirm = (p) =>
    rpc(
      p.actor,
      `attendance_staff_confirm('${p.event.code}','${p.token}','${p.pending_id}',${p.revision},
      '${p.preview_id}','${p.operation}')`,
    );
  const oneWinner = (outcomes) => {
    assert.deepEqual(outcomes.map((entry) => entry.ok).sort(), [false, true]);
    return outcomes.findIndex((entry) => entry.ok);
  };

  // Q05/Q08: two valid previews, one official record and one immutable receipt.
  const a = newGate("synthetic-a");
  const user = owner();
  const ticket = result(issue(a, user, "001234"));
  assert.equal(ticket.ok, true, ticket.error);
  const previews = [preview(a, staffA, ticket), preview(a, staffB, ticket)];
  assert.equal(count("records", a.where), 0);
  const scans = await race(...previews.map(confirm));
  const won = oneWinner(scans);
  const completed = previews[won];
  const operation = `operation_id='${completed.operation}'`;
  assert.equal(scans[1 - won].error, "already_staff_verified");
  assert.equal(count("records", a.where), 1);
  assert.equal(
    count(
      "records",
      `${a.where} and staff_verified_by='${completed.actor}'
    and staff_verified_at='${scans[won].verified_at}'
    and round_one_at is null and round_two_at is null`,
    ),
    1,
  );
  assert.equal(count("staff_operations", operation), 1);
  assert.equal(count("attempts", `${a.where} and outcome='rejected'`), 1);
  const personal = status(a, user).record;
  assert.equal(personal.attendance_completed, true);
  assert.equal(personal.count, 0);
  assert.equal(personal.staff_verified_by, undefined);
  const receipt = { ...scans[won], replayed: true };
  assert.deepEqual(result(confirm(completed)), receipt);
  assert.equal(
    result(confirm({ ...completed, actor: previews[1 - won].actor })).error,
    "invalid_operation",
  );
  assert.equal(
    result(confirm({ ...completed, preview_id: randomUUID() })).error,
    "invalid_operation",
  );
  query(
    `update public.events set attendance_config=${gate(-1)} where id='${a.id}'`,
  );
  assert.deepEqual(result(confirm(completed)), receipt);
  assert.equal(count("staff_operations", operation), 1);
  assert.equal(
    count("attempts", `${operation} and replayed and outcome='success'`),
    2,
  );
  assert.equal(
    count("attempts", `${operation} and not replayed and outcome='success'`),
    1,
  );
  assert.equal(count("records", a.where), 1);

  // Q06: a pending row is not an MSSV reservation. The losing credential gets no record.
  const b = newGate("synthetic-b");
  const pair = [owner(), owner()];
  const duplicateIDs = await race(...pair.map((u) => issue(b, u, "001234")));
  assert.ok(duplicateIDs.every((entry) => entry.ok));
  const claims = duplicateIDs.map((entry, i) => preview(b, actors[i], entry));
  const outcomes = await race(...claims.map(confirm));
  const winner = oneWinner(outcomes);
  assert.equal(outcomes[1 - winner].error, "conflict_mssv");
  assert.equal(status(b, pair[1 - winner]).record, undefined);
  assert.equal(status(b, pair[winner]).record.student_id, "001234");
  assert.equal(count("records", b.where), 1);
  const sameBrowser = owner();
  const concurrent = await race(
    issue(b, sameBrowser, "BROWSER001"),
    issue(b, sameBrowser, "BROWSER002"),
  );
  assert.ok(concurrent.every((entry) => entry.ok));
  assert.equal(concurrent[0].pending.id, concurrent[1].pending.id);
  const current = status(b, sameBrowser);
  const last = concurrent.find(
    (entry) => entry.pending.revision === current.pending.revision,
  );
  const stale = concurrent.find((entry) => entry !== last);
  assert.equal(
    result(
      rpc(staffA, `attendance_staff_preview('${b.code}','${stale.token}')`),
    ).error,
    "stale_preview",
  );
  assert.equal(result(confirm(preview(b, staffA, last))).ok, true);
  assert.equal(
    count("records", `${b.where} and browser_id='${sameBrowser.id}'`),
    1,
  );
  assert.equal(
    count("pending_checkins", `${b.where} and browser_id='${sameBrowser.id}'`),
    1,
  );

  // Force a specific commit order without depending on OS process startup order.
  // Both workers must actually have been observed waiting on the intended lock.
  const serialized = async (first, second, seconds = 1.25) => {
    const name = "hsv_" + randomUUID();
    const observed = async (suffix, condition) => {
      const end = Date.now() + 4000;
      do {
        if (
          read(`exists(select 1 from pg_stat_activity where application_name='${name}${suffix}'
          and ${condition})`)
        )
          return true;
        await delay(25);
      } while (Date.now() < end);
      return false;
    };
    const holder = worker(
      `begin;set application_name='${name}a';${first};select pg_sleep(${seconds});commit;`,
    );
    const acquired = await Promise.race([
      observed("a", "wait_event='PgSleep'"),
      holder.then(() => false),
    ]);
    assert.ok(acquired, "first connection did not acquire the fixture lock");
    const waiter = worker(
      `begin;set application_name='${name}b';${second};commit;`,
    );
    const blocked = await Promise.race([
      observed("b", "wait_event_type='Lock'"),
      waiter.then(() => false),
    ]);
    const values = await Promise.all([holder, waiter]);
    assert.ok(blocked, "second connection did not wait for the first");
    return values.map(resultOf);
  };
  // Q04: refresh wins, then confirm wins. Neither order can confirm a different revision.
  const changing = owner();
  const original = result(issue(b, changing, "STABLE01"));
  const oldView = preview(b, staffA, original);
  const [rotated, invalidated] = await serialized(
    refresh(b, changing, original.pending),
    confirm(oldView),
  );
  assert.equal(rotated.ok, true);
  assert.equal(invalidated.error, "stale_preview");
  assert.equal(
    count("records", `${b.where} and browser_id='${changing.id}'`),
    0,
  );
  const edited = result(issue(b, changing, "STABLE02"));
  assert.ok(edited.pending.revision > original.pending.revision);
  const latest = preview(b, staffB, edited);
  const [accepted, notRotated] = await serialized(
    confirm(latest),
    refresh(b, changing, edited.pending),
  );
  assert.equal(accepted.ok, true);
  assert.equal(notRotated.state, "verified");
  assert.equal(notRotated.token, undefined);
  assert.equal(notRotated.record.student_id, "STABLE02");

  // D07: one winner per revision and one history row per accepted correction.
  const rows = () => read(`attendance_results('${b.code}')`);
  const correction = (actor, item, id) =>
    rpc(
      actor,
      `attendance_admin_correct_student_id('${b.code}','${item.id}',${item.revision},
      'Tên đúng','${id}','Đối chiếu dữ liệu giả')`,
    );
  const editCount = () =>
    count(
      "edits",
      `record_id in (select id from attendance_private.records where ${b.where})`,
    );
  const initial = rows()[0];
  const edits = await race(
    correction(editorA, initial, "000041"),
    correction(editorB, initial, "000042"),
  );
  const editedBy = oneWinner(edits);
  assert.equal(edits[1 - editedBy].error, "stale_record");
  assert.equal(editCount(), 1);
  const two = rows();
  const conflicts = await race(
    correction(editorA, two[0], "000099"),
    correction(editorB, two[1], "000099"),
  );
  const changed = oneWinner(conflicts);
  assert.equal(conflicts[1 - changed].error, "conflict_mssv");
  assert.equal(editCount(), 2);
  assert.equal(count("records", `${b.where} and student_id='000099'`), 1);
  assert.equal(
    count(
      "edits",
      `record_id='${two[changed].id}' and new_student_id='000099'
    and actor_id='${[editorA, editorB][changed]}'`,
    ),
    1,
  );

  // C06/C08/C10: no sharing between snapshots, no copy inheritance, no
  // revival when an invitation changes type and is republished.
  const extraGroup = randomUUID(),
    individual = randomUUID();
  query(`insert into public.guests(id,name,kind,primary_alias) values
    ('${extraGroup}','Nhóm phụ','group','nhom-phu'),
    ('${individual}','Cá nhân thử','individual','ca-nhan-thu')`);
  const snapshots = newGate("synthetic-snapshots", undefined, [
    extraGroup,
    individual,
  ]);
  const visitor = owner();
  const createAt = (alias, student = "SNAP001") =>
    issue(snapshots, visitor, student).replace("'nhom-test'", literal(alias));
  assert.equal(result(createAt("ca-nhan-thu")).error, "event_unavailable");
  const firstTicket = result(createAt("nhom-test"));
  assert.equal(result(createAt("nhom-phu")).error, "invalid_credential");
  const snapshotView = preview(snapshots, staffA, firstTicket);
  assert.equal(result(confirm(snapshotView)).ok, true);
  const otherGroup = result(
    rpc(
      null,
      `attendance_staff_status(
      ${proof(snapshots, visitor).replace("'nhom-test'", "'nhom-phu'")})`,
    ),
  );
  assert.equal(otherGroup.record, undefined);
  assert.equal(result(createAt("nhom-phu")).error, "invalid_credential");
  const pendingCopy = result(issue(b, owner(), "UNUSED001"));
  const copyId = randomUUID();
  const clone = read(`duplicate_event('${b.id}','${copyId}')`);
  assert.equal(clone.id, copyId);
  assert.equal(read(`attendance_requirements('${clone.code}')`), null);
  for (const table of [
    "records",
    "requirements",
    "attempts",
    "pending_checkins",
    "staff_tokens",
    "staff_operations",
  ]) {
    assert.equal(count(table, `event_id='${copyId}'`), 0, table);
  }
  assert.equal(
    count(
      "edits",
      `record_id in (select id from attendance_private.records where event_id='${copyId}')`,
    ),
    0,
  );
  query(
    `update public.events set status='published', attendance_config=${gate()} where id='${copyId}'`,
  );
  assert.equal(
    result(
      rpc(
        staffA,
        `attendance_staff_preview('${clone.code}','${pendingCopy.token}')`,
      ),
    ).error,
    "wrong_event",
  );
  const old = result(issue(snapshots, owner(), "SNAP002"));
  const obsolete = preview(snapshots, staffA, old);
  query(
    `update public.events set event_type='congratulation' where id='${snapshots.id}'`,
  );
  assert.equal(
    result(issue(snapshots, owner(), "SNAP003")).error,
    "event_unavailable",
  );
  assert.equal(result(confirm(obsolete)).error, "event_unavailable");
  query(
    `update public.events set event_type='invitation' where id='${snapshots.id}'`,
  );
  assert.equal(result(confirm(obsolete)).error, "stale_preview");
  assert.equal(count("records", snapshots.where), 1);

  // D02: fail only the success audit. The exception handler must undo the record,
  // token consumption and receipt, and commit a fresh error attempt in their place.
  const c = newGate("synthetic-c");
  const retry = preview(c, staffA, result(issue(c, owner(), "GATEC01")));
  query(`create function attendance_private.test_audit_failure() returns trigger language plpgsql as $$
    begin
      if new.outcome='success' then raise exception 'synthetic audit write failure'; end if;
      return new;
    end $$;
    create trigger test_audit_failure before insert on attendance_private.attempts
    for each row execute function attendance_private.test_audit_failure()`);
  assert.equal(result(confirm(retry)).error, "internal_error");
  assert.equal(count("records", c.where), 0);
  assert.equal(count("requirements", c.where), 0);
  assert.equal(
    count("staff_tokens", `${c.where} and consumed_at is not null`),
    0,
  );
  assert.equal(count("staff_operations", c.where), 0);
  assert.equal(
    count("attempts", `${c.where} and outcome='error' and record_id is null`),
    1,
  );
  query(
    "drop trigger test_audit_failure on attendance_private.attempts; drop function attendance_private.test_audit_failure()",
  );
  assert.equal(result(confirm(retry)).ok, true);
  assert.equal(count("records", c.where), 1);
  assert.equal(count("attempts", `${c.where} and outcome='success'`), 1);

  // R08: a queued scanner request must observe the role change, not the earlier preview.
  const roleChange = (actor, target, before, after) =>
    `set role service_role;select set_account_role('${actor}','${target}','${after}','${before}')`;
  const revoked = preview(c, staffB, result(issue(c, owner(), "GATEC02")));
  const [reassigned, forbidden] = await serialized(
    roleChange(adminId, staffB, "staff", "editor"),
    confirm(revoked),
  );
  assert.equal(reassigned.state, "updated");
  assert.equal(forbidden.error, "permission_denied");
  assert.equal(count("records", c.where), 1);
  const privileges = (actor) =>
    result(
      rpc(
        actor,
        "jsonb_build_object('edit',can_edit_content(),'scan',can_staff_verify())",
      ),
    );
  assert.deepEqual(privileges(staffB), { edit: true, scan: false });
  assert.equal(
    result(roleChange(adminId, staffB, "editor", "staff")).state,
    "updated",
  );
  assert.deepEqual(privileges(staffB), { edit: false, scan: true });

  // C09: race an official result against disabling the feature. The old criteria
  // survive the pause. Reopening under another combination must be refused.
  const toggle = newGate("synthetic-toggle");
  const paused = `update public.events set attendance_config=
    '{"enabled":false,"methods":{"staff_verified":false,"self_checkin":false}}'::jsonb
    where id='${toggle.id}' returning jsonb_build_object('paused',true)`;
  const on = preview(
    toggle,
    adminId,
    result(issue(toggle, owner(), "TOGGLE001")),
  );
  const [official, stopped] = await serialized(confirm(on), paused);
  assert.equal(official.ok, true);
  assert.equal(stopped.paused, true);
  assert.deepEqual(
    read(`attendance_requirements('${toggle.code}')`),
    staffOnly,
  );
  await assert.rejects(
    worker(`update public.events set attendance_config=(
    select attendance_config || '{"methods":{"self_checkin":true,"staff_verified":false}}'::jsonb
    from public.events where id='${legacyEventId}')
    where id='${toggle.id}'`),
    /attendance_requirements_locked/,
  );
  query(
    `update public.events set attendance_config=${gate()} where id='${toggle.id}'`,
  );
  const next = preview(
    toggle,
    adminId,
    result(issue(toggle, owner(), "TOGGLE002")),
  );
  const [, noLongerEnabled] = await serialized(paused, confirm(next));
  assert.equal(noLongerEnabled.ok, false);
  assert.equal(count("records", toggle.where), 1);
  assert.deepEqual(
    read(`attendance_requirements('${toggle.code}')`),
    staffOnly,
  );

  // Q07: lock acquired while open. PG wall-clock must be read again after waiting.
  const closing = newGate("synthetic-closing", 3);
  const deadline = preview(
    closing,
    staffA,
    result(issue(closing, owner(), "CLOSING01")),
  );
  const [, late] = await serialized(
    `select jsonb_build_object('locked',true) from public.events where id='${closing.id}' for no key update`,
    confirm(deadline),
    3.5,
  );
  assert.equal(late.error, "staff_verification_closed");
  assert.equal(count("records", closing.where), 0);
  assert.equal(
    count(
      "attempts",
      `${closing.where} and error_code='staff_verification_closed'`,
    ),
    1,
  );

  // R09: two active Admins demote themselves at once; only one can commit a change.
  const demoted = await race(
    roleChange(adminId, adminId, "admin", "editor"),
    roleChange(adminB, adminB, "admin", "staff"),
  );
  assert.deepEqual(demoted.map((entry) => entry.state).sort(), [
    "last_admin",
    "updated",
  ]);
  assert.equal(query("select count(*) from public.admin_users"), "1");
  assert.equal(count("role_history", "old_role='admin'"), 1);
  assert.equal(protectedRows(), legacyRows);
  return {
    interruptedUpgradeAndRecovery: "PASS",
    samePersonalQrAndReplay: "PASS",
    concurrentPendingAndDuplicateIdentity: "PASS",
    refreshBeforeAndAfterConfirm: "PASS",
    correctionRevisionAndUniqueIdentity: "PASS",
    snapshotAndCopyIsolation: "PASS",
    committedAuditAndAtomicFailure: "PASS",
    revokedRoleWhileWaiting: "PASS",
    pauseAndRequirementsLock: "PASS",
    gateClosedWhileWaiting: "PASS",
    concurrentLastAdmin: "PASS",
  };
}
