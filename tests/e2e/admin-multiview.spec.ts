import { expect, test, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { defaultAttendance } from "../../src/features/attendance/model";
import type { ClubEvent } from "../../src/types/domain";
import { designBackend, designEvent } from "./redesign-fixtures";
import { captureVisualEvidence } from "./visualEvidence";

const modes = {
  grid: "Dạng lưới",
  split: "Danh sách và chi tiết",
  list: "Dạng danh sách",
};
type Mode = keyof typeof modes;
const dashboard = "/hsv/admin/";
const rows = (page: Page) => page.locator(".admin-list .admin-event");
const detail = (page: Page) =>
  page.getByRole("region", { name: "Chi tiết sự kiện" });
const selectView = (page: Page, mode: Mode) =>
  page
    .getByRole("group", { name: "Cách hiển thị sự kiện" })
    .getByRole("button", { name: modes[mode], exact: true });
const dark = (page: Page) =>
  page.getByRole("switch", { name: "Chế độ tối", exact: true });
const back = (page: Page) =>
  page.getByRole("button", { name: "Quay lại danh sách", exact: true });

// Synthetic events only. All storage and event requests go through the mock.
const fixtures: ClubEvent[] = [
  ["ngay-hoi-sach", "Ngày hội sách và văn hóa đọc", "#174b78"],
  ["ngay-hoi-viec-lam", "Ngày hội việc làm sinh viên", "#106d5e"],
  ["mua-he-xanh", "Ra quân chiến dịch Mùa hè xanh", "#315b8c"],
  ["ket-noi", "Tọa đàm: Kết nối để trưởng thành", "#654381"],
  ["hien-mau", "Hiến máu tình nguyện", "#9e384b"],
  ["loi-chuc", "Chúc mừng Ngày Thầy thuốc Việt Nam", "#985718"],
].map(([code, title, primary], i): ClubEvent => {
  const day = "2027-03-" + (26 - 2 * i);
  const starts_at = day + "T01:00:00Z",
    ends_at = day + "T04:00:00Z";
  const greeting = i === 5;
  return {
    ...designEvent,
    id: code,
    code,
    title,
    theme: { version: 1, primary },
    created_at: "2027-02-24T08:00:00Z",
    venue_name: "Hội trường A",
    address: "Trường Đại học Kỹ thuật - Công nghệ Cần Thơ",
    description:
      "Dữ liệu kiểm thử giao diện. Sinh viên giao lưu cùng tác giả, trao đổi sách và chia sẻ những tác phẩm yêu thích.",
    venue_image_path: i === 0 ? designEvent.venue_image_path : null,
    status: i === 2 || i === 3 ? "draft" : "published",
    event_type: greeting ? "congratulation" : "invitation",
    starts_at: greeting ? null : starts_at,
    ends_at: greeting ? null : ends_at,
    attendance_config:
      i < 2
        ? {
            ...defaultAttendance(starts_at, ends_at),
            enabled: true,
            methods: { self_checkin: true, staff_verified: i === 0 },
            staff_verification:
              i === 0
                ? { starts_at: day + "T00:30:00Z", ends_at: starts_at }
                : null,
          }
        : null,
  };
});

async function seed(page: Page, list = fixtures) {
  await designBackend(page, { admin: true });
  await page.emulateMedia({ reducedMotion: "reduce" });
  const reads: string[] = [];
  page.on("request", (request) => {
    const url = new URL(request.url());
    if (
      url.hostname === "bookclub-test.invalid" &&
      (url.pathname.startsWith("/storage/") ||
        /\/(events|attendance_staff_events|get_event_v110)$/.test(url.pathname))
    )
      reads.push(url.pathname);
  });
  await page.route("**/rest/v1/events?*", (route) =>
    route.fulfill({ json: list }),
  );
  return reads;
}

async function expectMode(page: Page, mode: Mode, theme: "light" | "dark") {
  await expect(page.locator(".site")).toHaveAttribute(
    "data-admin-theme",
    theme,
  );
  await expect(dark(page)).toHaveAttribute(
    "aria-checked",
    String(theme === "dark"),
  );
  await expect(selectView(page, mode)).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator("[data-view-mode]")).toHaveAttribute(
    "data-view-mode",
    mode,
  );
}

test("Grid light default, keyboard, URL filters and one cached data source across views and themes", async ({
  page,
}) => {
  const reads = await seed(page);
  await page.goto(dashboard);
  await expectMode(page, "grid", "light");
  await expect(rows(page)).toHaveCount(6);
  const cover = rows(page).first().locator(".dashboard-cover img");
  await expect(cover).toBeVisible();
  await page.getByRole("searchbox", { name: "Tìm sự kiện" }).fill("ngay hoi");
  await page.getByLabel("Tháng", { exact: true }).selectOption("3");
  await page.getByLabel("Năm", { exact: true }).selectOption("2027");
  await page
    .getByRole("group", { name: "Lọc trạng thái sự kiện" })
    .getByRole("button", { name: /Đã công khai/ })
    .click();
  await expect(rows(page)).toHaveCount(2);
  const url = page.url();
  expect(new URL(url).searchParams.get("view")).toBe("published");
  const before = [...reads];
  expect(before.filter((p) => p.endsWith("/events"))).toHaveLength(1);
  expect(before.filter((p) => p.startsWith("/storage/"))).toHaveLength(1);
  await selectView(page, "grid").press("ArrowRight");
  await expect(selectView(page, "split")).toBeFocused();
  await expectMode(page, "split", "light");
  await dark(page).press("Space");
  await expectMode(page, "split", "dark");
  await selectView(page, "split").press("End");
  await expect(selectView(page, "list")).toBeFocused();
  await expectMode(page, "list", "dark");
  await expect(rows(page).locator(".event-code")).toHaveText(
    fixtures.slice(0, 2).map((e) => e.code),
  );
  await expect(page).toHaveURL(url);
  // Compact list rows hide thumbnails, but any mounted image must decode
  // from the same cached blob without downloading it again.
  await expect
    .poll(() => cover.evaluate((el) => (el as HTMLImageElement).naturalWidth))
    .toBeGreaterThan(0);
  expect(reads).toEqual(before);
  await page.reload();
  await expectMode(page, "list", "dark");
  await expect(rows(page)).toHaveCount(2);
  await expect(page.getByRole("searchbox")).toHaveValue("ngay hoi");
  await expect(page.getByLabel("Tháng", { exact: true })).toHaveValue("3");
  await expect(page.getByLabel("Năm", { exact: true })).toHaveValue("2027");
  await expect(page).toHaveURL(url);
});

test("corrupt or unavailable admin preferences leave controls usable", async ({
  page,
}) => {
  await seed(page);
  await page.addInitScript(() => {
    localStorage.setItem("hsv.admin.viewMode:admin", "table");
    localStorage.setItem("hsv.admin.theme:admin", "sepia");
    // Keep the mocked auth session usable, block only preference reads and writes.
    if (location.search === "?storage=blocked") {
      const { getItem, setItem } = Storage.prototype;
      Storage.prototype.getItem = function (key) {
        if (key.startsWith("hsv.admin."))
          throw new DOMException("blocked", "SecurityError");
        return getItem.call(this, key);
      };
      Storage.prototype.setItem = function (key, value) {
        if (key.startsWith("hsv.admin."))
          throw new DOMException("blocked", "SecurityError");
        setItem.call(this, key, value);
      };
    }
  });
  for (const suffix of ["", "?storage=blocked"]) {
    await page.goto(dashboard + suffix);
    await expectMode(page, "grid", "light");
    await selectView(page, "list").click();
    await dark(page).click();
    await expectMode(page, "list", "dark");
    await expect(rows(page)).toHaveCount(6);
  }
});

test("layout and theme changes keep one pending request, retry and deterministic cover fallback", async ({
  page,
}) => {
  const reads = await seed(page);
  let resume!: () => void;
  const pending = new Promise<void>((resolve) => {
    resume = resolve;
  });
  await page.route(
    "**/rest/v1/events?*",
    async (route) => {
      await pending;
      await route.fulfill({
        status: 400,
        json: { message: "Không thể tải danh sách thử nghiệm" },
      });
    },
    { times: 1 },
  );
  await page.route("**/storage/**/venue.svg", (route) =>
    route.fulfill({
      contentType: "image/png",
      body: "fixture: corrupt image",
    }),
  );
  await page.goto(dashboard);
  const loading = page.locator(".dashboard-loading");
  await expect(loading).toBeVisible();
  for (const mode of ["split", "list"] as const) {
    await selectView(page, mode).click();
    await expect(loading).toContainText("Đang tải dữ liệu…");
  }
  await dark(page).click();
  await expectMode(page, "list", "dark");
  expect(reads).toEqual(["/rest/v1/events"]);
  resume();
  await expect(page.getByRole("alert")).toContainText("Không thể tải dữ liệu");
  await selectView(page, "grid").click();
  await page.getByRole("button", { name: "Thử lại", exact: true }).click();
  await expectMode(page, "grid", "dark");
  await expect(rows(page)).toHaveCount(fixtures.length);
  const cover = rows(page).first().locator(".dashboard-cover");
  const image = cover.locator("img");
  await expect(image).toHaveCount(1);
  await expect
    .poll(() => image.evaluate((el) => (el as HTMLImageElement).complete))
    .toBe(true);
  await expect(image).toBeHidden();
  await expect(cover.locator("svg")).toBeVisible();
  const shape = await cover.locator("svg").innerHTML();
  await selectView(page, "list").click();
  await selectView(page, "grid").click();
  await expect(cover.locator("svg")).toBeVisible();
  expect(await cover.locator("svg").innerHTML()).toBe(shape);
  expect(reads.filter((path) => path.endsWith("/events"))).toHaveLength(2);
  expect(reads.filter((path) => path.startsWith("/storage/"))).toHaveLength(1);
});

test("selection survives presentations, advances on deletion and follows results after filtering", async ({
  page,
}) => {
  const events = [...fixtures];
  await seed(page, events);
  let deletions = 0;
  await page.route("**/rest/v1/events?*", (route) => {
    const id = new URL(route.request().url()).searchParams.get("id");
    if (!id) return route.fallback();
    if (route.request().method() === "DELETE") {
      deletions++;
      expect(id).toBe("eq." + fixtures[1].id);
      events.splice(1, 1);
      return route.fulfill({ status: 204 });
    }
    return route.fulfill({
      json: [{ venue_image_path: null, music_path: null }],
    });
  });
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.goto(dashboard);
  await selectView(page, "split").click();
  await expect(detail(page)).toContainText(fixtures[0].title);
  const select = rows(page)
    .nth(1)
    .getByRole("button", { name: /Xem chi tiết/ });
  await select.click();
  await expect(select).toHaveAttribute("aria-pressed", "true");
  for (const mode of ["grid", "list"] as const) {
    await selectView(page, mode).click();
    await expect(rows(page).nth(1)).toHaveAttribute("aria-current", "true");
  }
  await dark(page).click();
  await selectView(page, "split").click();
  await expect(detail(page)).toContainText(fixtures[1].title);
  await detail(page).locator("summary").click();
  await detail(page).getByRole("button", { name: "Xóa sự kiện" }).click();
  const dialog = page.getByRole("dialog", { name: "Xóa sự kiện?" });
  await expect(dialog).toContainText(fixtures[1].title);
  await dialog.getByRole("button", { name: "Xác nhận" }).click();
  await expect(dialog).toBeHidden();
  await expect(rows(page)).toHaveCount(5);
  expect(deletions).toBe(1);
  await expect(detail(page)).toContainText(fixtures[2].title);
  await page.getByRole("searchbox").fill("ngay hoi sach");
  await expect(rows(page)).toHaveCount(1);
  await expect(detail(page)).toContainText(fixtures[0].title);
  await page.getByRole("searchbox").fill("no matches");
  await expect(detail(page)).toBeHidden();
  await expect(
    page.getByRole("heading", { name: "Không tìm thấy sự kiện" }),
  ).toBeVisible();
});

test("split publication switches share pending state; no incidental selection and rollback after switching layout", async ({
  page,
}) => {
  await seed(page);
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const patches: unknown[] = [];
  await page.route("**/rest/v1/events?*", async (route) => {
    const request = route.request();
    if (request.method() !== "PATCH") return route.fallback();
    patches.push(request.postDataJSON());
    await gate;
    return route.fulfill({
      status: 500,
      json: { message: "Không thể đổi trạng thái" },
    });
  });
  await page.setViewportSize({ width: 1280, height: 880 });
  await page.goto(dashboard);
  await selectView(page, "split").click();
  const toggle = rows(page).nth(1).getByRole("switch");
  await toggle.click();
  await expect(toggle).toBeDisabled();
  await expect(toggle).toHaveAttribute("aria-checked", "false");
  await expect(detail(page)).toContainText(fixtures[0].title);
  await rows(page)
    .nth(1)
    .getByRole("button", { name: /Xem chi tiết/ })
    .click();
  const mirror = detail(page).getByRole("switch");
  await expect(mirror).toBeDisabled();
  await expect(mirror).toHaveAttribute("aria-checked", "false");
  await selectView(page, "list").click();
  await expect(toggle).toBeDisabled();
  finish();
  await expect(toggle).toBeEnabled();
  await expect(toggle).toHaveAttribute("aria-checked", "true");
  await expect(rows(page).nth(1).getByRole("alert")).toContainText(
    "Không thể đổi trạng thái",
  );
  await selectView(page, "split").click();
  await expect(mirror).toBeEnabled();
  await expect(mirror).toHaveAttribute("aria-checked", "true");
  expect(patches).toEqual([{ status: "draft" }]);
});

test("mobile split list, detail and back keep filter, scroll position and focus", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "Run with Chromium touch emulation.");
  const events = Array.from({ length: 20 }, (_, i) => ({
    ...fixtures[1],
    id: "fixture-" + i,
    code: "fixture-" + i,
    title: "Ngày hội sinh viên " + (i + 1),
  }));
  await seed(page, events);
  await page.goto(dashboard + "?q=ngay+hoi&view=published");
  await selectView(page, "split").tap();
  await expect(detail(page)).toBeHidden();
  const target = rows(page)
    .nth(12)
    .getByRole("button", { name: /Xem chi tiết/ });
  await target.evaluate((el) =>
    el.scrollIntoView({ block: "center", behavior: "instant" }),
  );
  const scroll = await page.evaluate(() => scrollY);
  expect(scroll).toBeGreaterThan(0);
  const title = (await target.getAttribute("aria-label"))!.replace(
    "Xem chi tiết ",
    "",
  );
  await target.tap();
  await expect(detail(page)).toContainText(title);
  await expect(target).toBeHidden();
  await back(page).tap();
  await expect(target).toBeFocused();
  await expect(target).toHaveAttribute("aria-pressed", "true");
  await expect
    .poll(async () => Math.abs((await page.evaluate(() => scrollY)) - scroll))
    .toBeLessThan(3);
  await expect(page.getByRole("searchbox")).toHaveValue("ngay hoi");
  await expect(page).toHaveURL(/view=published/);
});

async function fits(page: Page, context: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => resolve()),
    );
  });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth),
    context,
  ).toBeLessThanOrEqual(page.viewportSize()!.width);
  const badTargets = await page
    .locator(
      ".event-dashboard button:visible, .event-dashboard summary:visible",
    )
    .evaluateAll((controls) =>
      controls
        .filter((el) => {
          const box = el.getBoundingClientRect();
          return (
            box.width < 24 ||
            box.height < 24 ||
            box.left < -1 ||
            box.right > innerWidth + 1
          );
        })
        .map((el) => el.getAttribute("aria-label") || el.textContent),
    );
  expect(badTargets, context).toEqual([]);
}

async function inspect(page: Page, name: string) {
  // Return to a neutral pointer/focus state after exercising menus.
  await page
    .getByRole("heading", { level: 1, name: "Quản lý sự kiện" })
    .click();
  await page.evaluate(async () => {
    window.scrollTo({ top: 0, behavior: "instant" });
    await Promise.all(Array.from(document.images).map((img) => img.decode()));
  });
  await captureVisualEvidence(page, {
    path: `.local/admin-redesign/screenshots/${name}.png`,
    scale: "css",
    animations: "disabled",
    fullPage: name.startsWith("mobile-"),
  });
  if (name.startsWith("desktop-split-"))
    await captureVisualEvidence(page, {
      path: `.local/admin-redesign/detail/${name}-full.png`,
      scale: "css",
      animations: "disabled",
      fullPage: true,
    });
  const scan = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa"])
    .analyze();
  expect(scan.violations, name).toEqual([]);
  if (name === "desktop-list-dark") {
    const trigger = rows(page).first().locator("summary");
    await trigger.click();
    await expect(page.locator(".event-actions-panel:visible")).toBeInViewport({
      ratio: 0.99,
    });
    await captureVisualEvidence(page, {
      path: ".local/admin-redesign/detail/desktop-list-dark-menu.png",
      scale: "css",
      animations: "disabled",
    });
    await page.keyboard.press("Escape");
    await expect(trigger).toBeFocused();
  }
}

test("admin visual matrix: six combinations reflow, avoid clipping and pass accessibility checks", async ({
  page,
  isMobile,
}) => {
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await seed(page);
  // Exercise the real Pages redirect entry point. A direct request to
  // /hsv/admin/ intentionally gets a 404 from the static fixture server.
  await page.goto("/hsv/?__spa=" + encodeURIComponent(dashboard));
  await expect(page).toHaveURL(dashboard);
  const target = isMobile ? 390 : 1536;
  const device = isMobile ? "mobile" : "desktop";
  const widths = isMobile
    ? [320, 375, 390, 430]
    : [768, 1024, 1280, 1440, 1536, 1920];
  for (const theme of ["light", "dark"] as const) {
    if (theme === "dark") await dark(page).click();
    for (const mode of ["grid", "split", "list"] as const) {
      await selectView(page, mode).click();
      await expectMode(page, mode, theme);
      await expect(page.locator(".admin-list")).toHaveCount(1);
      await expect(rows(page)).toHaveCount(fixtures.length);
      const name = `${device}-${mode}-${theme}`;
      for (const width of widths) {
        await page.setViewportSize({ width, height: isMobile ? 844 : 961 });
        await fits(page, name + "-" + width);
        if (mode === "grid") {
          const count = await rows(page).evaluateAll(
            (cards) =>
              new Set(cards.map((card) => card.getBoundingClientRect().left))
                .size,
          );
          expect(count, name + "-" + width).toBe(
            width <= 430 ? 1 : width <= 768 ? 2 : 3,
          );
        }
        if (width === target) await inspect(page, name);
        const mobileDetail = mode === "split" && width <= 880;
        if (mobileDetail) {
          await rows(page)
            .first()
            .getByRole("button", { name: /Xem chi tiết/ })
            .click();
          await expect(detail(page)).toBeVisible();
          await fits(page, name + "-detail-" + width);
          if (width === target) await inspect(page, name + "-detail");
        }
        if (width === 320 || width === 1024) {
          const summary =
            mode === "split"
              ? detail(page).locator("summary")
              : rows(page).last().locator("summary");
          await summary.click();
          const menu = page.locator(".event-actions-panel:visible");
          await expect(menu).toBeInViewport({ ratio: 0.99 });
          await page.keyboard.press("Escape");
          await expect(summary).toBeFocused();
          await expect(menu).toBeHidden();
        }
        if (mobileDetail) await back(page).click();
      }
    }
  }
  expect(errors).toEqual([]);
});
