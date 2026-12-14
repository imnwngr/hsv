import { test, expect, type Page, type TestInfo } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import {
  attendanceCapabilities,
  designBackend,
  designEvent,
} from "./redesign-fixtures";
import {
  fixtureCamera,
  fixtureDeviceCalls,
  renderFixtureQr,
} from "./attendance-camera";
import { captureVisualEvidence } from "./visualEvidence";
import {
  defaultAttendance,
  locationSource,
  withAttendanceMethods,
  type AttendanceRecord,
} from "../../src/features/attendance/model";
import type { PendingCheckin } from "../../src/features/attendance/api";

// Credentials and symbols are synthetic. Do not preserve request/response
// bodies in Playwright traces, even on a failed run.
test.use({ trace: "off" });
const url = "/hsv/thiep-moi/design-fixture/thanh-vien";
const selfQr = "HSV1:" + "a1".repeat(32);
const gateQr = "HSVS:" + "01".repeat(32);
const event = {
  ...designEvent,
  id: "b0000000-0000-4000-8000-000000000001",
  event_type: "invitation" as const,
  title: "Điểm danh tại cổng • Dữ liệu kiểm thử",
  venue_image_path: null,
  maps_url: "https://www.google.com/maps?q=10,105",
};
const time = (hhmm: string) =>
  new Date("2099-10-20T" + hhmm + ":00+07:00").toISOString();
const later = (from: string, seconds: number) =>
  new Date(Date.parse(from) + seconds * 1000).toISOString();
const dialog = (page: Page) => page.locator(".attendance-dialog");
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });
const qr = (page: Page) =>
  page.getByRole("img", { name: "QR cá nhân để xác nhận tại cổng" });
const sync = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
const idleDevices = { cameraStarts: 0, cameraStops: 0, geoCalls: 0 };

function gateFixture(self = false, overlap = false) {
  const methods = { self_checkin: self, staff_verified: true };
  const gate = {
    starts_at: time("07:30"),
    ends_at: time(overlap ? "09:00" : "08:00"),
  };
  const config = withAttendanceMethods(
    {
      ...defaultAttendance(),
      staff_verification: gate,
      ...(self && {
        round_one: time("08:55"),
        round_two: time("09:50"),
        duration_minutes: 10,
        radius_m: 100,
        latitude: 10,
        longitude: 105,
        pin_confirmed: true,
        pin_source: locationSource(event),
      }),
    },
    methods,
  );
  let now = time(overlap ? "08:55" : "07:41");
  let round: 1 | 2 | null = overlap ? 1 : null;
  let key: string | undefined, secret: string | undefined;
  let ownerKey: string | undefined, ownerSecret: string | undefined;
  let owner: AttendanceRecord | null = null;
  let pending: PendingCheckin | null = null;
  const counts = { created: 0, rotations: 0, status: 0, submits: 0 };
  const attach = async (page: Page) => {
    await designBackend(page, {
      event: { ...event, attendance_config: config },
    });
    await fixtureCamera(page, selfQr);
    await page.route("**/rest/v1/rpc/attendance_*", async (route) => {
      const input = route.request().postDataJSON();
      const method = new URL(route.request().url()).pathname.split("/").at(-1);
      const owned =
        !!key && input.p_browser_id === key && input.p_secret === secret;
      const officialOwner =
        !!ownerKey &&
        input.p_browser_id === ownerKey &&
        input.p_secret === ownerSecret;
      const respond = (json: unknown) => route.fulfill({ json });
      const ok = { ok: true, server_time: now };
      if (method === "attendance_capabilities")
        return respond(attendanceCapabilities);
      if (method === "attendance_status")
        return respond({
          version: 2,
          eligible: true,
          methods,
          server_time: now,
          staff_verification: gate,
          staff_state:
            Date.parse(now) < Date.parse(gate.ends_at) ? "open" : "closed",
          round,
          closes_at: round ? later(now, 600) : null,
          ...(self && {
            round_one: config.round_one,
            round_two: config.round_two,
            duration_minutes: 10,
            radius_m: 100,
            latitude: 10,
            longitude: 105,
          }),
        });
      if (method === "attendance_own")
        return respond(officialOwner ? owner : null);
      if (method === "attendance_staff_status") {
        counts.status++;
        if (officialOwner && owner)
          return respond({ ...ok, state: "verified", record: owner });
        if (owned && pending)
          return respond({ ...ok, state: "pending", pending });
        return respond({ ...ok, state: "none" });
      }
      if (
        method === "attendance_request_staff_qr" ||
        method === "attendance_refresh_staff_qr"
      ) {
        const renew = method === "attendance_refresh_staff_qr";
        if ((pending && !owned) || !input.p_browser_id || !input.p_secret)
          return respond({ ok: false, error: "invalid_credential" });
        if (
          renew &&
          (!pending ||
            pending.id !== input.p_pending_id ||
            pending.revision !== input.p_revision)
        )
          return respond({ ok: false, error: "stale_preview" });
        if (officialOwner && owner)
          return respond({ ...ok, state: "verified", record: owner });
        key = input.p_browser_id;
        secret = input.p_secret;
        if (!pending) counts.created++;
        else counts.rotations++;
        pending = {
          id: `pending-test-${counts.created}`,
          revision: (pending?.revision ?? 0) + 1,
          full_name: renew ? pending!.full_name : input.p_name,
          student_id: renew ? pending!.student_id : input.p_student_id,
          expires_at: pending?.expires_at ?? later(now, 900),
          token_expires_at: later(now, 30),
        };
        const token =
          gateQr.slice(0, -2) + pending.revision.toString(16).padStart(2, "0");
        return respond({ ...ok, state: "pending", pending, token });
      }
      if (method === "attendance_submit") {
        counts.submits++;
        if (!officialOwner || !owner?.staff_verified || !round)
          return respond({ ok: false, error: "staff_verification_required" });
        if (input.p_student_id !== owner.student_id)
          return respond({ ok: false, error: "student_locked" });
        if (input.p_token !== selfQr || !input.p_position?.accuracy)
          return respond({ ok: false, error: "invalid_token" });
        const completed = [
          ...new Set([...(owner.completed_rounds ?? []), round]),
        ];
        owner = {
          ...owner,
          [round === 1 ? "round_one_at" : "round_two_at"]: now,
          completed_rounds: completed,
          count: completed.length,
          attendance_completed: completed.length === 2,
          revision: (owner.revision ?? 0) + 1,
        };
        return respond({ ...ok, record: owner, round });
      }
      return respond({ ok: false, error: "internal_error" });
    });
  };
  const verify = () => {
    if (!pending)
      throw new Error("Expected an active synthetic pending request");
    owner = {
      id: "fixture-record",
      event_id: event.id,
      invitation_id: "inv-design-group",
      full_name: pending.full_name,
      student_id: pending.student_id,
      updated_at: now,
      revision: 1,
      required_methods: methods,
      required_rounds: self ? [1, 2] : [],
      completed_rounds: [],
      staff_verified: true,
      staff_verified_at: now,
      attendance_completed: !self,
      count: 0,
      round_one_at: null,
      round_two_at: null,
    };
    ownerKey = key;
    ownerSecret = secret;
    pending = null;
  };
  const openRound = (value: 1 | 2) => {
    round = value;
    now = value === 1 ? config.round_one : config.round_two;
  };
  return { attach, verify, openRound, counts, record: () => owner };
}

async function createQr(page: Page) {
  await page.getByLabel("Họ tên", { exact: true }).fill("Sinh viên kiểm thử");
  await page.getByLabel("MSSV", { exact: true }).fill("00123");
  await button(page, "Tạo QR cá nhân").click();
  await expect(qr(page)).toBeVisible();
  await expect(dialog(page)).toContainText("Chờ Ban Tổ chức xác nhận");
  await expect(dialog(page)).not.toContainText("Hoàn thành điểm danh");
}
async function evidence(page: Page, info: TestInfo, step: string) {
  const { width } = page.viewportSize()!;
  await expect
    .poll(() =>
      dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    )
    .toBe(true);
  await captureVisualEvidence(page, {
    path: `.local/attendance-v2/student/${step}-${info.project.name}-${width}.png`,
    animations: "disabled",
    fullPage: false,
  });
}

test("C03/Q11 Staff-only: no device permission, official completion, locked MSSV and lost key", async ({
  page,
}, info) => {
  const f = gateFixture();
  await f.attach(page);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await expect(dialog(page)).toContainText("Cổng đang mở");
  await expect(button(page, "Bắt đầu điểm danh")).toHaveCount(0);
  const widths =
    info.project.name === "desktop" ? [320, 390, 768, 1440] : [390];
  for (const width of widths) {
    await page.setViewportSize({ width, height: width === 320 ? 640 : 900 });
    await evidence(page, info, "gate-form");
  }
  await page.setViewportSize({ width: 320, height: 420 });
  await page.getByLabel("MSSV", { exact: true }).focus();
  // During dialog-enter, subtracting two translated CDP coordinates can add
  // a fraction of a pixel. DOMRect.height measures the CSS box directly.
  const height = await dialog(page).evaluate(
    (el) => el.getBoundingClientRect().height,
  );
  expect(height).toBeGreaterThan(0);
  expect(height).toBeLessThanOrEqual(396);
  await evidence(page, info, "keyboard");
  await createQr(page);
  expect(f.record()).toBeNull();
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await qr(page).scrollIntoViewIfNeeded();
    await evidence(page, info, "gate-qr");
  }
  expect(
    (await new AxeBuilder({ page }).include(".attendance-dialog").analyze())
      .violations,
  ).toEqual([]);
  expect(await fixtureDeviceCalls(page)).toEqual(idleDevices);
  f.verify();
  await expect(
    dialog(page).getByText("Hoàn thành điểm danh", { exact: true }),
  ).toBeVisible({ timeout: 8500 });
  await expect(qr(page)).toHaveCount(0);
  await expect(dialog(page)).toContainText("Đã xác nhận tại cổng");
  await expect(dialog(page)).not.toContainText("Đợt 1");
  expect(f.record()).toMatchObject({
    count: 0,
    round_one_at: null,
    round_two_at: null,
  });
  await evidence(page, info, "gate-done");
  await button(page, "Chỉnh sửa thông tin").click();
  await expect(page.getByLabel("MSSV", { exact: true })).not.toBeEditable();
  await expect(page.getByLabel("Họ tên", { exact: true })).toBeEditable();
  await expect(dialog(page)).toContainText("Mã số sinh viên đã được khóa");
  expect(await fixtureDeviceCalls(page)).toEqual(idleDevices);
  // Simulate an unrelated browser: never touch anything outside this isolated
  // Playwright context or claim the old record from a matching name / MSSV.
  await page.evaluate(
    (id) => localStorage.removeItem("hsv.attendance.key.v1." + id),
    event.id,
  );
  await page.reload({ waitUntil: "domcontentloaded" });
  await button(page, "Xác nhận tại cổng").click();
  await expect(dialog(page)).not.toContainText("Sinh viên kiểm thử");
  await page.getByLabel("Họ tên", { exact: true }).fill("Sinh viên kiểm thử");
  await page.getByLabel("MSSV", { exact: true }).fill("00123");
  await button(page, "Tạo QR cá nhân").click();
  // A duplicate MSSV can create an independent *pending* request; it cannot
  // recover the official result or the right to edit the original.
  await expect(dialog(page)).toContainText("Chờ Ban Tổ chức xác nhận");
  await expect(dialog(page)).not.toContainText("Hoàn thành điểm danh");
  await expect(button(page, "Chỉnh sửa thông tin")).toHaveCount(0);
  expect(f.counts.created).toBe(2);
  expect(f.record()).toMatchObject({
    id: "fixture-record",
    attendance_completed: true,
  });
  expect(await fixtureDeviceCalls(page)).toEqual(idleDevices);
});

test("Q01/Q04 reload and sibling tab restore pending without replaying QR; editing rotates revision", async ({
  page,
  context,
}) => {
  const f = gateFixture();
  await f.attach(page);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await createQr(page);
  await page.reload({ waitUntil: "domcontentloaded" });
  await button(page, "Xác nhận tại cổng").click();
  await expect(dialog(page)).toContainText("Chờ Ban Tổ chức xác nhận");
  await expect(qr(page)).toHaveCount(0);
  await button(page, "Làm mới QR").click();
  await expect(qr(page)).toBeVisible();
  const other = await context.newPage();
  await f.attach(other);
  await other.goto(url, { waitUntil: "domcontentloaded" });
  await expect(dialog(other)).toContainText("Sinh viên kiểm thử · 00123");
  await expect(qr(other)).toHaveCount(0);
  await button(other, "Sửa thông tin").click();
  await other.getByLabel("Họ tên", { exact: true }).fill("Đã đổi thông tin");
  await other.getByLabel("MSSV", { exact: true }).fill("ab012");
  await button(other, "Lưu và tạo QR mới").click();
  await expect(qr(other)).toBeVisible();
  await page.bringToFront();
  await sync(page);
  await expect(qr(page)).toHaveCount(0);
  await expect(dialog(page)).toContainText("Đã đổi thông tin · AB012");
  expect(f.counts.created).toBe(1);
  expect(f.counts.rotations).toBe(2);
  expect(f.counts.status).toBeGreaterThanOrEqual(3);
  expect(f.record()).toBeNull();
  expect(await fixtureDeviceCalls(page)).toEqual(idleDevices);
  expect(await fixtureDeviceCalls(other)).toEqual(idleDevices);
  await other.close();
});

test("C04 overlapping Self is unavailable before the organizer verifies the student", async ({
  page,
}) => {
  const f = gateFixture(true, true);
  await f.attach(page);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await createQr(page);
  await expect(button(page, "Bắt đầu điểm danh")).toHaveCount(0);
  await expect(button(page, "Lấy vị trí và quét QR")).toHaveCount(0);
  expect(await fixtureDeviceCalls(page)).toEqual(idleDevices);
  expect(f.counts.submits).toBe(0);
});

test("C05 Staff at 07:41 then Self at 08:55 and 09:50 after closure; only both rounds complete", async ({
  page,
}, info) => {
  const f = gateFixture(true);
  await f.attach(page);
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await createQr(page);
  f.verify();
  await expect(dialog(page)).toContainText("Đã xác nhận tại cổng", {
    timeout: 8500,
  });
  await expect(dialog(page)).toContainText("Chưa đến giờ điểm danh đợt 1");
  await expect(dialog(page)).toContainText("Chưa hoàn thành điểm danh");
  expect(f.counts.submits).toBe(0);
  expect(await fixtureDeviceCalls(page)).toEqual(idleDevices);
  await evidence(page, info, "combined-gate");
  for (const round of [1, 2] as const) {
    await button(page, "Đóng điểm danh").click();
    f.openRound(round);
    await sync(page);
    await expect(dialog(page)).toContainText(`Đợt ${round} đang mở.`);
    await button(page, "Bắt đầu điểm danh").click();
    await expect(page.getByLabel("MSSV", { exact: true })).toHaveValue("00123");
    await expect(page.getByLabel("MSSV", { exact: true })).not.toBeEditable();
    await renderFixtureQr(page);
    await button(page, "Lấy vị trí và quét QR").click();
    await expect(dialog(page)).toContainText(`Đợt ${round} vừa ghi nhận`);
    await expect(
      dialog(page).getByText(
        round === 1 ? "Chưa hoàn thành điểm danh" : "Hoàn thành điểm danh",
        { exact: true },
      ),
    ).toBeVisible();
    await expect(dialog(page)).toContainText("Đã xác nhận tại cổng");
    await evidence(page, info, `combined-round-${round}`);
    expect(f.counts.submits).toBe(round);
    expect(await fixtureDeviceCalls(page)).toEqual({
      geoCalls: round,
      cameraStarts: round,
      cameraStops: round,
    });
  }
  expect(f.record()).toMatchObject({
    staff_verified_at: time("07:41"),
    completed_rounds: [1, 2],
    attendance_completed: true,
  });
});
