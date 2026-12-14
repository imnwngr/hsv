// @vitest-environment node
import { afterAll, beforeAll, expect, it } from "vitest";
import { randomBytes, randomUUID } from "node:crypto";
import type { PGlite } from "@electric-sql/pglite";
import { applyV2, baselineV2 } from "./helpers/attendanceV2Database";

let pg: PGlite;
const admin = randomUUID(),
  editor = randomUUID(),
  staff = randomUUID(),
  staff2 = randomUUID(),
  outsider = randomUUID();
const group = randomUUID(),
  alias = "attendance-gate";
const proof = () => ({
  browser: randomUUID(),
  secret: randomBytes(32).toString("hex"),
});
type Credential = ReturnType<typeof proof>;
type Reply = { ok: boolean; error?: string; state?: string };
type Issued = Reply & {
  token: string;
  pending: {
    id: string;
    revision: number;
    full_name: string;
    student_id: string;
    expires_at: string;
    token_expires_at: string;
  };
};
type Seen = Reply & {
  pending_id: string;
  revision: number;
  preview_id: string;
  full_name: string;
  student_id: string;
};
type RoleResult = {
  state: string;
  role?: string;
  lease?: string;
  target?: string;
};
type Session = string | null;

// Reset after every call, including rejected ACL checks. Each request commits in
// its own implicit transaction. All fixtures and ledgers are in memory only.
async function call<T = Reply>(
  actor: Session,
  expression: string,
  args: unknown[] = [],
): Promise<T> {
  const role =
    actor === null
      ? "anon"
      : actor === "service_role"
        ? "service_role"
        : "authenticated";
  await pg.query("select set_config('request.jwt.claim.sub',$1,false)", [
    role === "authenticated" ? actor : "",
  ]);
  await pg.exec("set role " + role);
  try {
    return (
      await pg.query<{ result: T }>(`select ${expression} as result`, args)
    ).rows[0].result;
  } finally {
    await pg.exec(
      "reset role; select set_config('request.jwt.claim.sub','',false)",
    );
  }
}
const begin = (
  email: string,
  request: string,
  role = "staff",
  actor: string = admin,
) =>
  call<RoleResult>("service_role", "begin_account_add($1,$2,$3,true,$4)", [
    actor,
    email,
    request,
    role,
  ]);
const finish = (
  email: string,
  lease: string | undefined,
  target: string | null,
  actor: string = admin,
) =>
  call<RoleResult>("service_role", "finish_account_add($1,$2,$3,$4)", [
    actor,
    email,
    lease,
    target,
  ]);
const setRole = (
  target: string,
  next: string | null,
  expected: string,
  actor: string = admin,
) =>
  call<RoleResult>("service_role", "set_account_role($1,$2,$3,$4)", [
    actor,
    target,
    next,
    expected,
  ]);
const addUser = async (id: string, email: string, confirmed = true) => {
  await pg.query(
    "insert into auth.users(id,email,email_confirmed_at,invited_at) values($1,$2,case when $3 then now() end,now())",
    [id, email, confirmed],
  );
};
const grantStaff = async (id: string, email: string) => {
  const op = await begin(email, randomUUID());
  expect(op).toMatchObject({ state: "grant", target: id, role: "staff" });
  expect(await finish(email, op.lease, id)).toMatchObject({
    state: "granted",
    role: "staff",
  });
};
beforeAll(async () => {
  pg = await baselineV2();
  for (const [id, email] of [
    [admin, "admin"],
    [editor, "editor"],
    [staff, "staff"],
    [staff2, "staff2"],
    [outsider, "outsider"],
  ])
    await addUser(id, email + "@example.invalid");
  await pg.query("insert into public.admin_users(user_id) values($1)", [admin]);
  await pg.query("insert into public.editor_users(user_id) values($1)", [
    editor,
  ]);
  await applyV2(pg);
  await grantStaff(staff, "staff@example.invalid");
  await grantStaff(staff2, "staff2@example.invalid");
  await pg.query("select set_config('request.jwt.claim.sub',$1,false)", [
    admin,
  ]);
  await pg.query(
    "insert into guests(id,name,kind,primary_alias) values($1,'Test group','group',$2)",
    [group, alias],
  );
  await pg.exec("select set_config('request.jwt.claim.sub','',false)");
}, 60000);
afterAll(async () => {
  await pg?.close();
});

let nextEvent = 0;
async function event() {
  const code = "staff-gate-" + ++nextEvent;
  const { id } = await call<{ id: string }>(admin, "save_event($1,$2)", [
    {
      code,
      title: "Fixture " + code,
      status: "draft",
      starts_at: new Date(Date.now() - 3600000).toISOString(),
      ends_at: new Date(Date.now() + 3600000).toISOString(),
      maps_url: "https://www.google.com/maps?q=10,105",
      location_method: "url",
    },
    [group],
  ]);
  await pg.query(
    `update events set status='published',attendance_config=jsonb_build_object(
    'enabled',true,'methods',jsonb_build_object('self_checkin',false,'staff_verified',true),
    'staff_verification',jsonb_build_object('starts_at',clock_timestamp()-interval '10 minutes',
                                          'ends_at',clock_timestamp()+interval '30 minutes'))
   where id=$1`,
    [id],
  );
  return code;
}
const request = (
  code: string,
  key: Credential,
  name = "Fixture Student",
  sid = "\t00ab01\u00a0",
  link = alias,
) =>
  call<Issued>(null, "attendance_request_staff_qr($1,$2,$3,$4,$5,$6)", [
    code,
    link,
    key.browser,
    key.secret,
    name,
    sid,
  ]);
const status = (code: string, key: Credential) =>
  call<Reply>(null, "attendance_staff_status($1,$2,$3,$4)", [
    code,
    alias,
    key.browser,
    key.secret,
  ]);
const refresh = (code: string, key: Credential, qr: Issued) =>
  call<Issued>(null, "attendance_refresh_staff_qr($1,$2,$3,$4,$5,$6)", [
    code,
    alias,
    key.browser,
    key.secret,
    qr.pending.id,
    qr.pending.revision,
  ]);
const scanner = (code: string, actor: Session = staff) =>
  call(actor, "attendance_scanner_status($1)", [code]);
const preview = (code: string, token: string, actor: Session = staff) =>
  call<Seen>(actor, "attendance_staff_preview($1,$2)", [code, token]);
const operation = (code: string, qr: Issued, seen: Seen) => [
  code,
  qr.token,
  seen.pending_id,
  seen.revision,
  seen.preview_id,
  randomUUID(),
];
const confirm = (args: unknown[], actor: Session = staff) =>
  call(actor, "attendance_staff_confirm($1,$2,$3,$4,$5,$6)", args);
const deny = (error: string) => ({ ok: false, error });
const total = async (code: string) => {
  const { rows } = await pg.query<{
    rows: number;
    pending: number;
    audits: number;
  }>(
    `
   select (select count(*)::int from attendance_private.records where event_id=e.id) as rows,
     (select count(*)::int from attendance_private.pending_checkins where event_id=e.id and state='pending') as pending,
     (select count(*)::int from attendance_private.attempts where event_id=e.id) as audits
   from events e where code=$1`,
    [code],
  );
  return rows[0];
};

it("R01 preserves Staff across lost invite response, recovery and retries without silently granting Editor", async () => {
  const email = "invited@example.invalid",
    requestId = randomUUID(),
    target = randomUUID();
  const op = await begin(email, requestId);
  expect(op).toMatchObject({ state: "invite", role: "staff" });
  expect(await begin(email, requestId)).toMatchObject({ state: "processing" });
  expect(await finish(email, op.lease, null)).toMatchObject({
    state: "delivery_unknown",
  });
  expect(await begin(email, randomUUID(), "editor")).toMatchObject({
    state: "role_conflict",
  });
  expect(
    await call(
      admin,
      "(select requested_role from account_add_recovery() where email=$1)",
      [email],
    ),
  ).toBe("staff");
  expect(
    await call(
      admin,
      "(select count(*)::int from editor_add_recovery() where email=$1)",
      [email],
    ),
  ).toBe(0);
  await addUser(target, email, false);
  const recovered = await begin(email, requestId);
  expect(recovered.state).toBe("grant");
  expect(await finish(email, recovered.lease, target)).toMatchObject({
    state: "granted",
    role: "staff",
    account_status: "invited",
  });
  await pg.query("update auth.users set email_confirmed_at=now() where id=$1", [
    target,
  ]);
  expect(await begin(email, requestId)).toMatchObject({
    state: "already_staff",
    role: "staff",
    account_status: "confirmed",
  });
  expect(await call(target, "effective_role()")).toBe("staff");
  expect(
    await call(editor, "(select role from role_directory() where user_id=$1)", [
      target,
    ]),
  ).toBe("staff");
  await expect(
    call("service_role", "set_editor_role($1,$2,false)", [admin, target]),
  ).rejects.toThrow();
  expect(await setRole(target, null, "editor")).toEqual({
    state: "role_changed",
  });
  expect(await setRole(target, null, "staff")).toMatchObject({
    state: "revoked",
  });
  expect(await begin(email, requestId)).toMatchObject({
    state: "role_changed",
  });
  expect(await finish(email, recovered.lease, target)).toMatchObject({
    state: "role_changed",
  });
  expect(
    (
      await pg.query(
        "select actor_id,old_role,new_role from attendance_private.role_history where subject_id=$1 order by id",
        [target],
      )
    ).rows,
  ).toEqual([
    { actor_id: admin, old_role: null, new_role: "staff" },
    { actor_id: admin, old_role: "staff", new_role: null },
  ]);
});

it("R04–R09 preserves existing role boundaries, denies privileged routes and protects the last active Admin", async () => {
  const code = await event(),
    key = proof(),
    qr = await request(code, key);
  for (const [id, role, edit, scan] of [
    [admin, "admin", true, true],
    [editor, "editor", true, false],
    [staff, "staff", false, true],
    [outsider, null, false, false],
  ] as const) {
    expect(await call(id, "effective_role()")).toBe(role);
    expect(await call(id, "can_edit_content()")).toBe(edit);
    expect(await call(id, "can_staff_verify()")).toBe(scan);
  }
  for (const actor of [outsider, editor]) {
    expect(await scanner(code, actor)).toEqual(deny("permission_denied"));
    expect(await preview(code, qr.token, actor)).toEqual(
      deny("permission_denied"),
    );
    expect(
      await confirm([code, qr.token, null, null, null, randomUUID()], actor),
    ).toEqual(deny("permission_denied"));
    await expect(call(actor, "attendance_staff_events()")).rejects.toThrow();
  }
  for (const name of [
    "attendance_display($1)",
    "attendance_results($1)",
    "attendance_pending($1)",
    "attendance_history($1,null)",
  ])
    await expect(call(staff, name, [code])).rejects.toThrow();
  expect(
    await call(
      staff,
      "attendance_admin_correct_student_id($1,$2,1,'Test','001','reason')",
      [code, randomUUID()],
    ),
  ).toEqual(deny("permission_denied"));
  for (const expression of [
    "(select count(*) from role_directory())",
    "(select count(*) from account_add_recovery())",
    "(select count(*) from attendance_private.staff_tokens)",
    "(select count(*) from attendance_private.role_history)",
  ])
    await expect(call(staff, expression)).rejects.toThrow();
  await expect(preview(code, qr.token, null)).rejects.toThrow();
  await expect(scanner(code, null)).rejects.toThrow();
  await expect(
    call(admin, "set_account_role($1,$2,'admin','editor')", [admin, editor]),
  ).rejects.toThrow();
  await expect(setRole(editor, "admin", "editor", editor)).rejects.toThrow();
  expect(await setRole(admin, "staff", "admin")).toEqual({
    state: "last_admin",
  });
  const inactive = randomUUID();
  await addUser(inactive, "unconfirmed@example.invalid", false);
  await pg.query("insert into public.admin_users(user_id) values($1)", [
    inactive,
  ]);
  expect(await setRole(admin, null, "admin")).toEqual({ state: "last_admin" });
  expect(await setRole(inactive, null, "admin")).toMatchObject({
    state: "revoked",
  });
  expect(await call(editor, "attendance_results($1)", [code])).toEqual([]);
  expect(await call(editor, "attendance_pending($1)", [code])).toHaveLength(1);
});

it("R02/R03/R06: one Staff can operate new A, B and C, never a draft or a closed/disabled gate", async () => {
  const codes = [await event(), await event(), await event()];
  for (const code of codes) {
    const qr = await request(code, proof());
    const seen = await preview(code, qr.token);
    expect(seen.ok).toBe(true);
    expect(await confirm(operation(code, qr, seen))).toMatchObject({
      ok: true,
      replayed: false,
      verified_count: 1,
    });
  }
  const code = await event(),
    key = proof(),
    qr = await request(code, key);
  await pg.query("update events set status='draft' where code=$1", [code]);
  const feed = await call<{ code: string }[]>(
    staff,
    "attendance_staff_events()",
  );
  expect(feed.map((e) => e.code)).toEqual(expect.arrayContaining(codes));
  expect(feed.map((e) => e.code)).not.toContain(code);
  expect(Object.keys(feed[0]).sort()).toEqual([
    "code",
    "ends_at",
    "id",
    "methods",
    "staff_state",
    "staff_verification",
    "starts_at",
    "title",
  ]);
  expect(await scanner(code)).toEqual(deny("event_unavailable"));
  expect(await preview(code, qr.token, admin)).toEqual(
    deny("event_unavailable"),
  );
  await pg.query("update events set status='published' where code=$1", [code]);
  expect(await preview(code, qr.token, admin)).toEqual(deny("stale_preview"));
  await pg.query(
    `update events set attendance_config=jsonb_set(attendance_config,'{staff_verification,ends_at}',
   to_jsonb(clock_timestamp()-interval '1 minute')) where code=$1`,
    [code],
  );
  expect(await scanner(code)).toMatchObject({
    ok: true,
    staff_state: "closed",
  });
  expect(await request(code, key)).toEqual(deny("staff_verification_closed"));
  expect(await preview(code, qr.token, admin)).toEqual(
    deny("staff_verification_closed"),
  );
  await pg.query(
    `update events set attendance_config='{"enabled":false,"methods":{"self_checkin":false,"staff_verified":false}}' where code=$1`,
    [code],
  );
  expect(await preview(code, qr.token)).toEqual(deny("attendance_disabled"));
  expect(await scanner(code)).toMatchObject({
    ok: true,
    staff_state: "disabled",
    staff_verification: null,
  });
});

it("Q01–Q04/Q11: only the owner can rotate a QR or recover pending, and no reads create attendance", async () => {
  const code = await event(),
    other = await event(),
    key = proof(),
    wrong = { ...key, secret: proof().secret };
  expect(await request(code, key, "x")).toEqual(deny("invalid_name"));
  expect(await request(code, key, "\t\r\n\u00a0\ufeff")).toEqual(
    deny("invalid_name"),
  );
  expect(await request(code, key, "Fixture Student", "12")).toEqual(
    deny("invalid_student_id"),
  );
  expect(await request(code, key, "Fixture Student", "001", "missing")).toEqual(
    deny("event_unavailable"),
  );
  expect(await status(code, key)).toMatchObject({ state: "none" });
  const qr = await request(code, key);
  expect(qr).toMatchObject({
    ok: true,
    state: "pending",
    pending: { student_id: "00AB01", revision: 1 },
  });
  expect(/^HSVS:[0-9a-f]{64}$/.test(qr.token)).toBe(true);
  expect(Date.parse(qr.pending.token_expires_at)).toBeLessThan(
    Date.parse(qr.pending.expires_at),
  );
  const qrStorage = await pg.query<{ only_hash: boolean }>(
    `
   select hash=sha256(convert_to($1,'UTF8')) and position($1 in to_jsonb(t)::text)=0 as only_hash
   from attendance_private.staff_tokens t where pending_id=$2`,
    [qr.token, qr.pending.id],
  );
  expect(qrStorage.rows).toEqual([{ only_hash: true }]);
  for (let i = 0; i < 3; i++) {
    const current = await status(code, key);
    expect(current).toMatchObject({ state: "pending", pending: qr.pending });
    expect(current).not.toHaveProperty("token");
  }
  expect(await status(code, wrong)).toMatchObject({ state: "none" });
  expect(await refresh(code, wrong, qr)).toEqual(deny("invalid_credential"));
  expect(await request(code, wrong)).toEqual(deny("invalid_credential"));
  expect(await preview(other, qr.token)).toEqual(deny("wrong_event"));
  expect(await preview(code, "HSV1:" + "0".repeat(64))).toEqual(
    deny("wrong_qr_type"),
  );
  for (const bad of [
    "HSVS:" + "A".repeat(64),
    "HSVS:short",
    qr.token.slice(5),
    qr.token + "x",
  ])
    expect(await preview(code, bad)).toEqual(deny("invalid_token"));
  const seen = await preview(code, qr.token);
  expect(Object.keys(seen).sort()).toEqual([
    "expires_at",
    "full_name",
    "ok",
    "pending_id",
    "preview_id",
    "revision",
    "server_time",
    "student_id",
  ]);
  expect((await preview(code, qr.token)).preview_id).toBe(seen.preview_id);
  expect(await total(code)).toEqual({ rows: 0, pending: 1, audits: 0 });
  const fresh = await refresh(code, key, qr);
  expect(fresh.pending.expires_at).toBe(qr.pending.expires_at);
  expect(fresh.pending.revision).toBe(2);
  expect(await refresh(code, key, qr)).toEqual(deny("stale_preview"));
  expect(fresh.token === qr.token).toBe(false);
  expect(await confirm(operation(code, qr, seen))).toEqual(
    deny("stale_preview"),
  );
  const same = await request(code, key);
  expect(same.pending).toMatchObject({
    id: qr.pending.id,
    revision: 3,
    expires_at: qr.pending.expires_at,
  });
  expect(await status(code, key)).toMatchObject({
    state: "pending",
    pending: { revision: 3 },
  });
  const old = await preview(code, same.token);
  const changed = await request(code, key, "Revised Student", "00099");
  expect(changed.pending).toMatchObject({
    id: qr.pending.id,
    revision: 4,
    expires_at: qr.pending.expires_at,
  });
  expect(await refresh(code, key, fresh)).toEqual(deny("stale_preview"));
  expect(await confirm(operation(code, same, old))).toEqual(
    deny("stale_preview"),
  );
  const revised = await preview(code, changed.token, admin);
  expect(revised).toMatchObject({
    student_id: "00099",
    full_name: "Revised Student",
    revision: 4,
  });
  expect(await confirm(operation(code, changed, revised), admin)).toMatchObject(
    { ok: true, replayed: false, verified_count: 1 },
  );
  const result = await refresh(code, key, changed);
  expect(result).toMatchObject({
    state: "verified",
    record: {
      student_id: "00099",
      staff_verified: true,
      attendance_completed: true,
    },
  });
  expect(result).not.toHaveProperty("token");
  expect(result).not.toHaveProperty("record.staff_verified_by");
  expect(await request(code, key, "Not applied", "999")).toMatchObject({
    state: "verified",
    record: { student_id: "00099" },
  });
  expect(await status(code, wrong)).toMatchObject({ state: "none" });
  expect(await total(code)).toEqual({ rows: 1, pending: 0, audits: 3 });
});

it("Q02/Q07 rejects expired token, expired pending and a retired group snapshot without extending the pending TTL", async () => {
  const code = await event(),
    key = proof(),
    qr = await request(code, key);
  const seen = await preview(code, qr.token);
  await pg.query(
    "update attendance_private.staff_tokens set expires_at=clock_timestamp()-interval '1 second' where pending_id=$1",
    [qr.pending.id],
  );
  expect(await preview(code, qr.token)).toEqual(deny("token_expired"));
  expect(await confirm(operation(code, qr, seen))).toEqual(
    deny("token_expired"),
  );
  const rotated = await refresh(code, key, qr);
  expect(rotated.pending.expires_at).toBe(qr.pending.expires_at);
  await pg.query(
    "update attendance_private.pending_checkins set expires_at=clock_timestamp()-interval '1 second' where id=$1",
    [qr.pending.id],
  );
  expect(await preview(code, rotated.token)).toEqual(deny("token_expired"));
  expect(await refresh(code, key, rotated)).toEqual(deny("token_expired"));
  expect(await status(code, key)).toMatchObject({ state: "expired" });
  const newQr = await request(code, key);
  expect(newQr.pending.id).not.toBe(qr.pending.id);
  const review = await preview(code, newQr.token);
  await pg.query(
    `delete from public.event_guests a using public.events e
   where e.id=a.event_id and e.code=$1 and a.primary_alias=$2`,
    [code, alias],
  );
  expect(await confirm(operation(code, newQr, review))).toEqual(
    deny("event_unavailable"),
  );
  expect(await total(code)).toEqual({ rows: 0, pending: 0, audits: 2 });
});

it("Q05/Q06: either Staff may preview; only the reviewed request wins, never link the loser by student id", async () => {
  const code = await event(),
    first = proof(),
    second = proof(),
    qr = await request(code, first);
  const other = await request(code, second, "Other Student", "00ab01");
  const seen = await preview(code, qr.token),
    also = await preview(code, qr.token, staff2),
    loser = await preview(code, other.token);
  expect(await total(code)).toEqual({ rows: 0, pending: 2, audits: 0 });
  expect(await confirm(operation(code, qr, also))).toEqual(
    deny("stale_preview"),
  );
  expect(await confirm(operation(code, qr, seen))).toMatchObject({
    ok: true,
    verified_count: 1,
  });
  expect(await confirm(operation(code, qr, also), staff2)).toEqual(
    deny("already_staff_verified"),
  );
  expect(await confirm(operation(code, other, loser))).toEqual(
    deny("conflict_mssv"),
  );
  expect(await status(code, second)).toMatchObject({
    state: "pending",
    pending: { full_name: "Other Student" },
  });
  expect(await status(code, second)).not.toHaveProperty("record");
  expect(await scanner(code, staff2)).toMatchObject({
    ok: true,
    verified_count: 1,
  });
  expect(await call(editor, "attendance_results($1)", [code])).toMatchObject([
    { staff_verified_by: staff, student_id: "00AB01" },
  ]);
  expect(await total(code)).toEqual({ rows: 1, pending: 1, audits: 4 });
  const rejected = await pg.query(
    `select record_id,actor_id,student_id,round,fixation from attendance_private.attempts a
   join events e on e.id=a.event_id where e.code=$1 and a.error_code='conflict_mssv'`,
    [code],
  );
  expect(rejected.rows).toEqual([
    {
      record_id: null,
      actor_id: staff,
      student_id: "00AB01",
      round: null,
      fixation: null,
    },
  ]);
});

it("Q08: only the same live operator and exact request can replay a committed receipt after closure and cleanup", async () => {
  const code = await event(),
    key = proof(),
    qr = await request(code, key),
    seen = await preview(code, qr.token);
  const body = operation(code, qr, seen);
  const result = await confirm(body);
  expect(result).toMatchObject({
    ok: true,
    verified_count: 1,
    replayed: false,
  });
  expect(await confirm(body)).toEqual({ ...result, replayed: true });
  expect(await confirm(body, staff2)).toEqual(deny("invalid_operation"));
  for (const [index, value] of [
    [0, await event()],
    [1, "HSVS:" + "0".repeat(64)],
    [2, randomUUID()],
    [3, seen.revision + 1],
    [4, randomUUID()],
  ] as const) {
    const changed = [...body];
    changed[index] = value;
    expect(await confirm(changed)).toEqual(deny("invalid_operation"));
  }
  await pg.query(
    `update events set attendance_config=jsonb_set(attendance_config,'{staff_verification,ends_at}',
   to_jsonb(clock_timestamp()-interval '1 minute')) where code=$1`,
    [code],
  );
  expect(await confirm(operation(code, qr, seen))).toEqual(
    deny("staff_verification_closed"),
  );
  await pg.query(
    "update attendance_private.staff_tokens set expires_at=clock_timestamp()-interval '2 days' where pending_id=$1",
    [seen.pending_id],
  );
  await pg.query(
    "update attendance_private.pending_checkins set expires_at=clock_timestamp()-interval '2 days' where id=$1",
    [seen.pending_id],
  );
  expect(
    (await pg.query("select attendance_private.prune_staff(1) counts")).rows[0],
  ).toMatchObject({ counts: { pending: 1, tokens: 1, operations: 0 } });
  expect(await confirm(body)).toEqual({ ...result, replayed: true });
  expect(await status(code, key)).toMatchObject({ state: "verified" });
  expect(await total(code)).toEqual({ rows: 1, pending: 0, audits: 9 });
  const audits = await pg.query(
    `select replayed,actor_id,operation_id,method from attendance_private.attempts
   where operation_id=$1 and outcome='success' order by id`,
    [body[5]],
  );
  expect(audits.rows).toEqual(
    [false, true, true].map((replayed) => ({
      replayed,
      actor_id: staff,
      operation_id: body[5],
      method: "staff_verified",
    })),
  );
  await pg.query(
    "update attendance_private.staff_operations set expires_at=clock_timestamp()-interval '1 minute' where operation_id=$1",
    [body[5]],
  );
  expect(await confirm(body)).toEqual(deny("invalid_operation"));
  expect(
    (await pg.query("select attendance_private.prune_staff(1) counts")).rows[0],
  ).toMatchObject({ counts: { operations: 1 } });
  expect(await call(editor, "attendance_results($1)", [code])).toHaveLength(1);
});

it("R08/Q07: a session changed to Editor or revoked can no longer confirm, scan or replay; evidence survives", async () => {
  const account = randomUUID(),
    email = "revocable@example.invalid";
  await addUser(account, email);
  await grantStaff(account, email);
  const code = await event(),
    next = await event(),
    qr = await request(code, proof()),
    other = await request(next, proof());
  const body = operation(code, qr, await preview(code, qr.token, account));
  const another = operation(
    next,
    other,
    await preview(next, other.token, account),
  );
  expect((await confirm(body, account)).ok).toBe(true);
  expect(await setRole(account, "editor", "staff")).toMatchObject({
    state: "updated",
  });
  expect(await call(account, "can_edit_content()")).toBe(true);
  expect(await confirm(another, account)).toEqual(deny("permission_denied"));
  expect(await confirm(body, account)).toEqual(deny("permission_denied"));
  expect(await scanner(next, account)).toEqual(deny("permission_denied"));
  expect(await setRole(account, "staff", "editor")).toMatchObject({
    state: "updated",
  });
  expect(await call(account, "can_edit_content()")).toBe(false);
  expect(await scanner(next, account)).toMatchObject({
    ok: true,
    verified_count: 0,
  });
  expect(await setRole(account, null, "staff")).toMatchObject({
    state: "revoked",
  });
  expect(await preview(next, other.token, account)).toEqual(
    deny("permission_denied"),
  );
  expect(await call(editor, "attendance_results($1)", [code])).toMatchObject([
    { staff_verified_by: account },
  ]);
});

it("A1: an injected synthetic audit failure rolls back record, frozen requirements, consumption and receipt together", async () => {
  const code = await event(),
    key = proof(),
    qr = await request(code, key);
  const body = operation(code, qr, await preview(code, qr.token));
  await pg.exec(`create function attendance_private.test_fail_staff_success() returns trigger language plpgsql as $$
  begin if new.outcome='success' and new.method='staff_verified' then raise exception 'synthetic failure'; end if; return new; end $$;
  create trigger test_staff_audit before insert on attendance_private.attempts
    for each row execute function attendance_private.test_fail_staff_success();`);
  try {
    expect(await confirm(body)).toEqual(deny("internal_error"));
  } finally {
    await pg.exec(
      "drop trigger test_staff_audit on attendance_private.attempts; drop function attendance_private.test_fail_staff_success()",
    );
  }
  expect(await total(code)).toEqual({ rows: 0, pending: 1, audits: 1 });
  expect(
    (
      await pg.query(
        `select outcome,error_code,record_id,
   exists(select from attendance_private.staff_operations where operation_id=$1) as receipt,
   exists(select from attendance_private.requirements r where r.event_id=a.event_id) as frozen
   from attendance_private.attempts a where operation_id=$1`,
        [body[5]],
      )
    ).rows,
  ).toEqual([
    {
      outcome: "error",
      error_code: "internal_error",
      record_id: null,
      receipt: false,
      frozen: false,
    },
  ]);
  expect(await confirm(body)).toMatchObject({
    ok: true,
    replayed: false,
    verified_count: 1,
  });
});

it("Staff + Self: same credential finishes both rounds after gate close; gate total is not completion", async () => {
  const code = await event(),
    key = proof();
  await pg.query(
    `update events set attendance_config=jsonb_build_object('enabled',true,
   'methods',jsonb_build_object('self_checkin',true,'staff_verified',true),
   'staff_verification',jsonb_build_object('starts_at',clock_timestamp()-interval '30 minutes','ends_at',clock_timestamp()+interval '1 minute'),
   'duration_minutes',5,'round_one',clock_timestamp()-interval '20 seconds','round_two',clock_timestamp()+interval '10 minutes',
   'latitude',10,'longitude',105,'radius_m',100,'qr_seconds',60,
   'pin_confirmed',true,'pin_source',attendance_private.location_source(events)::text)
   where code=$1`,
    [code],
  );
  const qr = await request(code, key),
    review = await preview(code, qr.token);
  expect(await confirm(operation(code, qr, review))).toMatchObject({
    ok: true,
    verified_count: 1,
  });
  expect(await status(code, key)).toMatchObject({
    state: "verified",
    record: {
      staff_verified: true,
      required_methods: { self_checkin: true, staff_verified: true },
      completed_rounds: [],
      attendance_completed: false,
    },
  });
  await pg.query(
    `update events set attendance_config=jsonb_set(attendance_config,'{staff_verification,ends_at}',
    to_jsonb(clock_timestamp()-interval '1 minute')) where code=$1`,
    [code],
  );
  expect(await scanner(code)).toMatchObject({
    staff_state: "closed",
    verified_count: 1,
  });
  async function self(credential: Credential) {
    const display = await call<{ token: string }>(
      editor,
      "attendance_display($1)",
      [code],
    );
    return call(
      null,
      `attendance_submit($1,$2,$3,$4,'Fixture Student','00AB01',$5,
     jsonb_build_object('latitude',10,'longitude',105,'accuracy',5,'captured_at',clock_timestamp()))`,
      [code, alias, credential.browser, credential.secret, display.token],
    );
  }
  expect(await self(proof())).toEqual(deny("staff_verification_required"));
  expect(await self(key)).toMatchObject({
    ok: true,
    round: 1,
    record: { completed_rounds: [1], attendance_completed: false },
  });
  await pg.query(
    `update events set attendance_config=attendance_config || jsonb_build_object(
   'round_one',clock_timestamp()-interval '15 minutes','round_two',clock_timestamp()-interval '20 seconds')
   where code=$1`,
    [code],
  );
  expect(await self(key)).toMatchObject({
    ok: true,
    round: 2,
    record: { completed_rounds: [1, 2], attendance_completed: true },
  });
  expect(await call(editor, "attendance_results($1)", [code])).toMatchObject([
    {
      student_id: "00AB01",
      staff_verified_by: staff,
      attendance_completed: true,
    },
  ]);
  expect(await total(code)).toEqual({ rows: 1, pending: 0, audits: 4 });
});
