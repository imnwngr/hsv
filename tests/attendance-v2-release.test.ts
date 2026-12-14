// @vitest-environment node
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { baselineV2, sqlV2, v2Files } from "./helpers/attendanceV2Database";

let pg: PGlite;
type Json = Record<string, unknown>;
type Receipt = { ok: boolean; error?: string; round?: number; record?: Json };
type Subject = { browser: string; secret: string; name: string; sid: string };
const admin = randomUUID(),
  editor = randomUUID(),
  group = randomUUID(),
  otherGroup = randomUUID();
const self = { self_checkin: true, staff_verified: false };
const staff = { self_checkin: false, staff_verified: true };
const both = { self_checkin: true, staff_verified: true };
const off = { self_checkin: false, staff_verified: false };
const person = (sid: string): Subject => ({
  browser: randomUUID(),
  secret: randomBytes(32).toString("hex"),
  name: "Synthetic attendee",
  sid,
});
const oldOwner = person("0001.DEMO");
const oldInactive = person("0002.DEMO");
const at = (seconds: number) =>
  new Date(Date.now() + 1000 * seconds).toISOString();
const gate = () => ({ starts_at: at(-1800), ends_at: at(600) });
const position = () => ({
  latitude: 10,
  longitude: 105,
  accuracy: 1,
  captured_at: at(0),
});

async function value<T = unknown>(
  sql: string,
  args: unknown[] = [],
): Promise<T> {
  return (await pg.query<{ v: T }>("select " + sql + " as v", args)).rows[0].v;
}
async function actor(id: string) {
  await value("set_config('request.jwt.claim.sub',$1,false)", [id]);
}
async function asRole<T>(
  role: "anon" | "authenticated",
  id: string,
  run: () => Promise<T>,
) {
  await actor(id);
  await pg.exec("set role " + role);
  try {
    return await run();
  } finally {
    await pg.exec("reset role");
    await actor(admin);
  }
}
async function event(code: string, active = true) {
  await value("public.save_event($1,$2)", [
    {
      code,
      title: "Synthetic event",
      starts_at: at(-7200),
      ends_at: at(7200),
      status: "draft",
      location_method: "url",
      maps_url: "https://www.google.com/maps?q=10,105",
    },
    [group, otherGroup],
  ]);
  await pg.query("update public.events set status='published' where code=$1", [
    code,
  ]);
  if (active)
    await pg.query(
      `update public.events e set attendance_config=jsonb_build_object(
    'enabled',true,'radius_m',50,'qr_seconds',60,'latitude',10,'longitude',105,
    'pin_confirmed',true,'pin_source',attendance_private.location_source(e)::text,
    'round_one',clock_timestamp()-interval '1 minute','round_two',clock_timestamp()+interval '20 minutes')
    where code=$1`,
      [code],
    );
}
const configure = (code: string, c: Json | null) =>
  pg.query("update public.events set attendance_config=$1 where code=$2", [
    c,
    code,
  ]);
const config = (code: string) =>
  value<Json>("(select attendance_config from public.events where code=$1)", [
    code,
  ]);
const display = (code: string) =>
  value<{ token: string | null; round: number | null }>(
    "public.attendance_display($1)",
    [code],
  );
const own = (code: string, u: Subject) =>
  value<Json | null>("public.attendance_own($1,$2,$3)", [
    code,
    u.browser,
    u.secret,
  ]);
const edit = (code: string, u: Subject, name: string, sid = u.sid) =>
  value<Receipt>("public.attendance_edit($1,$2,$3,$4,$5)", [
    code,
    u.browser,
    u.secret,
    name,
    sid,
  ]);
const submit = (
  code: string,
  u: Subject,
  token: string | null,
  fix: Json | null = position(),
  alias = "group",
) =>
  value<Receipt>("public.attendance_submit($1,$2,$3,$4,$5,$6,$7,$8)", [
    code,
    alias,
    u.browser,
    u.secret,
    u.name,
    u.sid,
    token,
    fix,
  ]);
const status = (code: string, alias = "group") =>
  value<Json>("public.attendance_status($1,$2)", [code, alias]);
const requirements = (code: string) =>
  value<Json | null>("public.attendance_requirements($1)", [code]);
const results = (code: string) =>
  value<Json[]>("public.attendance_results($1)", [code]);
const lastAudit = async () =>
  (
    await pg.query<Json>(`select event_id,record_id,method,round,student_id,
  client_ip::text,actor_id,user_agent,fixation,distance_m,outcome,error_code
  from attendance_private.attempts order by id desc limit 1`)
  ).rows[0];
const auditCount = () =>
  value<number>("(select count(*)::int from attendance_private.attempts)");
const correct = (
  code: string,
  r: Json,
  sid: string,
  reason: string,
  name = r.full_name,
) =>
  value<Receipt>(
    "public.attendance_admin_correct_student_id($1,$2,$3,$4,$5,$6)",
    [code, r.id, r.revision, name, sid, reason],
  );
const history = (code: string, id: unknown, offset = 0, limit = 50) =>
  value<{ edits: Json[]; attempts: Json[]; has_more: boolean }>(
    "public.attendance_history($1,$2,$3,$4)",
    [code, id, offset, limit],
  );

async function guardedFailure(sql: string, expected: RegExp) {
  try {
    await expect(pg.exec(sql)).rejects.toThrow(expected);
  } finally {
    await pg.exec("rollback");
  }
}

let before: unknown, after: unknown, oldRecord: Json | null;
beforeAll(async () => {
  pg = await baselineV2();
  await pg.query(
    `insert into auth.users(id,email,email_confirmed_at) values
    ($1,'admin@fixture.invalid',now()),($2,'editor@fixture.invalid',now())`,
    [admin, editor],
  );
  await pg.query("insert into public.admin_users(user_id) values ($1)", [
    admin,
  ]);
  await pg.query("insert into public.editor_users(user_id) values ($1)", [
    editor,
  ]);
  await actor(admin);
  await pg.query(
    `insert into public.guests(id,name,kind,primary_alias) values
    ($1,'Group','group','group'),($2,'Other','group','other')`,
    [group, otherGroup],
  );
  await event("legacy-null", false);
  await event("legacy-active");
  await event("legacy-stopped");
  for (const [code, u] of [
    ["legacy-active", oldOwner],
    ["legacy-stopped", oldInactive],
  ] as const) {
    const qr = await display(code);
    expect((await submit(code, u, qr.token)).ok).toBe(true);
  }
  await edit("legacy-active", oldOwner, "Legacy edit");
  oldRecord = await own("legacy-active", oldOwner);
  await configure("legacy-stopped", {
    ...(await config("legacy-stopped")),
    enabled: false,
  });
  before = (await pg.exec(sqlV2("00-preflight.sql"))).at(-2)?.rows;
  // Test missing steps, a transaction abort part-way through 02, and recovery
  // without erasing any previously committed step or inventing a server version.
  await guardedFailure(sqlV2("02-core.sql"), /prerequisites/);
  await pg.exec(sqlV2("01-roles.sql"));
  await guardedFailure(
    sqlV2("02-core.sql").replace(
      "commit;",
      () => "do $$ begin raise exception 'fixture stop'; end $$; commit;",
    ),
    /fixture stop/,
  );
  expect(await value("to_regclass('attendance_private.attempts')")).toBeNull();
  expect(await value("public.account_role_capabilities()")).toMatchObject({
    version: 2,
  });
  await pg.exec(sqlV2("02-core.sql"));
  await guardedFailure(sqlV2("04-admin.sql"), /prerequisites/);
  expect(await value("public.attendance_capabilities()")).toMatchObject({
    version: 1,
  });
  expect(await status("legacy-active")).toMatchObject({ version: 1 });
  await expect(
    configure("legacy-null", { methods: staff, staff_verification: gate() }),
  ).rejects.toThrow("attendance_upgrade_incomplete");
  await pg.exec(sqlV2("03-staff.sql"));
  await pg.exec(sqlV2("04-admin.sql"));
  after = (await pg.exec(sqlV2("05-postflight.sql"))).at(-2)?.rows;
}, 60000);
afterAll(async () => {
  await pg?.close();
});

it("D10/D11 preserves legacy records, edit history, credentials, active and paused criteria; rejects replay", async () => {
  expect(before).toHaveLength(7);
  expect(after).toEqual(before);
  expect(await config("legacy-null")).toBeNull();
  expect(await status("legacy-null")).toMatchObject({
    eligible: false,
    methods: off,
  });
  expect(await status("legacy-active")).toMatchObject({
    version: 2,
    eligible: true,
    methods: self,
    duration_minutes: 15,
  });
  expect(await own("legacy-active", oldOwner)).toMatchObject({
    ...oldRecord,
    full_name: "Legacy edit",
    staff_verified: false,
    staff_verified_at: null,
    required_methods: self,
    count: 1,
    required_rounds: [1, 2],
    completed_rounds: [1],
    attendance_completed: false,
  });
  expect(
    (await history("legacy-active", oldRecord?.id)).edits[0],
  ).toMatchObject({ actor_id: null, reason: null, kind: null });
  expect(await requirements("legacy-stopped")).toEqual(self);
  expect(await own("legacy-stopped", oldInactive)).toMatchObject({
    staff_verified: false,
    count: 1,
    attendance_completed: false,
  });
  expect(await status("legacy-stopped")).toMatchObject({
    eligible: false,
    methods: off,
  });
  expect(await auditCount()).toBe(0);
  expect(
    await asRole("authenticated", editor, () =>
      value("public.effective_role()"),
    ),
  ).toBe("editor");
  for (const file of v2Files)
    await guardedFailure(sqlV2(file), /replay|already applied|partial/i);
  expect((await pg.exec(sqlV2("05-postflight.sql"))).at(-2)?.rows).toEqual(
    before,
  );
});

it("D11 pins normalized SHA-256 for all reviewed artifacts and records no fake deployment", () => {
  const manifest = JSON.parse(sqlV2("manifest.json"));
  expect(manifest.status).toBe("pending");
  expect(manifest.steps.map((s: { file: string }) => s.file)).toEqual(v2Files);
  for (const step of manifest.steps)
    expect(step).toMatchObject({
      status: "pending",
      migration_file: null,
      migration_version: null,
    });
  for (const artifact of [
    manifest.preflight,
    ...manifest.steps,
    manifest.postflight,
    manifest.edge,
    { ...manifest.frontend, file: manifest.frontend.gate },
  ]) {
    expect(
      createHash("sha256")
        .update(sqlV2(artifact.file).replaceAll("\r\n", "\n"))
        .digest("hex"),
      artifact.file,
    ).toBe(artifact.sha256);
  }
});

it("D11 exercises the deployment gate with mocked capabilities only: partial upgrades fail closed", async () => {
  const script = readFileSync("scripts/check-hsv-backend.mjs", "utf8");
  const responses: Record<string, unknown> = {};
  for (const name of [
    "hsv_v3_capabilities",
    "attendance_capabilities",
    "hsv4_capabilities",
    "account_role_capabilities",
  ]) {
    responses[name] = await value("public." + name + "()");
  }
  const mock = (data: Record<string, unknown>) =>
    runInNewContext("(async()=>{" + script + "})()", {
      URL,
      AbortSignal,
      console: { log: () => undefined },
      process: {
        env: {
          VITE_SUPABASE_URL:
            "https://" +
            JSON.parse(sqlV2("manifest.json")).project_ref +
            ".supabase.co",
          VITE_SUPABASE_PUBLISHABLE_KEY: "unused-fixture",
        },
      },
      fetch: async (url: URL) => ({
        ok: true,
        json: async () => data[url.pathname.split("/").at(-1)!],
      }),
    });
  await expect(mock(responses)).resolves.toBeUndefined();
  for (const name of Object.keys(responses))
    await expect(
      mock({ ...responses, [name]: { version: 1 } }),
    ).rejects.toThrow();
  await expect(
    mock({
      ...responses,
      attendance_capabilities: {
        version: 2,
        duration_minutes: true,
        staff_verified: true,
      },
    }),
  ).rejects.toThrow();
});

it("C01/C02/C06/C09/C12: one Self QR admits many credentials, not a second round or different group", async () => {
  const code = "self-rounds",
    first = person("00027"),
    other = person("00028");
  await event(code);
  const initial = {
    ...(await config(code)),
    methods: self,
    duration_minutes: 10,
  };
  await configure(code, initial);
  const qr = await display(code);
  expect(qr.round).toBe(1);
  expect(await status(code)).toMatchObject({
    round: 1,
    staff_state: "disabled",
    duration_minutes: 10,
  });
  expect(await requirements(code)).toBeNull();
  const a = await asRole("anon", "", () => submit(code, first, qr.token));
  expect(a).toMatchObject({
    ok: true,
    round: 1,
    record: { count: 1, required_methods: self, attendance_completed: false },
  });
  expect(await lastAudit()).toMatchObject({
    method: "self_checkin",
    actor_id: null,
    record_id: a.record?.id,
    outcome: "success",
  });
  expect(await requirements(code)).toEqual(self);
  expect(await submit(code, other, qr.token)).toMatchObject({
    ok: true,
    round: 1,
  });
  expect(await submit(code, first, qr.token)).toMatchObject({
    error: "duplicate_round",
  });
  expect(
    await submit(code, first, qr.token, position(), "other"),
  ).toMatchObject({ error: "invalid_credential" });
  expect(
    await submit(code, { ...first, secret: other.secret }, qr.token),
  ).toMatchObject({ error: "invalid_credential" });
  expect(await own(code, { ...first, secret: other.secret })).toBeNull();
  expect(await submit(code, person(first.sid), qr.token)).toMatchObject({
    error: "invalid_credential",
  });
  expect(await lastAudit()).toMatchObject({
    error_code: "conflict_mssv",
    record_id: null,
  });
  expect(await results(code)).toHaveLength(2);
  await configure(code, { methods: off });
  expect(await status(code)).toMatchObject({ methods: off, eligible: false });
  expect((await display(code)).token).toBeNull();
  expect(await submit(code, first, qr.token)).toMatchObject({
    error: "attendance_disabled",
  });
  expect(await own(code, first)).toMatchObject({
    count: 1,
    attendance_completed: false,
  });
  await expect(
    configure(code, { methods: staff, staff_verification: gate() }),
  ).rejects.toThrow("attendance_requirements_locked");
  await configure(code, initial);
  expect(await submit(code, person("00029"), qr.token)).toMatchObject({
    error: "invalid_token",
  });
  await configure(code, {
    ...initial,
    round_one: at(-1800),
    round_two: at(-60),
  });
  const second = await display(code);
  expect(second.round).toBe(2);
  expect(
    await submit(code, { ...first, sid: "00990" }, second.token),
  ).toMatchObject({ error: "student_locked" });
  const completed = await submit(code, first, second.token);
  expect(completed).toMatchObject({
    ok: true,
    round: 2,
    record: {
      id: a.record?.id,
      count: 2,
      completed_rounds: [1, 2],
      attendance_completed: true,
    },
  });
  await configure(code, { methods: off });
  expect(await own(code, first)).toEqual(completed.record);
  expect(await results(code)).toEqual(
    expect.arrayContaining([expect.objectContaining(completed.record!)]),
  );
  expect(
    (await history(code, a.record?.id)).attempts
      .filter((row) => row.outcome === "success")
      .map((row) => row.round),
  ).toEqual([2, 1]);
  expect(await edit(code, first, "Updated while closed")).toMatchObject({
    ok: true,
    record: { attendance_completed: true },
  });
});

it("C03/C04/C07/D11: derives enabled, rejects malformed and impossible windows, protects old saves", async () => {
  const code = "strict-config";
  await event(code);
  const base = await config(code);
  const starts = at(-60);
  for (const invalid of [
    {
      methods: { ...staff, staff_verified: "true" },
      staff_verification: gate(),
    },
    { methods: staff, enabled: false, staff_verification: gate() },
    {
      methods: staff,
      staff_verification: { starts_at: starts, ends_at: starts },
    },
    {
      methods: staff,
      staff_verification: { starts_at: at(10), ends_at: at(-1) },
    },
    {
      methods: staff,
      staff_verification: {
        starts_at: starts.replace("Z", ""),
        ends_at: at(60),
      },
    },
    { methods: staff, staff_verification: gate(), attendance_completed: true },
    { methods: staff, staff_verification: gate(), latitude: "10" },
    { ...base, methods: self, round_two: at(10) },
    { ...base, methods: self, pin_confirmed: false },
    { ...base, methods: self, round_two: at(7200) },
    { ...base, methods: self, duration_minutes: 1.5 },
    {
      ...base,
      methods: both,
      staff_verification: { starts_at: at(1000), ends_at: at(1200) },
    },
  ])
    await expect(configure(code, invalid)).rejects.toThrow(/invalid_/);
  await configure(code, { methods: staff, staff_verification: gate() });
  expect(await config(code)).toMatchObject({ enabled: true, methods: staff });
  expect(await status(code)).toMatchObject({
    eligible: true,
    round: null,
    staff_state: "open",
  });
  expect((await display(code)).token).toBeNull();
  expect(await submit(code, person("GATE01"), null)).toMatchObject({
    error: "method_disabled",
  });
  const payload = await value<Json>(
    "(select public.event_payload_v110(e) from public.events e where e.code=$1)",
    [code],
  );
  // A v1 tab retaining the enabled flag but stripping v2 methods cannot lose the Staff window.
  await expect(
    asRole("authenticated", editor, () =>
      value("public.save_event($1,$2,$3,$4)", [
        { ...payload, attendance_config: base },
        [group, otherGroup],
        payload.id,
        payload.updated_at,
      ]),
    ),
  ).rejects.toThrow("attendance_config_reload_required");
  expect(await config(code)).toMatchObject({ methods: staff });
  await configure(code, { ...base, methods: both, staff_verification: gate() });
  expect(
    await submit(code, person("GATE02"), (await display(code)).token, {
      ...position(),
      staff_verified: true,
    }),
  ).toMatchObject({
    error: "staff_verification_required",
  });
  expect(await requirements(code)).toBeNull();
  expect(await results(code)).toEqual([]);
});

it("C08/C10: stop/reopen and reschedule invalidate Self; duplication carries no attendance state", async () => {
  const code = "clone-source",
    u = person("CLONE1");
  await event(code);
  const original = await config(code);
  const qr = await display(code);
  await pg.query("update public.events set status='draft' where code=$1", [
    code,
  ]);
  expect(await status(code)).toMatchObject({ eligible: false });
  expect(await submit(code, u, qr.token)).toMatchObject({
    error: "event_unavailable",
  });
  await pg.query("update public.events set status='published' where code=$1", [
    code,
  ]);
  expect(await submit(code, u, qr.token)).toMatchObject({
    error: "invalid_token",
  });
  const changed = await display(code);
  await configure(code, { ...original, round_two: at(1800) });
  await configure(code, original);
  expect(await submit(code, u, changed.token)).toMatchObject({
    error: "invalid_token",
  });
  const fresh = await display(code);
  const done = await submit(code, u, fresh.token);
  expect(done.ok).toBe(true);
  await edit(code, u, "Edited before cloning");
  const copy = await value<{ id: string; code: string }>(
    "public.duplicate_event($1,$2)",
    [done.record?.event_id, randomUUID()],
  );
  expect(await config(copy.code)).toEqual(original);
  expect(await requirements(copy.code)).toBeNull();
  expect(await results(copy.code)).toEqual([]);
  expect(await own(copy.code, u)).toBeNull();
  expect(await history(copy.code, null)).toEqual({
    edits: [],
    attempts: [],
    has_more: false,
  });
  expect(await submit(copy.code, u, fresh.token)).toMatchObject({
    error: "invalid_credential",
  });
  expect(await lastAudit()).toMatchObject({
    event_id: copy.id,
    record_id: null,
    error_code: "wrong_event",
  });
  expect(await status(code, "missing")).toMatchObject({ eligible: false });
  await pg.query(
    "delete from public.event_guests where event_id=$1 and primary_alias='group'",
    [done.record?.event_id],
  );
  expect(await submit(code, u, fresh.token)).toMatchObject({
    error: "event_unavailable",
  });
  expect(await own(code, u)).toMatchObject({
    full_name: "Edited before cloning",
  });
});

it("C11/D01/D03: one bounded audit per submitted decision, with unlinked rejections and server time", async () => {
  const code = "audit-event",
    u = person("AUDIT-1");
  await event(code);
  const start = await auditCount(),
    token = (await display(code)).token;
  const reject = async (fix: Json | null, error: string, qr = token) => {
    expect(await submit(code, u, qr, fix)).toMatchObject({ ok: false, error });
    expect(await lastAudit()).toMatchObject({
      outcome: "rejected",
      method: "self_checkin",
      round: 1,
      error_code: error,
      record_id: null,
    });
  };
  await value("set_config('request.headers',$1,false)", ["not valid json"]);
  await reject(null, "location_required");
  await value("set_config('request.headers',$1,false)", [
    JSON.stringify({
      "x-forwarded-for": "not valid",
      "user-agent": "Browser".repeat(200),
      cookie: "fixture-cookie",
      authorization: "omitted",
    }),
  ]);
  await reject(
    { ...position(), accuracy: 90, other: "do not retain" },
    "location_inaccurate",
  );
  const bad = await lastAudit();
  expect(bad).toMatchObject({
    client_ip: null,
    distance_m: 0,
    fixation: { accuracy: 90 },
  });
  expect(bad.fixation).not.toHaveProperty("other");
  expect(bad.user_agent).toHaveLength(512);
  await value("set_config('request.headers',$1,false)", [
    JSON.stringify({
      "x-forwarded-for": "192.0.2.5, 192.0.2.8",
      "user-agent": "Browser".repeat(74) + token,
    }),
  ]);
  await reject({ ...position(), latitude: 11 }, "outside_radius");
  const far = await lastAudit();
  expect(far.client_ip).toMatch(/^192\.0\.2\.5/);
  expect(far.user_agent).toBeNull();
  expect(far.distance_m).toBeGreaterThan(100000);
  await value("set_config('request.headers',$1,false)", ["x".repeat(18000)]);
  await reject({ ...position(), captured_at: at(-31) }, "location_stale");
  await reject({ ...position(), captured_at: at(15) }, "location_stale");
  await reject({ ...position(), accuracy: "1" }, "location_required");
  expect((await lastAudit()).fixation).not.toHaveProperty("accuracy");
  await reject({ ...position(), longitude: 181 }, "location_required");
  await reject({ ...position(), latitude: "NaN" }, "location_required");
  await reject({ ...position(), extra: "z".repeat(9000) }, "location_required");
  await reject(position(), "wrong_qr_type", "HSVS:synthetic");
  await reject(position(), "invalid_token", "not-a-qr");
  await pg.query(
    "update attendance_private.tokens set expires_at=clock_timestamp()-interval '2 seconds' where token=substring($1 from 6)",
    [token],
  );
  await reject(position(), "token_expired");
  await value("set_config('request.headers','',false)");
  expect(await submit("unknown", u, null)).toMatchObject({
    error: "event_unavailable",
  });
  expect(await lastAudit()).toMatchObject({
    event_id: null,
    record_id: null,
    client_ip: null,
    user_agent: null,
  });
  expect(await auditCount()).toBe(start + 13);
  expect(await requirements(code)).toBeNull();
  const page1 = await history(code, null, 0, 5),
    page2 = await history(code, null, 5, 5);
  expect(page1.has_more && page2.has_more).toBe(true);
  expect(
    new Set(page1.attempts.concat(page2.attempts).map((row) => row.id)).size,
  ).toBe(10);
  expect((await history(code, null, 10, 5)).attempts).toHaveLength(2);
  await expect(history(code, oldRecord?.id)).rejects.toThrow(
    "event_unavailable",
  );
  const cfg = await config(code);
  const check = async (time: unknown) =>
    value<number | null>(
      "(select attendance_private.round_at(e,$1) from public.events e where code=$2)",
      [time, code],
    );
  expect(await check(cfg.round_one)).toBe(1);
  expect(
    await check(
      new Date(Date.parse(String(cfg.round_one)) + 15 * 60000).toISOString(),
    ),
  ).toBeNull();
  expect(await check(cfg.round_two)).toBe(2);
  await configure(code, { ...cfg, round_one: at(-3000), round_two: at(-1200) });
  expect(await submit(code, u, token)).toMatchObject({ error: "round_closed" });
});

it("D02: a failed audit aborts Self and the requirements freeze; a handled insert error commits only its audit", async () => {
  const code = "audit-atomic",
    u = person("ATOMIC1");
  await event(code);
  const token = (await display(code)).token;
  const initial = await auditCount();
  // Disposable PGlite only. Both controlled failures are removed in finally.
  await pg.exec(`create function public.fixture_failure() returns trigger language plpgsql as $$
    begin raise exception 'fixture failure'; end $$;
    create trigger fixture_attempt before insert on attendance_private.attempts
      for each row execute function public.fixture_failure()`);
  try {
    await expect(submit(code, u, token)).rejects.toThrow("internal_error");
  } finally {
    await pg.exec(
      "drop trigger fixture_attempt on attendance_private.attempts",
    );
  }
  expect(await auditCount()).toBe(initial);
  expect(await requirements(code)).toBeNull();
  expect(await own(code, u)).toBeNull();
  await pg.exec(`create trigger fixture_record after insert on attendance_private.records
    for each row execute function public.fixture_failure()`);
  try {
    expect(await submit(code, u, token)).toMatchObject({
      ok: false,
      error: "internal_error",
    });
  } finally {
    await pg.exec(
      "drop trigger fixture_record on attendance_private.records; drop function public.fixture_failure()",
    );
  }
  expect(await auditCount()).toBe(initial + 1);
  expect(await lastAudit()).toMatchObject({
    outcome: "error",
    record_id: null,
    error_code: "internal_error",
  });
  expect(await requirements(code)).toBeNull();
  expect(await own(code, u)).toBeNull();
  expect((await submit(code, u, token)).ok).toBe(true);
});

it("D05/D06/D07/D09: locked student ID, same-transaction correction, stable ownership and paged edit history", async () => {
  const code = "audited-edits",
    first = person("000.MSSV"),
    second = person("001.MSSV");
  await event(code);
  const token = (await display(code)).token;
  const start = (await submit(code, first, token)).record!;
  expect((await submit(code, second, token)).ok).toBe(true);
  expect(
    await edit(code, first, "Forbidden partial update", "DIFFERENT"),
  ).toEqual({ ok: false, error: "student_locked" });
  expect(await own(code, first)).toEqual(start);
  expect(await edit(code, first, "\t\u00a0\n")).toMatchObject({
    error: "invalid_name",
  });
  const updated = await asRole("anon", "", () =>
    edit(code, first, "\tRenamed\u00a0", "\t000.mssv\n"),
  );
  expect(updated).toMatchObject({
    ok: true,
    record: { full_name: "Renamed", student_id: "000.MSSV", revision: 2 },
  });
  const current = updated.record!;
  expect(await correct(code, start, "0003", "Old form")).toMatchObject({
    error: "stale_record",
  });
  expect(await correct(code, current, "0003", " \t ")).toMatchObject({
    error: "correction_reason_required",
  });
  expect(await correct(code, current, "bad id", "Check")).toMatchObject({
    error: "invalid_student_id",
  });
  expect(await correct(code, current, "001.MSSV", "Conflict")).toMatchObject({
    error: "conflict_mssv",
  });
  expect(await correct(code, current, "000.MSSV", "")).toMatchObject({
    error: "no_change",
  });
  expect(await own(code, first)).toEqual(current);
  const accepted = await asRole("authenticated", editor, () =>
    correct(code, current, "\u00a00003.mssv\n", "\tID correction "),
  );
  expect(accepted).toMatchObject({
    ok: true,
    record: {
      id: start.id,
      invitation_id: start.invitation_id,
      student_id: "0003.MSSV",
      revision: 3,
      round_one_at: start.round_one_at,
    },
  });
  expect(await correct(code, current, "0004", "Stale")).toMatchObject({
    error: "stale_record",
  });
  expect(await edit(code, first, "Stale owner")).toMatchObject({
    error: "student_locked",
  });
  expect(
    await correct(code, accepted.record!, "0003.MSSV", "", "Admin name"),
  ).toMatchObject({ ok: true });
  const mine = await own(code, first);
  expect(mine).toMatchObject({
    student_id: "0003.MSSV",
    full_name: "Admin name",
    revision: 4,
    round_one_at: start.round_one_at,
  });
  const audit = await history(code, start.id);
  expect(audit.edits).toMatchObject([
    {
      kind: "admin_name",
      actor_id: admin,
      old_name: "Renamed",
      new_name: "Admin name",
    },
    {
      kind: "student_id",
      actor_id: editor,
      old_student_id: "000.MSSV",
      new_student_id: "0003.MSSV",
      reason: "ID correction",
    },
    {
      kind: "student_name",
      actor_id: null,
      old_name: first.name,
      new_name: "Renamed",
    },
  ]);
  expect(audit.attempts).toMatchObject([
    { student_id: "000.MSSV", actor_id: admin },
  ]);
  const published = (await results(code)).find((row) => row.id === start.id)!;
  expect(published).toMatchObject({ ...mine, history: [] });
  for (const field of [
    "key_hash",
    "browser_id",
    "client_ip",
    "attempts",
    "fixation",
    "user_agent",
  ])
    expect(published).not.toHaveProperty(field);
  expect((await history(code, start.id, 0, 1)).has_more).toBe(true);
  expect((await history(code, start.id, 1, 1)).edits).toEqual([audit.edits[1]]);
});

it("D04: ACLs, role checks, overload rejection and bounded expiry preserve permanent rows", async () => {
  const code = "retention",
    u = person("RET101");
  await event(code);
  const token = (await display(code)).token;
  const r = (await submit(code, u, token)).record!;
  await edit(code, u, "Preserve edit");
  for (const role of ["anon", "authenticated"] as const) {
    await asRole(role, role === "anon" ? "" : randomUUID(), async () => {
      await expect(
        value("public.attendance_results($1)", [code]),
      ).rejects.toThrow(/permission/i);
      await expect(history(code, r.id)).rejects.toThrow(/permission/i);
      await expect(
        pg.query("select id from attendance_private.attempts"),
      ).rejects.toThrow(/permission/i);
      await expect(value("attendance_private.prune()")).rejects.toThrow(
        /permission/i,
      );
    });
  }
  await pg.exec(
    "create function public.attendance_edit(uuid) returns boolean language sql as 'select false'",
  );
  try {
    await guardedFailure(sqlV2("05-postflight.sql"), /overload/);
  } finally {
    await pg.exec("drop function public.attendance_edit(uuid)");
  }
  await pg.exec("grant select on attendance_private.attempts to authenticated");
  try {
    await guardedFailure(sqlV2("05-postflight.sql"), /private access/);
  } finally {
    await pg.exec(
      "revoke select on attendance_private.attempts from authenticated",
    );
  }
  const initial = await auditCount();
  await pg.exec(`insert into attendance_private.attempts(method,outcome,error_code,server_time)
    select 'self_checkin','rejected','invalid_token',clock_timestamp()-age
    from (values(interval '91 days'),(interval '95 days'),(interval '89 days')) f(age)`);
  await pg.query(
    `insert into attendance_private.tokens(event_id,round,slot,config_hash,expires_at)
    select $1,1,clock_timestamp()-age-interval '60 seconds','fixture',clock_timestamp()-age
    from (values(interval '25 hours'),(interval '23 hours')) f(age)`,
    [r.event_id],
  );
  expect(await value("attendance_private.prune(1)")).toMatchObject({
    attempts: 1,
    self_tokens: 1,
  });
  expect(await value("attendance_private.prune(1)")).toMatchObject({
    attempts: 1,
    self_tokens: 0,
  });
  expect(await value("attendance_private.prune(1)")).toMatchObject({
    attempts: 0,
    self_tokens: 0,
  });
  expect(await auditCount()).toBe(initial + 1);
  expect(await own(code, u)).toMatchObject({
    id: r.id,
    full_name: "Preserve edit",
  });
  expect((await history(code, r.id)).edits).toHaveLength(1);
  expect(await requirements(code)).toEqual(self);
  await pg.exec(sqlV2("05-postflight.sql"));
});
