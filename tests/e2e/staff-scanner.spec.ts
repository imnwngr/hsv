import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { designBackend } from "./redesign-fixtures";
import {
  fixtureCamera,
  renderFixtureQr,
  fixtureDeviceCalls,
} from "./attendance-camera";
import { captureVisualEvidence } from "./visualEvidence";

// Every browser gets a camera fed with encoded QR pixels and a mock backend.
// No production auth, student details, images or permissions are used.
const events = ["gate-a", "gate-b", "gate-c"] as const;
type Code = (typeof events)[number];
type Role = "staff" | "admin" | "editor";
const path = (code: Code) => "/hsv/admin/attendance/" + code + "/scan";
const qrFor = (code: Code) => "HSVS:" + code.slice(-1).repeat(64);
const title = (code: Code) =>
  "Hoạt động kiểm thử " + code.slice(-1).toUpperCase();
const name = "Sinh viên mô phỏng";
const student = "00123002";
const button = (page: Page, label: string) =>
  page.getByRole("button", { name: label, exact: true });

async function scanner(page: Page, code: Code, role: Role, loggedIn = true) {
  await designBackend(page, { admin: loggedIn });
  await fixtureCamera(page, qrFor(code));
  const control = {
    role,
    closed: false,
    loseReceipt: false,
    previews: 0,
    writes: 0,
    sent: [] as Record<string, unknown>[],
  };
  const gate = (eventCode: Code) => ({
    ok: true,
    code: eventCode,
    title: title(eventCode),
    server_time: "2027-01-14T17:00:00Z",
    staff_state: control.closed ? "closed" : "open",
    staff_verification: {
      starts_at: "2027-01-14T16:00:00Z",
      ends_at: control.closed ? "2027-01-14T17:00:00Z" : "2027-01-14T18:00:00Z",
    },
    verified_count: 8 + control.writes,
  });
  await page.route("**/rest/v1/rpc/effective_role", (route) =>
    route.fulfill({ json: control.role }),
  );
  await page.route("**/rest/v1/rpc/attendance_staff_events", (route) =>
    route.fulfill({
      json: events.map((eventCode) => ({
        id: eventCode,
        code: eventCode,
        title: title(eventCode),
        starts_at: "2027-01-14T16:30:00Z",
        ends_at: "2027-01-14T19:00:00Z",
        methods: { self_checkin: false, staff_verified: true },
        staff_state: "open",
      })),
    }),
  );
  await page.route("**/rest/v1/rpc/attendance_scanner_status", (route) =>
    route.fulfill({
      json:
        control.role === "editor"
          ? { ok: false, error: "permission_denied" }
          : gate(route.request().postDataJSON().p_code),
    }),
  );
  await page.route("**/rest/v1/rpc/attendance_staff_preview", (route) => {
    control.previews++;
    const body = route.request().postDataJSON();
    if (body.p_token !== qrFor(body.p_code))
      return route.fulfill({ json: { ok: false, error: "wrong_event" } });
    return route.fulfill({
      json: {
        ok: true,
        pending_id: "20000000-0000-4000-8000-000000000001",
        revision: 4,
        preview_id: "30000000-0000-4000-8000-000000000001",
        full_name: name,
        student_id: student,
        server_time: gate(code).server_time,
        expires_at: "2027-01-14T17:00:50Z",
      },
    });
  });
  await page.route("**/rest/v1/rpc/attendance_staff_confirm", (route) => {
    const body = route.request().postDataJSON();
    control.sent.push(body);
    if (control.role === "editor")
      return route.fulfill({ json: { ok: false, error: "permission_denied" } });
    const replayed = control.sent.length > 1;
    if (!replayed) control.writes++;
    if (!replayed && control.loseReceipt) return route.abort("failed");
    return route.fulfill({
      json: {
        ok: true,
        verified_at: gate(code).server_time,
        verified_count: gate(code).verified_count,
        replayed,
      },
    });
  });
  return control;
}

async function aim(page: Page) {
  await button(page, "Bắt đầu quét").click();
  await expect(page.getByLabel("Camera quét QR sinh viên")).toBeVisible();
  await expect(page.getByText(/Đưa QR cá nhân/)).toBeVisible();
}
async function preview(page: Page) {
  await aim(page);
  await renderFixtureQr(page);
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect(page.getByText(student, { exact: true })).toBeVisible();
  await expect(page.getByLabel("Camera quét QR sinh viên")).toHaveCount(0);
  await renderFixtureQr(page, false);
  await stopped(page);
}
async function stopped(page: Page) {
  const calls = await fixtureDeviceCalls(page);
  expect(calls.cameraStarts).toBeGreaterThan(0);
  expect(calls.cameraStops).toBe(calls.cameraStarts);
  expect(calls.geoCalls).toBe(0);
}
async function cleared(page: Page) {
  await expect(page.getByText(name, { exact: true })).toHaveCount(0);
  await expect(page.getByText(student, { exact: true })).toHaveCount(0);
  const persisted = await page.evaluate(() =>
    JSON.stringify([localStorage, sessionStorage, location.href]),
  );
  for (const value of [name, student, "HSVS:"])
    expect(persisted).not.toContain(value);
}
async function evidence(page: Page, state: string) {
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await captureVisualEvidence(page, {
    path:
      ".local/attendance-v2/scanner/" +
      state +
      "-" +
      page.viewportSize()!.width +
      ".png",
    animations: "disabled",
    fullPage: true,
  });
}

test("R02/Q03: the same Staff scans separate A, B and new C events; cancel never writes", async ({
  context,
}) => {
  for (const code of events) {
    const page = await context.newPage();
    const state = await scanner(page, code, "staff");
    await page.goto(path(code));
    await expect(
      page.getByRole("heading", { name: title(code) }),
    ).toBeVisible();
    expect((await fixtureDeviceCalls(page)).cameraStarts).toBe(0);
    if (code === "gate-a") {
      await preview(page);
      await button(page, "Hủy").click();
      await cleared(page);
      expect(state.sent).toHaveLength(0);
    }
    await preview(page);
    expect(state.previews).toBe(code === "gate-a" ? 2 : 1);
    expect(state.writes).toBe(0);
    await button(page, "Xác nhận").click();
    await expect(button(page, "Quét người tiếp theo")).toBeEnabled();
    await expect(page.locator(".staff-scan-count strong")).toHaveText("9");
    await cleared(page);
    expect(state.writes).toBe(1);
    expect(state.sent).toEqual([
      expect.objectContaining({
        p_code: code,
        p_token: qrFor(code),
        p_pending_id: "20000000-0000-4000-8000-000000000001",
        p_revision: 4,
        p_preview_id: "30000000-0000-4000-8000-000000000001",
        p_operation_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
      }),
    ]);
    await page.close();
  }
});

test("R06/Q08: Admin reconciles a lost receipt on demand after gate close", async ({
  page,
}) => {
  const state = await scanner(page, "gate-a", "admin");
  state.loseReceipt = true;
  await page.goto(path("gate-a"));
  await preview(page);
  await button(page, "Xác nhận").click();
  await expect(page.getByText(/Chưa rõ lượt vừa gửi/)).toBeVisible();
  await cleared(page);
  state.closed = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect(page.getByText("Cổng đã đóng")).toBeVisible();
  expect(state.sent).toHaveLength(1);
  await button(page, "Kiểm tra lại kết quả").click();
  await expect(page.getByText(/không ghi thêm lượt/)).toBeVisible();
  await expect(button(page, "Quét người tiếp theo")).toBeDisabled();
  expect(state.sent).toHaveLength(2);
  expect(state.sent[1]).toEqual(state.sent[0]);
  expect(state.writes).toBe(1);
});

test("R08/Q07: revoked Staff cannot finish a preview and returns to a blocked route", async ({
  page,
}) => {
  const state = await scanner(page, "gate-a", "staff");
  await page.goto(path("gate-a"));
  await preview(page);
  state.role = "editor";
  await button(page, "Xác nhận").click();
  await expect(
    page.getByRole("heading", { name: /không có quyền/ }),
  ).toBeVisible();
  await cleared(page);
  await stopped(page);
  expect(state.writes).toBe(0);
  await expect(button(page, "Bắt đầu quét")).toHaveCount(0);
});

async function loginAs(page: Page, id: string) {
  const expires = 4070908800;
  const payload = Buffer.from(
    JSON.stringify({ sub: id, exp: expires }),
  ).toString("base64url");
  const email = id + "@test.invalid";
  await page.route("**/auth/v1/token*", (route) =>
    route.fulfill({
      json: {
        access_token: "eyJhbGciOiJIUzI1NiJ9." + payload + ".test",
        refresh_token: "fixture",
        token_type: "bearer",
        expires_at: expires,
        expires_in: 3600,
        user: { id, email, aud: "authenticated", role: "authenticated" },
      },
    }),
  );
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill("fixture-only");
  await button(page, "Đăng nhập").click();
}

test("R11/Q02/Q10: deep link, reload, event switch, logout, editor login clear scanner state", async ({
  page,
}) => {
  const state = await scanner(page, "gate-a", "staff", false);
  await page.goto(path("gate-a"));
  await expect(page).toHaveURL(/\/admin\/login$/);
  await loginAs(page, "fixture-staff");
  await expect(page).toHaveURL(path("gate-a"));
  await preview(page);
  await page.reload();
  await expect(button(page, "Bắt đầu quét")).toBeEnabled();
  await cleared(page);
  await aim(page);
  await page
    .locator(".staff-scan")
    .getByRole("link", { name: "Sự kiện" })
    .click();
  await expect(page.getByText(title("gate-b"))).toBeVisible();
  await stopped(page);
  await page.getByLabel("Thao tác cho " + title("gate-b")).click();
  await page.getByRole("link", { name: "Quét QR sinh viên" }).click();
  await expect(page).toHaveURL(path("gate-b"));
  await aim(page);
  await renderFixtureQr(page);
  await expect(page.getByText(/Mã QR không thuộc sự kiện/)).toBeVisible();
  await cleared(page);
  await renderFixtureQr(page, false);
  await button(page, "Quét lại").click();
  await expect(page.getByText(/Đưa QR cá nhân/)).toBeVisible();
  const menu = button(page, "Điều hướng");
  if (await menu.isVisible()) await menu.click();
  await button(page, "Đăng xuất").click();
  await expect(page).toHaveURL(/\/admin\/login$/);
  await stopped(page);
  state.role = "editor";
  await loginAs(page, "fixture-editor");
  await expect(page).toHaveURL(path("gate-b"));
  await expect(
    page.getByRole("heading", { name: /không có quyền/ }),
  ).toBeVisible();
  await cleared(page);
  await stopped(page);
  expect(state.sent).toHaveLength(0);
});

test("Q03/Q10: keyboard, touch, responsive camera and preview", async ({
  page,
}, info) => {
  const mobile = info.project.name === "mobile";
  const state = await scanner(page, "gate-b", "staff");
  await page.goto(path("gate-b"));
  await expect(button(page, "Bắt đầu quét")).toBeEnabled();
  for (const width of mobile ? [320, 390] : [768, 1440]) {
    await page.setViewportSize({ width, height: mobile ? 760 : 900 });
    await evidence(page, "ready");
    const start = button(page, "Bắt đầu quét");
    if (mobile) await start.tap();
    else await start.press("Enter");
    await expect(page.getByText(/Đưa QR cá nhân/)).toBeVisible();
    await expect(button(page, "Hủy")).toBeInViewport({ ratio: 0.98 });
    await evidence(page, "camera");
    await renderFixtureQr(page);
    await expect(page.getByText(name)).toBeVisible();
    await expect(
      page.getByRole("heading", { name: "Đối chiếu với thẻ sinh viên" }),
    ).toBeFocused();
    await expect(button(page, "Xác nhận")).toBeInViewport({ ratio: 0.98 });
    await evidence(page, "preview");
    await renderFixtureQr(page, false);
    if (mobile) await button(page, "Hủy").tap();
    else await page.keyboard.press("Escape");
    await cleared(page);
    await stopped(page);
    await expect(start).toBeEnabled();
  }
  const result = await new AxeBuilder({ page })
    .include(".staff-scan")
    .analyze();
  expect(
    result.violations.filter(
      (v) => v.impact === "critical" || v.impact === "serious",
    ),
  ).toEqual([]);
  expect(state.sent).toHaveLength(0);
});
