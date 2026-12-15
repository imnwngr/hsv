import { expect, test, type Locator, type Page } from "@playwright/test";
import { mkdir, readFile } from "node:fs/promises";
import {
  defaultAttendance,
  locationSource,
  type AttendanceMethods,
} from "../../src/features/attendance/model";
import { designBackend, designEvent } from "./redesign-fixtures";
import { fixtureCamera, fixtureDeviceCalls } from "./attendance-camera";
import { captureVisualEvidence } from "./visualEvidence";

const gate = {
  starts_at: "2099-10-20T00:30:00.000Z",
  ends_at: "2099-10-20T01:00:00.000Z",
};
const modes = {
  off: { self_checkin: false, staff_verified: false },
  self: { self_checkin: true, staff_verified: false },
  staff: { self_checkin: false, staff_verified: true },
  both: { self_checkin: true, staff_verified: true },
};
const event = {
  ...designEvent,
  title: "Ngày hội đọc sách",
  id: "a0000000-0000-4000-8000-000000000111",
  venue_image_path: null,
  maps_url: "https://www.google.com/maps?q=10,105",
  event_type: "invitation" as const,
};
const configuration = (methods: AttendanceMethods) => ({
  ...defaultAttendance(event.starts_at, event.ends_at),
  enabled: methods.self_checkin || methods.staff_verified,
  methods,
  staff_verification: methods.staff_verified ? gate : null,
  ...(methods.self_checkin
    ? {
        latitude: 10,
        longitude: 105,
        pin_confirmed: true,
        pin_source: locationSource(event),
      }
    : { round_one: "", round_two: "" }),
});
const configUrl = "/hsv/admin/edit/" + event.code;
const resultsUrl = "/hsv/admin/attendance/" + event.code;
const noPermission = "Bạn không có quyền thực hiện thao tác này";
type Role = "admin" | "editor" | "staff";

async function setup(
  page: Page,
  role: Role,
  methods: AttendanceMethods = modes.both,
) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  const server = await designBackend(page, {
    admin: true,
    event: { ...event, attendance_config: configuration(methods) },
  });
  const calls: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.hostname === "bookclub-test.invalid" &&
      url.pathname.startsWith("/rest/v1/")
    )
      calls.push(url.pathname.split("/").at(-1)!);
  });
  await page.route("**/rest/v1/rpc/effective_role", (route) =>
    route.fulfill({ json: role }),
  );
  await page.route("**/rest/v1/rpc/is_admin", (route) =>
    route.fulfill({ json: role === "admin" }),
  );
  await page.route("**/rest/v1/rpc/can_edit_content", (route) =>
    route.fulfill({ json: role !== "staff" }),
  );
  await page.route("**/rest/v1/rpc/attendance_staff_events", (route) =>
    route.fulfill({
      json: [
        {
          id: event.id,
          code: event.code,
          title: event.title,
          starts_at: event.starts_at,
          ends_at: event.ends_at,
          methods,
          staff_state: "open",
          staff_verification: gate,
          // Extra fields must be discarded by the Staff listing projection.
          venue_name: "Private fixture venue",
          address: "Private fixture address",
          description: "Private fixture notes",
          venue_image_path: "private/venue.svg",
        },
      ],
    }),
  );
  return { calls, ...server };
}

async function picture(page: Page, kind: string, focus: Locator) {
  await focus.scrollIntoViewIfNeeded();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  if (process.env.HSV_CAPTURE_VISUALS !== "1") return;
  await mkdir(".local/attendance-v2/admin", { recursive: true });
  await captureVisualEvidence(page, {
    path: `.local/attendance-v2/admin/${kind}-${page.viewportSize()!.width}.png`,
    animations: "disabled",
  });
}

async function deniedControl(page: Page, target: Locator, touch: boolean) {
  await expect(target).toBeVisible();
  await expect(target).toBeDisabled();
  await expect(target).toHaveCSS("filter", "none");
  await expect(target).toHaveCSS("opacity", "1");
  // A disabled native button is neither a tab stop nor a keyboard target.
  await target.evaluate((control) => (control as HTMLElement).focus());
  await expect(target).not.toBeFocused();
  for (const key of ["Enter", " "]) {
    await target.dispatchEvent("keydown", { key, bubbles: true });
    await target.dispatchEvent("keyup", { key, bubbles: true });
  }
  // Native disabled controls can cause the disclosure to lose focus on pointer down.
  // Capture the hit point before the click and permit dismissal, never navigation.
  await target.scrollIntoViewIfNeeded();
  await expect(target).toBeInViewport({ ratio: 0.95 });
  const point = await target.evaluate((el) => {
    const b = el.getBoundingClientRect();
    const x = b.x + b.width / 2,
      y = b.y + b.height / 2;
    return { x, y, hit: el.contains(document.elementFromPoint(x, y)) };
  });
  expect(point.hit).toBe(true);
  if (touch) await page.touchscreen.tap(point.x, point.y);
  else await page.mouse.click(point.x, point.y);
  await expect(page).toHaveURL(/\/hsv\/admin\/$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

for (const role of ["admin", "editor", "staff"] as const) {
  test(`R04 R05 R10: ${role} retains the same row/menu without unauthorized actions`, async ({
    page,
    isMobile,
  }) => {
    const { calls, writes } = await setup(page, role);
    await fixtureCamera(page, "HSVS:" + "a".repeat(64));
    await page.goto("/hsv/admin/");
    const row = page.locator(`[data-event-code="${event.code}"]`);
    const summary = row.locator("summary");
    const panel = row.locator(".event-actions-panel");
    await expect(row).toBeVisible();
    if (role === "staff") {
      expect(calls).toContain("attendance_staff_events");
      await expect(page.getByText("Bản nháp kiểm thử")).toHaveCount(0);
      await expect(row.getByRole("link", { name: event.title })).toHaveCount(0);
      await row.getByText(event.title, { exact: true }).click();
      await deniedControl(
        page,
        row.getByRole("button", { name: /Chỉnh sửa/ }),
        isMobile,
      );
      await deniedControl(page, row.getByRole("switch"), isMobile);
      await deniedControl(
        page,
        page.getByRole("button", { name: "Thêm sự kiện" }),
        isMobile,
      );
    } else {
      await expect(
        row.getByRole("link", { name: /Chỉnh sửa/ }),
      ).toHaveAttribute("href", configUrl);
      await expect(row.getByRole("switch")).toBeEnabled();
    }
    for (const width of isMobile ? [390] : [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 910 });
      if (!isMobile) await picture(page, role + "-row", row);
      await summary.focus();
      await page.keyboard.press("Enter");
      await expect(panel).toBeVisible();
      await expect(panel.locator("a,button")).toHaveText([
        "Xem sự kiện",
        "Sao chép link",
        "Quét QR sinh viên",
        "Trình chiếu QR",
        "Kết quả điểm danh",
        "Nhân bản",
        "Xóa sự kiện",
      ]);
      await expect(panel.locator("svg")).toHaveCount(7);
      if (!isMobile) await picture(page, role + "-menu", panel);
      if (role === "editor") {
        await deniedControl(
          page,
          panel.getByRole("button", { name: "Quét QR sinh viên" }),
          isMobile,
        );
        if (!(await panel.isVisible())) await summary.click();
      } else {
        await expect(
          panel.getByRole("link", { name: "Quét QR sinh viên" }),
        ).toHaveAttribute("href", resultsUrl + "/scan");
      }
      if (role === "staff") {
        for (const name of [
          "Trình chiếu QR",
          "Kết quả điểm danh",
          "Nhân bản",
          "Xóa sự kiện",
        ]) {
          if (!(await panel.isVisible())) await summary.click();
          await deniedControl(
            page,
            panel.getByRole("button", { name }),
            isMobile,
          );
        }
      } else {
        await expect(
          panel.getByRole("button", { name: "Nhân bản" }),
        ).toBeEnabled();
        await expect(
          panel.getByRole("link", { name: "Kết quả điểm danh" }),
        ).toHaveAttribute("href", resultsUrl);
        await expect(
          panel.getByRole("link", { name: "Trình chiếu QR" }),
        ).toHaveAttribute("href", resultsUrl + "/display");
      }
      await summary.focus();
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    }
    expect(writes).toEqual([]);
    expect(
      calls.filter((name) =>
        /scanner|preview|confirm|results|history|save_|duplicate|delete/.test(
          name,
        ),
      ),
    ).toEqual([]);
    if (role === "staff") expect(calls).not.toContain("events");
    expect((await fixtureDeviceCalls(page)).cameraStarts).toBe(0);
  });

  test(`R05: list and split preserve ${role} permissions and data boundaries`, async ({
    page,
  }) => {
    const { calls, writes } = await setup(page, role);
    const storage: string[] = [];
    page.on("request", (request) => {
      const path = new URL(request.url()).pathname;
      if (path.startsWith("/storage/")) storage.push(path);
    });
    await page.goto("/hsv/admin/");
    const row = page.locator(`[data-event-code="${event.code}"]`);
    const detail = page.getByRole("region", { name: "Chi tiết sự kiện" });
    const scan = { name: "Quét QR sinh viên" };
    const checkScanner = async (scope: Locator) => {
      if (role === "editor")
        await expect(scope.getByRole("button", scan)).toBeDisabled();
      else
        await expect(scope.getByRole("link", scan)).toHaveAttribute(
          "href",
          resultsUrl + "/scan",
        );
    };
    for (const name of ["Dạng danh sách", "Danh sách và chi tiết"]) {
      await page.getByRole("button", { name, exact: true }).click();
      const split = name === "Danh sách và chi tiết";
      await expect(row.getByRole("switch")).toBeEnabled({
        enabled: role !== "staff",
      });
      if (split) {
        await row.getByRole("button", { name: /Xem chi tiết/ }).click();
        await expect(detail).toContainText(event.title);
        await checkScanner(detail);
      }
      const scope = split ? detail : row;
      if (role === "staff") {
        await expect(scope.getByRole("switch")).toBeDisabled();
        await expect(
          scope.getByRole("button", { name: "Chỉnh sửa" }),
        ).toBeDisabled();
        await expect(page.locator('a[href*="/admin/edit/"]')).toHaveCount(0);
        await expect(page.locator("body")).not.toContainText("Private fixture");
        await expect(scope.locator(".dashboard-cover img")).toHaveCount(0);
      } else {
        await expect(
          scope.getByRole("link", { name: "Chỉnh sửa" }),
        ).toHaveAttribute("href", configUrl);
      }
      await scope.locator("summary").click();
      const panel = scope.locator(".event-actions-panel");
      await expect(panel).toBeVisible();
      await checkScanner(panel);
      await page.keyboard.press("Escape");
      await expect(panel).toBeHidden();
    }
    if (role === "staff") {
      expect(calls).toContain("attendance_staff_events");
      expect(calls).not.toContain("events");
      expect(calls).not.toContain("get_event_v110");
      expect(storage).toEqual([]);
    }
    expect(writes).toEqual([]);
  });
}

test("R05: direct Staff navigation never mounts a forbidden page or requests its data", async ({
  page,
}) => {
  const { calls } = await setup(page, "staff");
  for (const path of [
    "/hsv/admin/new",
    configUrl,
    resultsUrl,
    resultsUrl + "/display",
    "/hsv/admin/roles",
    "/hsv/admin/guests",
  ]) {
    await page.goto(path);
    await expect(
      page.getByRole("heading", { name: noPermission }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Về danh sách sự kiện" }),
    ).toBeVisible();
  }
  expect([...new Set(calls)]).toEqual(["effective_role"]);
});

const box = (page: Page, name: string) =>
  page.getByRole("checkbox", { name, exact: true });
const button = (page: Page, name: string) =>
  page.getByRole("button", { name, exact: true });

for (const [mode, methods] of Object.entries(modes)) {
  test(`R04 C01 C03 C07: Editor saves ${mode} and sees only applicable controls`, async ({
    page,
    isMobile,
  }) => {
    const { writes } = await setup(page, "editor", methods);
    await page.goto(configUrl);
    const section = page.locator("#editor-attendance");
    const self = box(page, "Self Check-in"),
      staff = box(page, "Staff Verified");
    await expect(staff).toBeEnabled();
    const choices = section.getByRole("group", {
      name: "Phương thức điểm danh",
    });
    await expect(choices.getByRole("checkbox").first()).toHaveAccessibleName(
      "Staff Verified",
    );
    await expect(choices.getByRole("checkbox").last()).toHaveAccessibleName(
      "Self Check-in",
    );
    await expect(
      section.getByRole("region", { name: "Thời gian xác nhận tại cổng" }),
    ).toHaveCount(methods.staff_verified ? 1 : 0);
    await expect(
      section.getByRole("region", { name: "Thiết lập tự điểm danh" }),
    ).toHaveCount(methods.self_checkin ? 1 : 0);

    await expect(self).toBeChecked({ checked: methods.self_checkin });
    await expect(staff).toBeChecked({ checked: methods.staff_verified });
    await expect(section.getByLabel("Bán kính (m)")).toHaveCount(
      methods.self_checkin ? 1 : 0,
    );
    await expect(
      section.getByLabel("Giờ mở cổng", { exact: true }),
    ).toHaveCount(methods.staff_verified ? 1 : 0);
    if (methods.staff_verified)
      await expect(button(page, "Quét QR sinh viên")).toBeDisabled();
    for (const width of isMobile ? [390] : [320, 390, 768, 1440]) {
      await page.setViewportSize({ width, height: 910 });
      if (!isMobile) await picture(page, "config-" + mode, choices);
      const staffBounds = await staff.boundingBox();
      const selfBounds = await self.boundingBox();
      if (width <= 390) expect(staffBounds!.y).toBeLessThan(selfBounds!.y);
      if (width === 1440) expect(staffBounds!.x).toBeLessThan(selfBounds!.x);
      if (methods.staff_verified) {
        const gate = section.locator(".gate-window");
        const fits = await gate.evaluate((el) => {
          const fields = el.querySelectorAll(
            "input, .segmented-time, fieldset",
          );
          return Array.from(fields).every(
            (field) => field.scrollWidth <= field.clientWidth + 1,
          );
        });
        expect(fits).toBe(true);
      }

      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
    }
    // Exercise a change, not only initial form hydration.
    if (methods.staff_verified) {
      const minute = page.getByLabel("Phút mở cổng", { exact: true });
      await minute.fill("25");
      await minute.blur();
    } else {
      await staff.check();
      await staff.uncheck();
    }
    await button(page, "Lưu sự kiện").click();
    await expect(
      page.getByText("Đã lưu sự kiện", { exact: true }),
    ).toBeVisible();
    const saved = writes.filter((write) => write.path.endsWith("/save_event"));
    expect(saved).toHaveLength(1);
    const config = (
      saved[0].body as {
        p_event: { attendance_config: ReturnType<typeof configuration> };
      }
    ).p_event.attendance_config;
    expect(config).toMatchObject({ enabled: mode !== "off", methods });
    if (methods.staff_verified)
      expect(Date.parse(config.staff_verification!.starts_at)).toBe(
        Date.parse(gate.starts_at) - 300_000,
      );
    if (!methods.self_checkin)
      expect(config).toMatchObject({
        latitude: null,
        longitude: null,
        pin_confirmed: false,
      });
  });

  test(`D09: ${mode} Results and CSV agree with frozen criteria and exclude pending`, async ({
    page,
  }) => {
    const criteria = mode === "off" ? modes.self : methods;
    const { calls } = await resultsFixture(page, "editor", methods, criteria);
    await page.goto(resultsUrl);
    const official = page.getByRole("table", { name: "Kết quả chính thức" });
    await expect(official.locator("tbody tr")).toHaveCount(2);
    await expect(official.locator("tbody tr").first()).toContainText(
      "Hoàn thành điểm danh",
    );
    await expect(page.locator(".results-totals dd")).toHaveText(
      criteria.staff_verified
        ? ["2", "2", criteria.self_checkin ? "1" : "2"]
        : ["2", "1"],
    );
    if (mode === "off")
      await expect(page.getByText(/Đã tạm dừng tiếp nhận/)).toBeVisible();
    const staff = page.getByLabel("Nhân sự xác nhận");
    const rounds = page.getByLabel("Đợt Self Check-in");
    await expect(staff).toHaveCount(criteria.staff_verified ? 1 : 0);
    await expect(rounds).toHaveCount(criteria.self_checkin ? 1 : 0);
    expect(calls).not.toContain("attendance_pending");
    expect(calls).not.toContain("attendance_history");
    if (methods.staff_verified) {
      await button(page, "Chờ Staff xác nhận").click();
      await expect(page.getByText("Đang chờ kiểm tra")).toBeVisible();
      await expect(button(page, "Xuất CSV")).toHaveCount(0);
      await expect(page.locator(".results-totals")).toHaveCount(0);
      await button(page, "Kết quả chính thức").click();
      await staff.selectOption("actor-a");
      await expect(official.locator("tbody tr")).toHaveCount(1);
    }
    if (criteria.self_checkin) {
      await rounds.selectOption("2");
      await page.getByLabel("Trạng thái hoàn thành").selectOption("yes");
      await expect(official.locator("tbody tr")).toHaveCount(1);
    }
    await expect(official).toContainText("000101");
    const download = page.waitForEvent("download");
    await button(page, "Xuất CSV").click();
    const csv = await readFile((await (await download).path())!, "utf8");
    expect(csv.startsWith("\ufeff")).toBe(true);
    expect(csv.trim().split("\r\n")).toHaveLength(2);
    expect(csv).toContain('"000101"');
    expect(csv).toContain('"\'+Công thức"');
    expect(csv).toContain('"Hoàn thành điểm danh"');
    expect(csv.includes("Giờ xác nhận (UTC)")).toBe(criteria.staff_verified);
    expect(csv.includes("Trạng thái đợt 2")).toBe(criteria.self_checkin);
    if (criteria.staff_verified) expect(csv).toContain("2099-10-20T00:41:00Z");
    if (criteria.self_checkin) expect(csv).toContain("2099-10-20T02:50:00Z");
    expect(csv).not.toMatch(
      /000102|Đang chờ kiểm tra|browser_id|secret|client_ip|user_agent|HSVS:|audit-only/,
    );
  });
}

test("gate fields keep independent Vietnam dates, reject partial times and save seconds across midnight", async ({
  page,
}) => {
  const { writes } = await setup(page, "editor", modes.staff);
  await page.goto(configUrl);
  const gateField = (name: string) => page.getByLabel(name, { exact: true });
  const startDay = gateField("Ngày mở cổng");
  const endDay = gateField("Ngày đóng cổng");
  const hour = gateField("Giờ mở cổng");
  const minute = gateField("Phút mở cổng");
  const second = gateField("Giây mở cổng");
  await expect(hour).toHaveValue("07");
  await expect(minute).toHaveValue("30");
  await expect(second).toHaveValue("00");
  await expect(page.locator(".gate-window select")).toHaveCount(0);

  await startDay.fill("2099-10-19");
  await minute.fill("00");
  await hour.fill("24");
  await expect(hour).toHaveValue("24");
  await expect(hour).toHaveAttribute("aria-invalid", "true");
  await button(page, "Lưu sự kiện").click();
  await expect(page.getByText(/Nhập đủ giờ 00–23/)).toBeVisible();
  expect(writes).toHaveLength(0);
  await hour.focus();
  await hour.pressSequentially("23");
  await expect(minute).toBeFocused();
  await minute.fill("45");
  await expect(second).toBeFocused();
  await second.fill("19");
  await expect(startDay).toHaveValue("2099-10-19");
  await expect(endDay).toHaveValue("2099-10-20");
  await endDay.clear();
  await gateField("Giờ đóng cổng").fill("00");
  await gateField("Phút đóng cổng").fill("15");
  await gateField("Giây đóng cổng").fill("06");
  await expect(endDay).toHaveValue("");
  await endDay.fill("2099-10-20");
  await button(page, "Lưu sự kiện").click();
  await expect(page.getByText("Đã lưu sự kiện", { exact: true })).toBeVisible();
  const saves = writes.filter((write) => write.path.endsWith("/save_event"));
  expect(saves).toHaveLength(1);
  expect(saves[0].body).toMatchObject({
    p_event: {
      attendance_config: {
        methods: modes.staff,
        staff_verification: {
          starts_at: "2099-10-19T16:45:19.000Z",
          ends_at: "2099-10-19T17:15:06.000Z",
        },
      },
    },
  });
});

test("C09: locked combined criteria pause and reopen as one unit", async ({
  page,
}) => {
  await setup(page, "admin");
  await page.route("**/rest/v1/rpc/attendance_requirements", (route) =>
    route.fulfill({ json: modes.both }),
  );
  await page.goto(configUrl);
  const self = box(page, "Self Check-in"),
    staff = box(page, "Staff Verified");
  await expect(page.getByText(/Đã chốt tiêu chí/)).toBeVisible();
  await self.uncheck();
  await expect(staff).not.toBeChecked();
  await expect(page.getByLabel("Bán kính (m)")).toHaveCount(0);
  await staff.check();
  await expect(self).toBeChecked();
  await expect(page.getByLabel("Bán kính (m)")).toBeVisible();
});

test("D11: a v1 backend cannot silently strip Staff settings", async ({
  page,
}) => {
  const { writes, calls } = await setup(page, "editor");
  await page.route("**/rest/v1/rpc/attendance_capabilities", (route) =>
    route.fulfill({ json: { version: 1, duration_minutes: true } }),
  );
  await page.goto(configUrl);
  await expect(
    page.getByText(/Máy chủ chưa hỗ trợ Attendance 2.0/),
  ).toBeVisible();
  await expect(box(page, "Staff Verified")).toBeDisabled();
  await expect(box(page, "Self Check-in")).toBeDisabled();
  await page
    .getByRole("textbox", { name: "Tên sự kiện *" })
    .fill("Đổi tiêu đề sự kiện");
  await button(page, "Lưu sự kiện").click();
  await expect(
    page.getByText(/Chưa lưu thay đổi điểm danh/).first(),
  ).toBeVisible();
  expect(calls).not.toContain("attendance_requirements");
  expect(writes.filter((w) => w.path.endsWith("/save_event"))).toEqual([]);
});

async function resultsFixture(
  page: Page,
  role: Role,
  current: AttendanceMethods,
  methods: AttendanceMethods,
) {
  const { calls } = await setup(page, role, current);
  const corrections: Record<string, unknown>[] = [];
  const history: Record<string, unknown>[] = [];
  const rows = ["a", "b"].map((suffix, index) => ({
    id: "record-" + suffix,
    event_id: event.id,
    invitation_id: "inv-design-group",
    full_name: index ? "Nguyễn An" : "+Công thức",
    student_id: index ? "000102" : "000101",
    revision: 3,
    required_methods: methods,
    required_rounds: methods.self_checkin ? [1, 2] : [],
    completed_rounds: methods.self_checkin ? (index ? [1] : [1, 2]) : [],
    attendance_completed: !methods.self_checkin || !index,
    round_one_at: methods.self_checkin ? "2099-10-20T01:55:00Z" : null,
    round_two_at:
      methods.self_checkin && !index ? "2099-10-20T02:50:00Z" : null,
    staff_verified: methods.staff_verified,
    staff_verified_by: methods.staff_verified ? "actor-" + suffix : null,
    staff_verified_at: methods.staff_verified ? "2099-10-20T00:41:00Z" : null,
    staff_name: methods.staff_verified ? "Nhân sự " + suffix : null,
    count: methods.self_checkin ? (index ? 1 : 2) : 0,
    history: [],
  }));
  await page.route("**/rest/v1/rpc/attendance_requirements", (r) =>
    r.fulfill({ json: methods }),
  );
  await page.route("**/rest/v1/rpc/attendance_results", (r) =>
    r.fulfill({ json: rows }),
  );
  await page.route("**/rest/v1/rpc/attendance_pending", (r) =>
    r.fulfill({
      json: [
        {
          id: "pending",
          full_name: "Đang chờ kiểm tra",
          student_id: "PENDING",
          invitation_id: "inv-design-group",
          created_at: "2099-10-20T00:41:00Z",
          expires_at: "2099-10-20T00:56:00Z",
        },
      ],
    }),
  );
  await page.route(
    "**/rest/v1/rpc/attendance_admin_correct_student_id",
    (r) => {
      const body = r.request().postDataJSON();
      corrections.push(body);
      if (body.p_student_id === rows[1].student_id)
        return r.fulfill({ json: { ok: false, error: "conflict_mssv" } });
      if (body.p_revision !== rows[0].revision)
        return r.fulfill({ json: { ok: false, error: "stale_record" } });
      rows[0] = {
        ...rows[0],
        revision: rows[0].revision + 1,
        full_name: body.p_name,
        student_id: body.p_student_id,
      };
      return r.fulfill({ json: { ok: true, record: rows[0] } });
    },
  );
  await page.route("**/rest/v1/rpc/attendance_history", (r) => {
    const body = r.request().postDataJSON();
    history.push(body);
    const linked = body.p_record_id === rows[0].id;
    return r.fulfill({
      json: {
        has_more: false,
        edits: linked
          ? [
              {
                id: 1,
                kind: "student_id",
                actor_id: role,
                reason: "Đối chiếu thẻ",
                changed_at: "2099-10-20T03:00:00Z",
                old_name: "+Công thức",
                new_name: rows[0].full_name,
                old_student_id: "000101",
                new_student_id: rows[0].student_id,
              },
            ]
          : [],
        attempts: [
          {
            id: 1,
            method: "staff_verified",
            operation_id: "operation",
            replayed: false,
            server_time: "2099-10-20T00:41:00Z",
            captured_at: null,
            fixation: null,
            actor_id: "actor-a",
            round: null,
            client_ip: "192.0.2.1",
            user_agent: "audit-only",
            student_id: linked ? "000101" : null,
            distance_m: null,
            outcome: linked ? "success" : "rejected",
            error_code: linked ? null : "token_expired",
          },
        ],
      },
    });
  });
  return { calls, corrections, history, rows };
}

for (const role of ["admin", "editor"] as const) {
  test(`D06 D08 D09: ${role} corrects only identity fields, reviews protected history and stale revisions`, async ({
    page,
  }) => {
    const { corrections, history, rows } = await resultsFixture(
      page,
      role,
      modes.both,
      modes.both,
    );
    await page.goto(resultsUrl);
    const row = page.locator("tbody tr").first(),
      dialog = page.getByRole("dialog");
    await row.getByRole("button", { name: "Sửa hồ sơ" }).click();
    const submit = dialog.getByRole("button", { name: "Xác nhận" });
    await dialog.getByLabel("Họ tên").fill("Lê Hà");
    await dialog.getByLabel("MSSV").fill("000102");
    await expect(dialog.getByLabel("Lý do chỉnh sửa")).toHaveJSProperty(
      "required",
      true,
    );
    await submit.click();
    expect(corrections).toEqual([]);
    await dialog.getByLabel("Lý do chỉnh sửa").fill("Đối chiếu thẻ");
    await submit.click();
    await expect(dialog.getByRole("alert")).toContainText(
      "MSSV đã được sử dụng",
    );
    await dialog.getByLabel("MSSV").fill("000103");
    await submit.click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText("000103");
    expect(corrections).toHaveLength(2);
    expect(corrections[1]).toEqual({
      p_code: event.code,
      p_record_id: "record-a",
      p_revision: 3,
      p_name: "Lê Hà",
      p_student_id: "000103",
      p_reason: "Đối chiếu thẻ",
    });
    expect(history).toHaveLength(0);
    await row.getByRole("button", { name: "Lịch sử" }).click();
    await expect(dialog).toContainText("Đối chiếu thẻ");
    await expect(dialog).toContainText("audit-only");
    expect(history[0]).toMatchObject({
      p_record_id: "record-a",
      p_code: event.code,
      p_offset: 0,
    });
    await dialog.getByRole("button", { name: "Đóng" }).click();
    await button(page, "Lần gửi chưa gắn hồ sơ").click();
    await expect(dialog).toContainText("Mã QR đã hết hạn");
    expect(history[1]).toMatchObject({ p_record_id: null, p_code: event.code });
    await dialog.getByRole("button", { name: "Đóng" }).click();
    await row.getByRole("button", { name: "Sửa hồ sơ" }).click();
    // A different authorized editor saves while this dialog is open.
    rows[0].revision++;
    rows[0].full_name = "Bản cập nhật khác";
    await dialog.getByLabel("Họ tên").fill("Tên chưa lưu");
    await submit.click();
    await expect(dialog.getByRole("alert")).toContainText(
      "Hồ sơ vừa được cập nhật",
    );
    await button(page, "Tải lại hồ sơ").click();
    await expect(row).toContainText("Bản cập nhật khác");
    await expect(row).not.toContainText("Tên chưa lưu");
  });
}
