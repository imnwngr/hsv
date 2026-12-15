import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { designBackend } from "./redesign-fixtures";

const switcher = (page: Page) =>
  page.getByRole("switch", { name: "Chế độ tối", exact: true });

test("theme switches in place, preserves edits and never recolors invitation previews", async ({
  page,
}) => {
  await designBackend(page, { admin: true });
  await page.goto("/hsv/admin/edit/design-fixture");
  const title = page.getByRole("textbox", {
    name: "Tên sự kiện *",
    exact: true,
  });
  const scope = page.locator(".site");
  await expect(title).toBeVisible();
  await expect(scope).toHaveAttribute("data-admin-theme", "light");
  await title.fill("Tên chưa lưu");
  const preview = () =>
    page
      .locator(
        ".theme-preview-paper, .theme-preview-button, .quote-one-preview",
      )
      .evaluateAll((elements) =>
        elements.map((element) => {
          const style = getComputedStyle(element);
          return [
            style.color,
            style.backgroundColor,
            style.backgroundImage,
            style.colorScheme,
          ];
        }),
      );
  const original = await preview();
  expect(original.length).toBeGreaterThanOrEqual(2);
  await switcher(page).press("Space");
  await expect(switcher(page)).toBeChecked();
  await expect(scope).toHaveAttribute("data-admin-theme", "dark");
  await expect(title).toHaveValue("Tên chưa lưu");
  await expect(page.locator(".dirty-save-bar")).toBeVisible();
  expect(await preview()).toEqual(original);
  expect(
    await page.evaluate(() => localStorage.getItem("hsv.admin.theme:admin")),
  ).toBe("dark");
});

test("account disclosure, drawer and active links work via keyboard with dark mode persisted", async ({
  page,
}) => {
  await designBackend(page, { admin: true });
  await page.goto("/hsv/admin/guests");
  await switcher(page).click();
  await page.reload();
  await expect(switcher(page)).toBeChecked();
  const account = page.getByRole("button", { name: /^Tài khoản(?:\s|$)/ });
  const logout = page.getByRole("button", { name: "Đăng xuất", exact: true });
  await account.press("Enter");
  await expect(logout).toBeVisible();
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await expect(logout).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(logout).toBeHidden();
  await expect(account).toBeFocused();
  await account.click();
  await page
    .getByRole("heading", { name: "Danh bạ khách mời", exact: true })
    .click({ position: { x: 2, y: 4 } });
  await expect(logout).toBeHidden();
  const drawer = page.getByRole("button", { name: "Điều hướng", exact: true });
  if (await drawer.isVisible()) {
    await drawer.click();
    await page.keyboard.press("Escape");
    await expect(drawer).toBeFocused();
    await drawer.press("Enter");
  }
  const nav = page.getByRole("navigation", { name: "Quản trị", exact: true });
  await expect(nav.getByRole("link", { name: "Danh bạ" })).toHaveAttribute(
    "aria-current",
    "page",
  );
  await nav.getByRole("link", { name: "Phân quyền" }).press("Enter");
  await expect(
    page.getByRole("heading", { name: "Quản lý vai trò" }),
  ).toBeVisible();
  await expect(switcher(page)).toBeChecked();
  const { violations } = await new AxeBuilder({ page })
    .include(".admin-topbar")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(violations).toEqual([]);
});

test("public routes, legacy invitation aliases and projected QR remain outside the theme boundary", async ({
  page,
}) => {
  await designBackend(page, { admin: true });
  await page.goto("/hsv/admin/login");
  await switcher(page).click();
  await expect(switcher(page)).toBeChecked();
  for (const route of [
    "thiep-moi/design-fixture/minh-an",
    "administrator/minh-an",
    "admin/minh-an",
    "auth/minh-an",
  ]) {
    await page.goto("/hsv/" + route);
    await expect(
      page.getByRole("button", { name: "Mở thiệp mời" }),
    ).toBeVisible();
    await expect(page.locator("[data-admin-theme]")).toHaveCount(0);
  }
  await page.goto("/hsv/admin/attendance/design-fixture/display");
  await expect(page.locator(".attendance-display")).toBeVisible();
  await expect(page.locator("[data-admin-theme]")).toHaveCount(0);
  await page.goto("/hsv/ADMIN/guests");
  await expect(switcher(page)).toBeChecked();
});

test("invalid and blocked theme storage fall back safely without losing live toggles", async ({
  page,
}) => {
  await designBackend(page);
  await page.addInitScript(() => {
    localStorage.setItem("hsv.admin.theme", "invalid");
    if (location.hash !== "#blocked") return;
    const { getItem, setItem } = Storage.prototype;
    Storage.prototype.getItem = function (key) {
      if (key.startsWith("hsv.admin.theme"))
        throw new DOMException("Denied", "SecurityError");
      return getItem.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (key.startsWith("hsv.admin.theme"))
        throw new DOMException("Denied", "SecurityError");
      return setItem.call(this, key, value);
    };
  });
  await page.goto("/hsv/admin/login");
  await expect(switcher(page)).toHaveAttribute("aria-checked", "false");
  await page.goto("/hsv/admin/login#blocked");
  await page.reload();
  await expect(switcher(page)).toHaveAttribute("aria-checked", "false");
  await page.getByLabel("Email").fill("me@example.invalid");
  await switcher(page).click();
  await expect(switcher(page)).toBeChecked();
  await expect(page.getByLabel("Email")).toHaveValue("me@example.invalid");
  await switcher(page).click();
  await expect(switcher(page)).not.toBeChecked();
});
