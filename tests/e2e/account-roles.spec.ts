import { test, expect, type Page } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";
import { mkdir } from "node:fs/promises";
import { designBackend, managementCapabilities } from "./redesign-fixtures";
type Role = "admin" | "editor" | "staff";
async function fixture(page: Page, actor: Role = "admin", staffReady = true) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await designBackend(page, { admin: true });
  const rows = [
    {
      user_id: "admin",
      email: "admin@fixture.invalid",
      role: "admin" as Role,
      status: "confirmed",
    },
    {
      user_id: "other",
      email: "other-admin@fixture.invalid",
      role: "admin" as Role,
      status: "confirmed",
    },
    {
      user_id: "editor",
      email: "editor@fixture.invalid",
      role: "editor" as Role,
      status: "confirmed",
    },
    {
      user_id: "staff",
      email: "staff@fixture.invalid",
      role: "staff" as Role,
      status: "invited",
    },
  ];
  const control = {
    rows,
    actor,
    fail: "",
    calls: [] as Record<string, unknown>[],
    recovery: [] as { email: string; state: string; requested_role: Role }[],
  };
  await page.route("**/rest/v1/rpc/effective_role", (r) =>
    r.fulfill({ json: control.actor }),
  );
  await page.route("**/rest/v1/rpc/role_directory", (r) =>
    r.fulfill({ json: rows }),
  );
  await page.route("**/rest/v1/rpc/account_add_recovery", (r) =>
    r.fulfill({ json: control.recovery }),
  );
  await page.route("**/functions/v1/manage-editors", async (r) => {
    const body = r.request().postDataJSON();
    if (body.action === "capabilities")
      return r.fulfill({
        json: { ...managementCapabilities, staff: staffReady },
      });
    control.calls.push(body);
    if (control.fail)
      return r.fulfill({ status: 409, json: { code: control.fail } });
    if (body.action === "add") {
      rows.push({
        user_id: "new",
        email: body.email,
        role: body.role,
        status: "invited",
      });
      control.recovery = [];
    } else {
      const target = rows.find((x) => x.user_id === body.user_id)!;
      if (body.action === "set_role") {
        target.role = body.role;
        if (target.user_id === "admin") control.actor = body.role;
      } else rows.splice(rows.indexOf(target), 1);
    }
    return r.fulfill({
      json: {
        ok: true,
        state: body.action === "add" ? "granted" : "updated",
        account_status: "invited",
        role: body.role,
      },
    });
  });
  await page.goto("/hsv/admin/roles");
  await expect(
    page.getByRole("heading", { name: "Quản lý vai trò" }),
  ).toBeVisible();
  return control;
}
const row = (page: Page, email: string) =>
  page
    .locator(".role-row")
    .filter({ has: page.getByText(email, { exact: true }) });
async function expectReadOnly(page: Page) {
  const add = page.getByRole("button", { name: "Thêm tài khoản" });
  await expect(add).toBeVisible();
  await expect(add).toBeDisabled();
  await row(page, "editor@fixture.invalid").click();
  const panel = page.getByRole("dialog");
  await expect(panel.getByRole("note")).toContainText("Chỉ Admin");
  await expect(panel.getByRole("radio")).toHaveCount(3);
  for (const radio of await panel.getByRole("radio").all())
    await expect(radio).toBeDisabled();
  await expect(panel.getByRole("button", { name: "Lưu" })).toBeDisabled();
  await expect(
    panel.getByRole("button", { name: "Thu hồi quyền" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
}
async function review(page: Page, email: string, next: string) {
  await row(page, email).click();
  const panel = page.getByRole("dialog");
  await panel.getByRole("radio", { name: next, exact: true }).check();
  await panel.getByRole("button", { name: "Lưu" }).click();
  await expect(panel).toHaveAccessibleName(`Đổi vai trò thành ${next}?`);
  await expect(page.locator("dialog[open]")).toHaveCount(1);
}
async function shot(page: Page, name: string) {
  await mkdir(".local/account-roles", { recursive: true });
  await page.screenshot({
    path: `.local/account-roles/${name}.png`,
    animations: "disabled",
  });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
}
test("account roles promote and demote, preserve failed confirmation, and refuse last Admin", async ({
  page,
}, info) => {
  const c = await fixture(page);
  const editor = row(page, "editor@fixture.invalid");
  await review(page, "editor@fixture.invalid", "Admin");
  await page.getByRole("button", { name: "Hủy", exact: true }).click();
  expect(c.calls).toHaveLength(0);
  await expect(page.getByRole("radio", { name: "Admin" })).toBeChecked();
  await page.getByRole("button", { name: "Lưu" }).click();
  await page.getByRole("button", { name: "Xác nhận", exact: true }).click();
  await expect(editor.locator(".role-badge")).toHaveText("Admin");
  expect(c.calls[0]).toMatchObject({
    action: "set_role",
    expected_role: "editor",
    role: "admin",
  });
  await review(page, "other-admin@fixture.invalid", "Editor");
  await page.getByRole("button", { name: "Xác nhận", exact: true }).click();
  await expect(
    row(page, "other-admin@fixture.invalid").locator(".role-badge"),
  ).toHaveText("Editor");
  c.fail = "last_admin";
  await review(page, "admin@fixture.invalid", "Editor");
  await page.getByRole("button", { name: "Xác nhận", exact: true }).click();
  await expect(
    page.getByText(/Cần giữ ít nhất một Admin hoạt động/),
  ).toBeVisible();
  await expect(page.getByRole("dialog")).toBeVisible();
  await shot(page, `last-admin-${info.project.name}`);
  c.fail = "";
  await page.getByRole("button", { name: "Xác nhận", exact: true }).click();
  await expect(page.getByText("Danh sách chỉ đọc.")).toBeVisible();
  await expectReadOnly(page);
});
for (const [role, label] of [
  ["admin", "Admin"],
  ["staff", "Staff"],
] as const) {
  test(`account roles add ${label} immediately, retain selection on retry and recover with original role`, async ({
    page,
  }, info) => {
    const c = await fixture(page);
    await page.getByRole("button", { name: "Thêm tài khoản" }).click();
    const dialog = page.getByRole("dialog");
    await dialog
      .getByLabel("Email", { exact: true })
      .fill(`new-${role}@fixture.invalid`);
    await dialog.getByLabel("Vai trò", { exact: true }).selectOption(role);
    c.fail = "grant_failed";
    await dialog
      .getByRole("button", { name: `Thêm ${label}`, exact: true })
      .click();
    await expect(dialog.getByText(/Chưa cấp được quyền đã chọn/)).toBeVisible();
    await expect(dialog.getByLabel("Vai trò", { exact: true })).toHaveValue(
      role,
    );
    c.fail = "";
    await dialog
      .getByRole("button", { name: "Kiểm tra và khôi phục", exact: true })
      .click();
    await expect(dialog.getByText(`Đã cấp quyền ${label}`)).toBeVisible();
    expect(c.calls[0].request_id).toEqual(expect.any(String));
    expect(c.calls[0].request_id).toBe(c.calls[1].request_id);
    expect(c.calls[1].role).toBe(role);
    await shot(page, `add-${role}-success-${info.project.name}`);
    await dialog.getByRole("button", { name: "Đóng", exact: true }).click();
    await expect(row(page, `new-${role}@fixture.invalid`)).toContainText(label);
    c.recovery = [
      {
        email: `pending-${role}@fixture.invalid`,
        state: "grant_failed",
        requested_role: role,
      },
    ];
    await page.reload();
    await page
      .getByRole("button", { name: "Kiểm tra và khôi phục", exact: true })
      .click();
    await expect(dialog.getByLabel("Vai trò", { exact: true })).toHaveValue(
      role,
    );
    await expect(dialog.getByLabel("Email", { exact: true })).toHaveValue(
      `pending-${role}@fixture.invalid`,
    );
  });
}
test("account roles Editor remains read-only including its own row", async ({
  page,
}) => {
  const c = await fixture(page, "editor");
  await expect(page.getByText("Danh sách chỉ đọc.")).toBeVisible();
  await expectReadOnly(page);
  expect(c.calls).toHaveLength(0);
});
test("account roles drawer: keyboard navigation, cancel both steps and restore focus without a write", async ({
  page,
}) => {
  const c = await fixture(page);
  const account = row(page, "editor@fixture.invalid");
  await expect(page.locator(".role-list button")).toHaveCount(4);
  await account.focus();
  await page.keyboard.press("Enter");
  const panel = page.getByRole("dialog");
  const editor = panel.getByRole("radio", { name: "Editor" });
  const staff = panel.getByRole("radio", { name: "Staff" });
  await expect(editor).toBeChecked();
  await expect(editor).toBeFocused();
  await expect(panel.getByRole("button", { name: "Lưu" })).toBeDisabled();
  await page.keyboard.press("ArrowDown");
  await expect(staff).toBeChecked();
  await panel.getByRole("button", { name: "Lưu" }).click();
  await expect(panel.getByRole("button", { name: "Hủy" })).toBeFocused();
  await expect(panel).toContainText("Staff Verified");
  await page.keyboard.press("Escape");
  await expect(staff).toBeFocused();
  await panel.getByRole("button", { name: "Thu hồi quyền" }).click();
  await expect(panel).toHaveAccessibleName("Thu hồi quyền Editor?");
  await expect(panel).toContainText("Tài khoản đăng nhập vẫn được giữ");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(account).toBeFocused();
  await account.click();
  await expect(editor).toBeChecked();
  await panel.getByRole("button", { name: "Đóng", exact: true }).click();
  expect(c.calls).toEqual([]);
});

test("account roles: Staff capability is required in both directions and for Staff revocation", async ({
  page,
}) => {
  const c = await fixture(page, "admin", false);
  const panel = page.getByRole("dialog");
  await row(page, "editor@fixture.invalid").click();
  await expect(panel.getByRole("radio", { name: "Staff" })).toBeDisabled();
  await expect(panel.getByRole("radio", { name: "Admin" })).toBeEnabled();
  await expect(
    panel.getByRole("button", { name: "Thu hồi quyền" }),
  ).toBeEnabled();
  await page.keyboard.press("Escape");
  await row(page, "staff@fixture.invalid").click();
  await expect(panel.getByRole("note")).toContainText("hỗ trợ Staff");
  for (const radio of await panel.getByRole("radio").all())
    await expect(radio).toBeDisabled();
  await expect(
    panel.getByRole("button", { name: "Thu hồi quyền" }),
  ).toBeDisabled();
  expect(c.calls).toEqual([]);
});

test("account roles: Staff change submits only after confirmation and stays locked while pending", async ({
  page,
}) => {
  const c = await fixture(page);
  await review(page, "editor@fixture.invalid", "Staff");
  expect(c.calls).toEqual([]);
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/functions/v1/manage-editors", async (route) => {
    if (route.request().postDataJSON().action === "set_role") await wait;
    return route.fallback();
  });
  const panel = page.getByRole("dialog");
  try {
    await panel.getByRole("button", { name: "Xác nhận" }).click();
    await expect(
      panel.getByRole("button", { name: "Đang xử lý…" }),
    ).toBeDisabled();
    await expect(panel.getByRole("button", { name: "Hủy" })).toBeDisabled();
    await page.keyboard.press("Escape");
    await expect(panel).toBeVisible();
  } finally {
    release();
  }
  await expect(panel).toHaveCount(0);
  expect(c.calls).toEqual([
    {
      action: "set_role",
      user_id: "editor",
      role: "staff",
      expected_role: "editor",
    },
  ]);
  await expect(
    row(page, "editor@fixture.invalid").locator(".role-badge"),
  ).toHaveText("Staff");
});

test("account roles: stale confirmation cannot overwrite a role changed elsewhere", async ({
  page,
}) => {
  const c = await fixture(page);
  await review(page, "editor@fixture.invalid", "Admin");
  c.rows.find((r) => r.user_id === "editor")!.role = "staff";
  c.fail = "role_changed";
  const panel = page.getByRole("dialog");
  await panel.getByRole("button", { name: "Xác nhận" }).click();
  await expect(panel.getByRole("alert")).toContainText("Quyền đã thay đổi");
  await expect(panel.getByRole("button", { name: "Xác nhận" })).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(
    panel.getByRole("button", { name: "Thu hồi quyền" }),
  ).toBeDisabled();
  await page.keyboard.press("Escape");
  await expect(
    row(page, "editor@fixture.invalid").locator(".role-badge"),
  ).toHaveText("Staff");
  expect(c.calls).toHaveLength(1);
});

test("account roles: short sheet scrolls without covering actions or losing the account", async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 420 });
  const c = await fixture(page);
  const longEmail = "dai-dien-sinh-vien.".repeat(3) + "01@fixture.invalid";
  c.rows[2].email = longEmail;
  await page.reload();
  const entry = row(page, longEmail);
  await entry.click();
  const panel = page.getByRole("dialog");
  await expect(panel).toHaveCSS("animation-name", "none");
  await expect(panel).toHaveCSS("position", "fixed");
  await expect(panel).toHaveAccessibleDescription(longEmail);
  const body = panel.locator(".role-drawer-body");
  expect(
    await body.evaluate(
      (el) =>
        el.scrollHeight > el.clientHeight && el.scrollWidth <= el.clientWidth,
    ),
  ).toBe(true);
  const revoke = panel.getByRole("button", { name: "Thu hồi quyền" });
  await revoke.scrollIntoViewIfNeeded();
  await expect(revoke).toBeInViewport({ ratio: 0.99 });
  await expect(panel.getByRole("button", { name: "Lưu" })).toBeInViewport({
    ratio: 0.99,
  });
  await revoke.click();
  await expect(panel).toHaveAccessibleName("Thu hồi quyền Editor?");
  await expect(panel.getByRole("button", { name: "Xác nhận" })).toBeInViewport({
    ratio: 0.99,
  });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(entry).toBeFocused();
  expect(c.calls).toHaveLength(0);
});

test("account roles controls and add dialog fit mobile through desktop", async ({
  page,
}, info) => {
  test.skip(info.project.name !== "desktop", "Viewport matrix runs once.");
  await fixture(page);
  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 850 });
    await page.mouse.move(1, 1);
    await page.getByRole("heading", { name: "Quản lý vai trò" }).click();
    await page.evaluate(() => window.scrollTo(0, 0));
    await shot(page, `directory-${width}`);
    await row(page, "editor@fixture.invalid").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    const bounds = await dialog.boundingBox();
    expect(bounds).not.toBeNull();
    expect(Math.abs(bounds!.x + bounds!.width - width)).toBeLessThan(1);
    if (width <= 600) {
      expect(bounds!.width).toBe(width);
      expect(Math.abs(bounds!.y + bounds!.height - 850)).toBeLessThan(1);
    } else {
      expect(bounds!.x).toBeGreaterThan(0);
      expect(bounds!.height).toBe(850);
    }
    await dialog.getByRole("radio", { name: "Staff" }).check();
    await expect(dialog.getByRole("button", { name: "Lưu" })).toBeInViewport();
    await shot(page, `drawer-${width}`);
    expect(
      (await new AxeBuilder({ page }).include("dialog[open]").analyze())
        .violations,
    ).toEqual([]);
    await page.keyboard.press("Escape");
    await page.getByRole("button", { name: "Thêm tài khoản" }).click();
    await dialog.getByLabel("Vai trò", { exact: true }).selectOption("admin");
    await shot(page, `add-admin-${width}`);
    expect(
      (await new AxeBuilder({ page }).include("dialog[open]").analyze())
        .violations,
    ).toEqual([]);
    await page.keyboard.press("Escape");
    await expect(
      page.getByRole("button", { name: "Thêm tài khoản" }),
    ).toBeFocused();
  }
});
