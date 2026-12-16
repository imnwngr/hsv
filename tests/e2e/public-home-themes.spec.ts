import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import type { ClubEvent } from "../../src/types/domain";
import { designBackend, designEvent, designGuests } from "./redesign-fixtures";
import { captureVisualEvidence } from "./visualEvidence";

const home = "/hsv/";
const names = {
  calendar: "Lịch hoạt động",
  scrapbook: "Sổ lưu bút",
  clay: "Không gian 3D",
};
type Theme = keyof typeof names;
const themes: Theme[] = ["calendar", "scrapbook", "clay"];
const button = (page: Page) =>
  page.getByRole("button", { name: "Chọn giao diện", exact: true });
const dialog = (page: Page) =>
  page.getByRole("dialog", { name: "Chọn giao diện" });
const choice = (page: Page, theme: Theme) =>
  dialog(page).getByRole("button", { name: names[theme], exact: true });
const cards = (page: Page) =>
  page.locator(".public-home article[data-event-id]");
const search = (page: Page) =>
  page.getByRole("searchbox", { name: "Tìm sự kiện" });
const scope = (page: Page) => page.locator(".public-home");
const eventsUrl = "**/rest/v1/events?*";

// Synthetic fixtures only; no production credentials, data or network writes.
const fixtures: ClubEvent[] = [
  ["tan-sinh-vien", "Lễ chào đón tân sinh viên", "Hội trường A"],
  ["sinh-vien", "Ngày hội câu lạc bộ CTUT", "Sân trường CTUT"],
  ["trung-thu", "Đêm hội Trung thu", "Sân khấu ngoài trời"],
  ["sach", "Ngày hội sách và văn hóa đọc", "Thư viện CTUT"],
  ["the-thao", "Giải bóng chuyền sinh viên", "Nhà thi đấu"],
  ["tinh-nguyen", "Trao quà tiếp sức đến trường", "Quận Ninh Kiều"],
].map(([id, title, venue_name], i) => ({
  ...designEvent,
  id,
  code: id,
  title,
  venue_name,
  venue_image_path: null,
  created_at: "2026-08-15T00:00:00Z",
  starts_at:
    "2026-09-" + (21 + i) + "T" + (i === 2 ? "18" : "08") + ":00:00+07:00",
  ends_at:
    "2026-09-" + (21 + i) + "T" + (i === 2 ? "21" : "11") + ":00:00+07:00",
}));

async function seed(
  page: Page,
  events = fixtures,
  now = "2026-09-21T07:30:00+07:00",
) {
  await page.clock.setFixedTime(new Date(now));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await designBackend(page);
  const reads: string[] = [];
  await page.route(eventsUrl, (route) => {
    reads.push(route.request().url());
    return route.fulfill({ json: events });
  });
  return reads;
}

async function expectTheme(page: Page, theme: Theme) {
  await expect(scope(page)).toHaveAttribute("data-theme", theme);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

async function choose(page: Page, theme: Theme) {
  await button(page).click();
  await choice(page, theme).click();
  await expect(dialog(page)).toBeHidden();
  await expectTheme(page, theme);
}

async function expectIds(page: Page, ids: string[]) {
  await expect
    .poll(() =>
      cards(page).evaluateAll((els) =>
        els.map((e) => e.getAttribute("data-event-id")).sort(),
      ),
    )
    .toEqual([...ids].sort());
}

test("keyboard theme switching keeps published event identities, URL, filters and cache across layouts", async ({
  page,
}) => {
  const reads = await seed(page, [
    ...fixtures,
    {
      ...fixtures[1],
      id: "private",
      code: "private",
      title: "Ngày hội chưa công khai",
      status: "draft",
    },
  ]);
  await page.goto(home);
  await expectTheme(page, "calendar");
  await expectIds(
    page,
    fixtures.map((event) => event.id),
  );
  expect(reads).toHaveLength(1);
  expect(new URL(reads[0]).searchParams.get("status")).toBe("eq.published");

  await search(page).fill("ngay hoi");
  await page.getByLabel("Tháng", { exact: true }).selectOption("9");
  await page.getByLabel("Năm", { exact: true }).selectOption("2026");
  const upcoming = page.getByRole("button", {
    name: "Sắp & đang diễn ra",
    exact: true,
  });
  await upcoming.click();
  await expect(upcoming).toHaveAttribute("aria-pressed", "true");
  const documentStart = await page.evaluate(() => performance.timeOrigin);
  const filteredUrl = page.url();
  const results = ["sach", "sinh-vien"];
  await expectIds(page, results);
  await button(page).press("Enter");
  await expect(choice(page, "calendar")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(choice(page, "calendar")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(choice(page, "scrapbook")).toBeFocused();
  await page.keyboard.press("Space");
  await expect(button(page)).toBeFocused();
  await expectTheme(page, "scrapbook");
  await expectIds(page, results);
  await expect(page).toHaveURL(filteredUrl);
  await button(page).press("Space");
  await page.keyboard.press("End");
  await expect(choice(page, "clay")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(button(page)).toBeFocused();
  await expectTheme(page, "scrapbook");
  await choose(page, "clay");
  await expectIds(page, results);
  await expect(page).toHaveURL(filteredUrl);
  expect(await page.evaluate(() => performance.timeOrigin)).toBe(documentStart);
  expect(reads).toHaveLength(1);
  expect(
    await page.evaluate(() => localStorage.getItem("hsv.public.theme")),
  ).toBe("clay");
  await page.reload();
  await expectTheme(page, "clay");
  await expectIds(page, results);
  await expect(search(page)).toHaveValue("ngay hoi");
  await expect(page.getByLabel("Tháng", { exact: true })).toHaveValue("9");
  await expect(page.getByLabel("Năm", { exact: true })).toHaveValue("2026");
  await expect(upcoming).toHaveAttribute("aria-pressed", "true");
  await choose(page, "calendar");
  await expectIds(page, results);
  await expect(page).toHaveURL(filteredUrl);
  await page.getByRole("button", { name: "Xóa bộ lọc" }).click();
  await expectIds(
    page,
    fixtures.map((event) => event.id),
  );
  await expect(page.getByText("Ngày hội chưa công khai")).toHaveCount(0);
});

test("ongoing and upcoming refinements preserve legacy links, including unrelated query parameters", async ({
  page,
}) => {
  await seed(page, fixtures, "2026-09-22T09:00:00+07:00");
  await page.goto(home + "?view=upcoming&source=guest");
  await expectIds(
    page,
    fixtures.slice(1).map(({ id }) => id),
  );
  const live = page.getByRole("group", { name: "Lọc theo thời điểm diễn ra" });
  await live.getByRole("button", { name: "Đang diễn ra", exact: true }).click();
  await expectIds(page, ["sinh-vien"]);
  await choose(page, "scrapbook");
  await expectIds(page, ["sinh-vien"]);
  await search(page).fill("cau lac bo");
  await expectIds(page, ["sinh-vien"]);
  await live.getByRole("button", { name: "Sắp diễn ra", exact: true }).click();
  await expect(cards(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Xóa từ khóa" }).click();
  await expect(search(page)).toBeFocused();
  await expectIds(
    page,
    fixtures.slice(2).map(({ id }) => id),
  );
  await choose(page, "clay");
  await expectIds(
    page,
    fixtures.slice(2).map(({ id }) => id),
  );
  await page.getByRole("button", { name: "Đã kết thúc", exact: true }).click();
  await expectIds(page, ["tan-sinh-vien"]);
  await page.getByRole("button", { name: "Xóa bộ lọc", exact: true }).click();
  await expect(page).toHaveURL(/\/hsv\/?\?source=guest$/);
  await expectIds(
    page,
    fixtures.map(({ id }) => id),
  );
});

test("bad and denied public storage recover to Calendar and still allow live changes", async ({
  page,
}) => {
  await seed(page);
  await page.addInitScript(() => {
    const key = "hsv.public.theme";
    localStorage.setItem(key, "invalid-theme");
    if (location.hash !== "#blocked") return;
    const { getItem, setItem } = Storage.prototype;
    Storage.prototype.getItem = function (name) {
      if (name === key) throw new DOMException("Denied", "SecurityError");
      return getItem.call(this, name);
    };
    Storage.prototype.setItem = function (name, value) {
      if (name === key) throw new DOMException("Denied", "SecurityError");
      return setItem.call(this, name, value);
    };
  });
  await page.goto(home);
  await expectTheme(page, "calendar");
  await choose(page, "clay");
  await page.goto(home + "#blocked");
  await page.reload();
  await expectTheme(page, "calendar");
  await choose(page, "scrapbook");
  await expect(cards(page)).toHaveCount(fixtures.length);
});

test("Vietnam week crosses New Year; a date selects spanning invitations and greetings on their creation date", async ({
  page,
}) => {
  const rows: ClubEvent[] = [
    {
      ...fixtures[0],
      starts_at: "2026-12-31T23:30:00+07:00",
      ends_at: "2027-01-01T03:00:00+07:00",
    },
    {
      ...fixtures[1],
      starts_at: null,
      ends_at: null,
      event_type: "congratulation",
      created_at: "2026-12-31T17:00:00Z",
    },
    {
      ...fixtures[2],
      starts_at: null,
      ends_at: null,
    },
  ];
  // Sunday in UTC but already Monday in Viet Nam.
  await seed(page, rows, "2026-12-27T17:30:00Z");
  await page.goto(home);
  const day = (value: string) =>
    page.locator('button[data-day="' + value + '"]');
  await expect(page.locator("button[data-day]")).toHaveCount(7);
  await expect(day("2026-12-28")).toHaveAttribute("aria-current", "date");
  await expect(day("2027-01-03")).toBeVisible();
  await expectIds(
    page,
    rows.map(({ id }) => id),
  );
  await expect(day("2027-01-01")).toHaveAccessibleName(/2 sự kiện/);
  await expect(day("2027-01-02")).toHaveAccessibleName(/0 sự kiện/);
  await day("2026-12-31").click();
  await expectIds(page, ["tan-sinh-vien"]);
  await day("2026-12-31").press("ArrowRight");
  await expect(day("2027-01-01")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(day("2027-01-01")).toHaveAttribute("aria-pressed", "true");
  await expect(page).toHaveURL(/day=2027-01-01/);
  await expectIds(page, ["tan-sinh-vien", "sinh-vien"]);
  await expect(
    cards(page).locator('a[href="/hsv/thiep-chuc/sinh-vien"]').first(),
  ).toBeVisible();
  await choose(page, "scrapbook");
  await expectIds(page, ["tan-sinh-vien", "sinh-vien"]);
  await choose(page, "calendar");
  await day("2027-01-01").click();
  await expect(page).not.toHaveURL(/day=/);
  await expectIds(
    page,
    rows.map(({ id }) => id),
  );
  await day("2027-01-02").click();
  await expect(cards(page)).toHaveCount(0);
  await expect(
    page.getByRole("heading", { name: "Không tìm thấy sự kiện" }),
  ).toBeVisible();
  const next = page.getByRole("button", { name: "Tuần sau" });
  await next.click();
  await expect(day("2027-01-04")).toBeVisible();
  await page.getByRole("button", { name: "Tuần trước" }).click();
  await expect(day("2026-12-28")).toBeVisible();
  await next.click();
  await page.getByRole("button", { name: "Hôm nay", exact: true }).click();
  await expect(day("2026-12-28")).toBeVisible();
  await page.getByLabel("Năm", { exact: true }).selectOption("2027");
  await page.getByLabel("Tháng", { exact: true }).selectOption("1");
  await expect(day("2027-01-01")).toBeVisible();
  await expect(page.getByText("Tháng 1, 2027", { exact: true })).toBeVisible();
  // The invitation started in December; month filters use the start date.
  await expectIds(page, ["sinh-vien"]);
  await page.getByLabel("Tháng", { exact: true }).selectOption("2");
  await expect(day("2027-02-01")).toBeVisible();
  await expect(page.getByText("Tháng 2, 2027", { exact: true })).toBeVisible();
  await expect(cards(page)).toHaveCount(0);
});

test("load more, missing venue and a long unbroken title survive theme changes at 320px", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 800 });
  const rows = Array.from({ length: 12 }, (_, i) => ({
    ...fixtures[0],
    id: "event-" + i,
    code: "event-" + i,
    title: i === 0 ? "Đ".repeat(240) : "Hoạt động " + i,
    venue_name: "",
    address: "",
  }));
  const reads = await seed(page, rows);
  await page.goto(home);
  await expect(cards(page)).toHaveCount(10);
  await page.getByRole("button", { name: "Xem thêm sự kiện" }).click();
  for (const theme of themes) {
    if (theme !== "calendar") await choose(page, theme);
    await expectIds(
      page,
      rows.map(({ id }) => id),
    );
    await expect(
      cards(page).getByRole("heading", { name: rows[0].title }),
    ).toBeVisible();
    const menu = page.getByRole("button", { name: "Mở menu điều hướng" });
    await menu.click();
    const nav = page.getByRole("dialog", { name: "Điều hướng chính" });
    await expect(
      nav.getByRole("link", { name: "Quản lý sự kiện" }),
    ).toHaveAttribute("href", "/hsv/admin/");
    await nav.getByRole("link", { name: "Sự kiện", exact: true }).click();
    await expect(nav).toBeHidden();
    await expect(page).toHaveURL(/#events-title$/);
    await expectTheme(page, theme);
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
  }
  expect(reads).toHaveLength(1);
});

test("switching in pending, failed and empty states retains one public query and a working retry", async ({
  page,
}) => {
  // The client retries 503 responses before the user can retry manually.
  test.setTimeout(60000);
  await designBackend(page);
  let fail = true;
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  let attempts = 0;
  await page.route(eventsUrl, async (route) => {
    attempts++;
    await wait;
    return route.fulfill(
      fail ? { status: 503, json: { message: "Lỗi mạng" } } : { json: [] },
    );
  });
  await page.goto(home);
  try {
    await expect(
      page.getByText("Đang tải dữ liệu…", { exact: true }),
    ).toBeVisible();
    await choose(page, "clay");
    await expect(
      page.getByText("Đang tải dữ liệu…", { exact: true }),
    ).toBeVisible();
    expect(attempts).toBe(1);
  } finally {
    release();
  }
  await expect(page.getByRole("alert")).toContainText("Không thể tải dữ liệu", {
    timeout: 25000,
  });
  await choose(page, "scrapbook");
  await expect(page.getByRole("alert")).toBeVisible();
  fail = false;
  await page.getByRole("button", { name: "Thử lại" }).click();
  await expect(
    page.getByRole("heading", { name: "Chưa có sự kiện công khai" }),
  ).toBeVisible();
  await choose(page, "calendar");
  await expect(
    page.getByRole("heading", { name: "Chưa có sự kiện công khai" }),
  ).toBeVisible();
});

test("the public theme never recolors the admin or an invitation opened through its event link", async ({
  page,
}) => {
  const event: ClubEvent = {
    ...designEvent,
    theme: { version: 1, primary: "#873c42" },
    default_invitation_alias: "minh-an",
  };
  await designBackend(page, { admin: true, event });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/hsv/admin/");
  const dark = page.getByRole("switch", { name: "Chế độ tối" });
  await dark.click();
  await expect(dark).toBeChecked();
  await page.getByRole("link", { name: "HSV CTUT, trang chủ" }).click();
  await expectTheme(page, "calendar");
  await choose(page, "clay");
  await expect(page.locator("[data-admin-theme]")).toHaveCount(0);
  await cards(page).getByRole("link").first().click();
  await expect(page).toHaveURL(/\/hsv\/thiep-moi\/design-fixture\/minh-an$/);
  await expect(page.locator(".cover-recipient strong")).toHaveText(
    designGuests[0].name,
  );
  await expect(scope(page)).toHaveCount(0);
  await expect(button(page)).toHaveCount(0);
  await page.getByRole("button", { name: "Mở thiệp mời" }).click();
  await expect(
    page.getByRole("heading", { name: designGuests[0].name, exact: true }),
  ).toBeFocused();
  await expect(page.locator(".invitation-content")).toHaveCSS(
    "--event-primary",
    "#873c42",
  );
  await page.goto("/hsv/admin/");
  await expect(dark).toBeChecked();
  await expect(scope(page)).toHaveCount(0);
  await page.goto(home);
  await expectTheme(page, "clay");
});

async function readyForReview(page: Page) {
  await expect(cards(page)).toHaveCount(fixtures.length);
  await page.evaluate(() => document.fonts.ready);
  if (process.env.HSV_CAPTURE_VISUALS !== "1") return;
  // Lower cards are intentionally lazy; wait for the images, not a wall-clock delay.
  for (const image of await page.locator(".public-home img:visible").all()) {
    await image.scrollIntoViewIfNeeded();
    await expect
      .poll(() => image.evaluate((img: HTMLImageElement) => img.naturalWidth))
      .toBeGreaterThan(0);
  }
  await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
}

test("public theme responsive review: keyboard controls, artwork and all nine viewport sizes", async ({
  page,
}, info) => {
  test.setTimeout(120000);
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  const mobile = info.project.name === "mobile";
  const widths = mobile ? [320, 375, 390, 430] : [768, 1024, 1280, 1440, 1920];
  await seed(page);
  await page.goto(home);
  for (const theme of themes) {
    if (theme !== "calendar") await choose(page, theme);
    await expectTheme(page, theme);
    for (const width of widths) {
      const height = mobile ? 844 : 1024;
      const device = mobile ? "mobile" : width === 768 ? "tablet" : "desktop";
      await page.setViewportSize({ width, height });
      await readyForReview(page);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - innerWidth,
      );
      expect(overflow, theme + " at " + width).toBeLessThanOrEqual(0);
      await expect(cards(page).getByRole("heading")).toHaveText(
        fixtures.map((item) => item.title),
      );
      if (![390, 768, 1440].includes(width)) continue;
      await captureVisualEvidence(page, {
        path: ".local/public-home/" + theme + "-" + device + ".png",
        animations: "disabled",
        fullPage: true,
        scale: "css",
      });
      const scan = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect.soft(scan.violations, theme + " at " + width).toEqual([]);
      if (theme !== "calendar" || width === 768) continue;
      await button(page).click();
      await expect(dialog(page)).toBeVisible();
      for (const mode of themes) {
        await expect(choice(page, mode)).toBeInViewport({ ratio: 1 });
        const preview = choice(page, mode).locator("img");
        await expect(preview).toBeVisible();
        await expect
          .poll(() =>
            preview.evaluate((img: HTMLImageElement) => img.naturalWidth),
          )
          .toBeGreaterThan(0);
      }
      await readyForReview(page);
      await captureVisualEvidence(page, {
        path: ".local/public-home/switcher-" + device + ".png",
        animations: "disabled",
        scale: "css",
      });
      const popup = await new AxeBuilder({ page })
        .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
        .analyze();
      expect.soft(popup.violations, "theme picker at " + width).toEqual([]);
      // The opposite corner is outside both desktop popover and mobile sheet.
      await page.mouse.click(5, 5);
      await expect(dialog(page)).toBeHidden();
    }
  }
  expect(errors).toEqual([]);
});

test("calendar caches uploaded art, falls back on undecodable media and never fetches a draft image", async ({
  page,
}) => {
  await seed(page, [
    { ...fixtures[0], venue_image_path: "fixture/cover.webp" },
    { ...fixtures[1], venue_image_path: "fixture/broken.png" },
    {
      ...fixtures[2],
      venue_image_path: "fixture/private.webp",
      status: "draft",
    },
  ]);
  const reads: string[] = [];
  await page.route("**/storage/v1/**", (route) => {
    const path = new URL(route.request().url()).pathname;
    reads.push(path.slice(path.lastIndexOf("/") + 1));
    return route.fulfill(
      path.endsWith("/cover.webp")
        ? { path: "public/logos/logo-hoi-192.webp", contentType: "image/webp" }
        : { body: "not a valid image", contentType: "image/png" },
    );
  });
  await page.goto(home);
  await expect(cards(page)).toHaveCount(2);
  const cover = cards(page).first().locator(".ph-venue-image");
  await cards(page).first().scrollIntoViewIfNeeded();
  await expect(cover).toBeVisible();
  await expect(cover).toHaveJSProperty("naturalWidth", 192);
  await cards(page).last().scrollIntoViewIfNeeded();
  await expect
    .poll(() => [...reads].sort())
    .toEqual(["broken.png", "cover.webp"]);
  await expect(cards(page).last().locator(".ph-venue-image")).toBeHidden();
  const fallback = cards(page).last().locator(".ph-event-media img:visible");
  await expect
    .poll(() => fallback.evaluate((img: HTMLImageElement) => img.naturalWidth))
    .toBeGreaterThan(0);
  await choose(page, "clay");
  await choose(page, "calendar");
  await expect(cover).toBeVisible();
  await expect(cover).toHaveJSProperty("naturalWidth", 192);
  expect([...reads].sort()).toEqual(["broken.png", "cover.webp"]);
});
