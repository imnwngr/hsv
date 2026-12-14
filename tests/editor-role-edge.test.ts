// @vitest-environment node
import { readFileSync } from "node:fs";
import ts from "typescript";
import { beforeEach, expect, it, vi } from "vitest";
let handler: (r: Request) => Promise<Response>;
let staffEnabled = true,
  attendanceEnabled = true;
let isAdmin = true,
  authenticated = true;
const env: Record<string, string> = {};
const rpc = vi.fn(),
  invite = vi.fn(),
  getUser = vi.fn();
const target = "20000000-0000-4000-8000-000000000077",
  lease = "30000000-0000-4000-8000-000000000001";
const request = (body: object, origin?: string) =>
  new Request("https://example.invalid", {
    method: "POST",
    headers: {
      Authorization: "Bearer fixture",
      "Content-Type": "application/json",
      ...(origin ? { Origin: origin } : {}),
    },
    body: JSON.stringify(body),
  });
const add = {
  action: "add",
  role: "editor",
  email: "new@fixture.invalid",
  request_id: lease,
};
beforeEach(() => {
  staffEnabled = attendanceEnabled = isAdmin = authenticated = true;
  Object.keys(env).forEach((k) => delete env[k]);
  Object.assign(env, {
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "public",
    SUPABASE_SERVICE_ROLE_KEY: "service",
    BOOKCLUB_ROLE_MODE: "live",
    HSV_INVITATIONS_ENABLED: "verified",
  });
  rpc.mockReset().mockImplementation(async (name) => ({
    data:
      name === "begin_account_add"
        ? { state: "invite", lease, target: null }
        : { state: "granted", account_status: "invited" },
    error: null,
  }));
  invite
    .mockReset()
    .mockResolvedValue({ data: { user: { id: target } }, error: null });
  getUser.mockReset().mockResolvedValue({
    data: { user: { id: target, email: add.email } },
    error: null,
  });
  const caller = {
    auth: {
      getUser: async () => ({
        data: { user: authenticated ? { id: "admin" } : null },
        error: null,
      }),
    },
    rpc: async (name: string) => ({
      data:
        name === "is_admin"
          ? isAdmin
          : name === "attendance_capabilities"
            ? { version: 2, staff_verified: attendanceEnabled }
            : { version: staffEnabled ? 2 : 1, staff: staffEnabled },
      error: null,
    }),
  };
  const service = {
    auth: { admin: { inviteUserByEmail: invite, getUserById: getUser } },
    rpc,
  };
  const source = readFileSync(
    "supabase/functions/manage-editors/index.ts",
    "utf8",
  ).replace(/^import .*?;\r?\n/m, "");
  const js = ts.transpileModule(source, {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.None,
    },
  }).outputText;
  new Function("createClient", "Deno", js)(
    (_url: string, key: string) => (key === "service" ? service : caller),
    {
      env: { get: (key: string) => env[key] },
      serve: (h: typeof handler) => {
        handler = h;
      },
    },
  );
});
it("rejects anonymous, non-Admin, invalid payload, unknown role and bad email before service effects", async () => {
  authenticated = false;
  expect((await handler(request(add))).status).toBe(401);
  authenticated = true;
  isAdmin = false;
  expect((await handler(request(add))).status).toBe(403);
  isAdmin = true;
  for (const body of [
    { ...add, role: "owner" },
    { ...add, email: "bad" },
    { ...add, extra: true },
    { ...add, request_id: "bad" },
  ])
    expect((await handler(request(body))).status).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  expect(invite).not.toHaveBeenCalled();
});
it("reports invitation availability only to Admin without account or email side effects", async () => {
  const body = { action: "capabilities", role: "editor" };
  expect(await (await handler(request(body))).json()).toEqual({
    ok: true,
    account_roles: true,
    staff: true,
    invitations_enabled: true,
  });
  delete env.HSV_INVITATIONS_ENABLED;
  expect(await (await handler(request(body))).json()).toEqual({
    ok: true,
    account_roles: true,
    staff: true,
    invitations_enabled: false,
  });
  env.HSV_INVITATIONS_ENABLED = "verified";
  env.BOOKCLUB_ROLE_MODE = "fixture";
  expect(await (await handler(request(body))).json()).toEqual({
    ok: true,
    account_roles: true,
    staff: true,
    invitations_enabled: false,
  });
  expect((await handler(request({ ...body, email: add.email }))).status).toBe(
    400,
  );
  isAdmin = false;
  expect((await handler(request(body))).status).toBe(403);
  authenticated = false;
  expect((await handler(request(body))).status).toBe(401);
  expect(rpc).not.toHaveBeenCalled();
  expect(invite).not.toHaveBeenCalled();
});
it("claims in SQL before sending, uses /hsv/ callback, and reports pending invitation only after grant", async () => {
  const r = await handler(request(add));
  expect(r.status).toBe(200);
  expect(rpc.mock.calls[0][0]).toBe("begin_account_add");
  expect(invite).toHaveBeenCalledWith(add.email, {
    redirectTo: "https://imnwngr.github.io/hsv/auth/accept",
  });
  expect(rpc).toHaveBeenLastCalledWith("finish_account_add", {
    p_actor: "admin",
    p_email: add.email,
    p_lease: lease,
    p_target: target,
  });
  expect(await r.json()).toMatchObject({
    ok: true,
    state: "granted",
    account_status: "invited",
  });
});
it("existing and already-Editor accounts never send an invitation", async () => {
  for (const state of ["grant", "already_editor"]) {
    rpc.mockImplementation(async (name) => ({
      data:
        name === "begin_account_add"
          ? { state, lease, target, account_status: "confirmed" }
          : { state: "granted", account_status: "confirmed" },
      error: null,
    }));
    expect((await handler(request(add))).status).toBe(200);
  }
  expect(invite).not.toHaveBeenCalled();
});
it("keeps legacy existing-account grants compatible and stable without enabling email or a new add request", async () => {
  rpc.mockImplementation(async (name) => ({
    data:
      name === "begin_account_add"
        ? { state: "grant", lease, target }
        : { state: "granted", account_status: "confirmed" },
    error: null,
  }));
  const legacy = { action: "grant", role: "editor", email: add.email };
  expect((await handler(request(legacy))).status).toBe(200);
  expect(
    (await handler(request({ ...legacy, email: " NEW@FIXTURE.INVALID " })))
      .status,
  ).toBe(200);
  const claims = rpc.mock.calls.filter(
    ([name]) => name === "begin_account_add",
  );
  expect(claims[0][1].p_request_id).toMatch(/^[a-f0-9-]{36}$/);
  expect(claims[1][1].p_request_id).toBe(claims[0][1].p_request_id);
  expect(claims[0][1].p_allow_invite).toBe(false);
  expect(invite).not.toHaveBeenCalled();
  expect((await handler(request({ ...legacy, action: "add" }))).status).toBe(
    400,
  );
  rpc.mockResolvedValue({ data: { state: "role_changed" }, error: null });
  expect((await handler(request(legacy))).status).toBe(409);
  expect(invite).not.toHaveBeenCalled();
});
it("double-click, unknown delivery and retries cannot send when ledger refuses a claim", async () => {
  for (const state of [
    "processing",
    "delivery_unknown",
    "invitation_not_ready",
    "admin_protected",
    "account_ineligible",
  ]) {
    rpc.mockResolvedValue({ data: { state }, error: null });
    expect((await handler(request(add))).status).toBe(
      state === "processing" ? 202 : 409,
    );
  }
  expect(invite).not.toHaveBeenCalled();
});
it("lost Auth response is recorded as unknown, partial grant failure never reports success", async () => {
  invite.mockRejectedValue(new Error("timeout"));
  rpc.mockImplementation(async (name) => ({
    data:
      name === "begin_account_add"
        ? { state: "invite", lease }
        : { state: "delivery_unknown" },
    error: null,
  }));
  const unknown = await handler(request(add));
  expect(unknown.status).toBe(409);
  expect(await unknown.json()).toMatchObject({
    ok: false,
    state: "delivery_unknown",
  });
  expect(rpc).toHaveBeenLastCalledWith(
    "finish_account_add",
    expect.objectContaining({ p_target: null }),
  );
  invite.mockResolvedValue({ data: { user: { id: target } }, error: null });
  rpc.mockImplementation(async (name) => ({
    data:
      name === "begin_account_add"
        ? { state: "invite", lease }
        : { state: "grant_failed" },
    error: null,
  }));
  expect((await handler(request(add))).status).toBe(409);
});
it("network failure after a claim returns unknown outcome instead of retrying email", async () => {
  rpc.mockImplementation(async (name) => {
    if (name === "finish_account_add") throw Error("lost");
    return { data: { state: "invite", lease }, error: null };
  });
  expect(await (await handler(request(add))).json()).toMatchObject({
    code: "outcome_unknown",
  });
  expect(invite).toHaveBeenCalledTimes(1);
});
it("fails closed for missing mode, fixture, unverified email and sandbox pointed at production", async () => {
  delete env.BOOKCLUB_ROLE_MODE;
  expect((await handler(request(add))).status).toBe(503);
  env.BOOKCLUB_ROLE_MODE = "fixture";
  expect((await handler(request(add))).status).toBe(503);
  env.BOOKCLUB_ROLE_FIXTURE_USER_ID = target;
  rpc.mockResolvedValue({
    data: { state: "grant", lease, target },
    error: null,
  });
  await handler(request(add));
  expect(rpc).toHaveBeenCalledWith(
    "begin_account_add",
    expect.objectContaining({ p_allow_invite: false }),
  );
  expect(invite).not.toHaveBeenCalled();
  env.BOOKCLUB_ROLE_MODE = "sandbox";
  expect((await handler(request(add))).status).toBe(503);
  env.BOOKCLUB_ROLE_MODE = "live";
  delete env.HSV_INVITATIONS_ENABLED;
  await handler(request(add));
  expect(rpc).toHaveBeenLastCalledWith("finish_account_add", expect.anything());
  expect(rpc).toHaveBeenCalledWith(
    "begin_account_add",
    expect.objectContaining({ p_allow_invite: false }),
  );
});
it("protects fixture targets, legacy invite and origin; CORS never includes base path", async () => {
  env.BOOKCLUB_ROLE_MODE = "fixture";
  env.BOOKCLUB_ROLE_FIXTURE_USER_ID = target;
  expect(
    (await handler(request({ ...add, email: "different@fixture.invalid" })))
      .status,
  ).toBe(403);
  expect((await handler(request({ ...add, action: "invite" }))).status).toBe(
    409,
  );
  expect(
    (await handler(request(add, "https://untrusted.invalid"))).status,
  ).toBe(403);
  const preflight = await handler(
    new Request("https://example.invalid", { method: "OPTIONS" }),
  );
  expect(preflight.headers.get("Access-Control-Allow-Origin")).toBe(
    "https://imnwngr.github.io",
  );
  expect(invite).not.toHaveBeenCalled();
});
it("revoke checks UUID and server permission, leaving Admin targets to the SQL guard", async () => {
  rpc.mockResolvedValue({ error: { code: "42501" } });
  expect(
    (
      await handler(
        request({ action: "revoke", role: "editor", user_id: target }),
      )
    ).status,
  ).toBe(403);
  expect(rpc).toHaveBeenCalledWith("set_editor_role", {
    p_actor: "admin",
    p_target: target,
    p_grant: false,
  });
});
it("Admin selection is persisted before invitation and final grant; existing Admin retry sends no email", async () => {
  const response = await handler(request({ ...add, role: "admin" }));
  expect(response.status).toBe(200);
  expect(rpc).toHaveBeenCalledWith(
    "begin_account_add",
    expect.objectContaining({ p_role: "admin", p_actor: "admin" }),
  );
  expect(invite).toHaveBeenCalledTimes(1);
  invite.mockClear();
  rpc.mockResolvedValue({
    data: { state: "already_admin", role: "admin" },
    error: null,
  });
  expect((await handler(request({ ...add, role: "admin" }))).status).toBe(200);
  expect(invite).not.toHaveBeenCalled();
});
it("changing or revoking Admin uses current actor and expected role; last Admin refusal is returned honestly", async () => {
  const body = {
    action: "set_role",
    role: "editor",
    expected_role: "admin",
    user_id: target,
  };
  rpc.mockResolvedValue({ data: { state: "last_admin" }, error: null });
  expect(await (await handler(request(body))).json()).toEqual({
    code: "last_admin",
  });
  expect(rpc).toHaveBeenLastCalledWith("set_account_role", {
    p_actor: "admin",
    p_target: target,
    p_role: "editor",
    p_expected_role: "admin",
  });
  rpc.mockResolvedValue({
    data: { state: "updated", role: "admin" },
    error: null,
  });
  expect(
    (
      await handler(
        request({ ...body, role: "admin", expected_role: "editor" }),
      )
    ).status,
  ).toBe(200);
  rpc.mockResolvedValue({ data: { state: "revoked" }, error: null });
  expect(
    (
      await handler(
        request({ action: "revoke", role: "admin", user_id: target }),
      )
    ).status,
  ).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith("set_account_role", {
    p_actor: "admin",
    p_target: target,
    p_role: null,
    p_expected_role: "admin",
  });
});
it("Editor cannot promote, demote, add Admin or revoke itself; incomplete change requests do nothing", async () => {
  isAdmin = false;
  for (const body of [
    { ...add, role: "admin" },
    {
      action: "set_role",
      role: "admin",
      expected_role: "editor",
      user_id: target,
    },
    { action: "revoke", role: "editor", user_id: target },
  ]) {
    expect((await handler(request(body))).status).toBe(403);
  }
  isAdmin = true;
  expect(
    (
      await handler(
        request({ action: "set_role", role: "admin", user_id: target }),
      )
    ).status,
  ).toBe(400);
  expect(rpc).not.toHaveBeenCalled();
  expect(invite).not.toHaveBeenCalled();
});
it("R01 gates Staff on matching SQL and Edge, never inviting with a different role", async () => {
  const body = { ...add, role: "staff" };
  staffEnabled = false;
  expect((await handler(request(body))).status).toBe(503);
  expect(
    await (
      await handler(request({ action: "capabilities", role: "editor" }))
    ).json(),
  ).toMatchObject({ staff: false });
  expect(rpc).not.toHaveBeenCalled();
  expect(invite).not.toHaveBeenCalled();
  staffEnabled = true;
  attendanceEnabled = false;
  expect((await handler(request(body))).status).toBe(503);
  expect(rpc).not.toHaveBeenCalled();
  attendanceEnabled = true;
  expect((await handler(request({ ...body, role: ["staff"] }))).status).toBe(
    400,
  );
  expect(
    (
      await handler(
        request({ ...body, action: "grant", request_id: undefined }),
      )
    ).status,
  ).toBe(400);
  rpc.mockResolvedValueOnce({
    data: { state: "already_editor", role: "editor" },
    error: null,
  });
  expect((await handler(request(body))).status).toBe(409);
  rpc.mockResolvedValue({
    data: { state: "invite", lease, role: "editor" },
    error: null,
  });
  expect((await handler(request(body))).status).toBe(409);
  expect(invite).not.toHaveBeenCalled();
});

it("R01 preserves Staff on invite, recovery and existing-account retry", async () => {
  const body = { ...add, role: "staff" };
  rpc
    .mockResolvedValueOnce({ data: { state: "invite", lease, role: "staff" } })
    .mockResolvedValueOnce({
      data: { state: "granted", role: "staff", account_status: "invited" },
    })
    .mockResolvedValueOnce({
      data: {
        state: "already_staff",
        role: "staff",
        account_status: "invited",
      },
    });
  expect(await (await handler(request(body))).json()).toMatchObject({
    ok: true,
    state: "granted",
    role: "staff",
  });
  expect(rpc).toHaveBeenCalledWith(
    "begin_account_add",
    expect.objectContaining({
      p_actor: "admin",
      p_role: "staff",
      p_request_id: lease,
    }),
  );
  expect(rpc).toHaveBeenCalledWith(
    "finish_account_add",
    expect.objectContaining({
      p_actor: "admin",
      p_target: target,
      p_lease: lease,
    }),
  );
  expect(await (await handler(request(body))).json()).toMatchObject({
    ok: true,
    state: "already_staff",
    role: "staff",
  });
  expect(invite).toHaveBeenCalledTimes(1);
});

it("R05/R08 Staff role changes always pass the expected role, including revoke", async () => {
  isAdmin = false;
  const body = {
    action: "set_role",
    role: "staff",
    expected_role: "editor",
    user_id: target,
  };
  expect((await handler(request(body))).status).toBe(403);
  expect(rpc).not.toHaveBeenCalled();
  isAdmin = true;
  rpc
    .mockResolvedValueOnce({ data: { state: "updated", role: "staff" } })
    .mockResolvedValueOnce({ data: { state: "revoked" } });
  expect((await handler(request(body))).status).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith("set_account_role", {
    p_actor: "admin",
    p_target: target,
    p_role: "staff",
    p_expected_role: "editor",
  });
  expect(
    (
      await handler(
        request({ action: "revoke", role: "staff", user_id: target }),
      )
    ).status,
  ).toBe(200);
  expect(rpc).toHaveBeenLastCalledWith("set_account_role", {
    p_actor: "admin",
    p_target: target,
    p_role: null,
    p_expected_role: "staff",
  });
  expect(invite).not.toHaveBeenCalled();
});
