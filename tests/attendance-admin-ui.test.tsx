import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom";
import type { Role } from "../src/features/admin/permissions";
import {
  AdminGuard,
  AuthProvider,
  PermissionGuard,
  useAdminLifetime,
  useAdminRole,
} from "../src/features/admin/Auth";

const auth = vi.hoisted(() => ({
  subscribe: vi.fn(),
  rpc: vi.fn(),
}));
vi.mock("../src/lib/supabase", () => ({
  supabase: { auth: { onAuthStateChange: auth.subscribe } },
  db: () => ({ rpc: auth.rpc }),
  errorMessage: (e: Error) => e.message,
}));
vi.mock("../src/components/AdminShell", async () => {
  const { Outlet } = await import("react-router-dom");
  return { AdminShell: Outlet };
});

const scanner = "/admin/attendance/fixture/scan";
const denied = "Bạn không có quyền thực hiện thao tác này";
function Login() {
  const { state } = useLocation();
  return <p>Đăng nhập lại: {state?.from}</p>;
}

function mountWorkspace(initial: Role | null, url = scanner) {
  const cache = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  let role: Role | null = initial;
  let notify: (event: string, session: unknown) => void;
  const session = (id: string) => ({
    user: { id },
    expires_at: Math.floor(Date.now() / 1000) + 3600,
  });
  auth.subscribe.mockImplementation((callback) => {
    notify = callback;
    notify("INITIAL_SESSION", session("user-a"));
    return { data: { subscription: { unsubscribe: vi.fn() } } };
  });
  auth.rpc.mockImplementation((name: string) => {
    expect(name).toBe("effective_role");
    return {
      abortSignal: async () => ({ status: 200, data: role, error: null }),
    };
  });
  const mounted = vi.fn();
  let delayedReply: (() => void) | undefined;
  function ProtectedPage() {
    const account = useAdminRole();
    const active = useAdminLifetime();
    mounted(account);
    delayedReply = () => {
      if (active.current)
        cache.setQueryData(["attendance-history", "fixture"], "late");
    };
    return <p>Đã mở: {account}</p>;
  }
  render(
    <QueryClientProvider client={cache}>
      <AuthProvider>
        <MemoryRouter initialEntries={[url]}>
          <Routes>
            <Route element={<AdminGuard />}>
              <Route element={<PermissionGuard action="scan" />}>
                <Route
                  path="/admin/attendance/:eventCode/scan"
                  element={<ProtectedPage />}
                />
              </Route>
              <Route element={<PermissionGuard action="edit" />}>
                <Route
                  path="/admin/attendance/:eventCode"
                  element={<ProtectedPage />}
                />
              </Route>
            </Route>
            <Route path="/admin/login" element={<Login />} />
          </Routes>
        </MemoryRouter>
      </AuthProvider>
    </QueryClientProvider>,
  );
  return {
    cache,
    mounted,
    changeRole: async (next: Role | null) => {
      role = next;
      await act(async () => {
        await cache.invalidateQueries({ queryKey: ["admin"] });
      });
    },
    reply: () => delayedReply,
    switchUser: (id: string | null) =>
      act(() =>
        notify(id ? "SIGNED_IN" : "SIGNED_OUT", id ? session(id) : null),
      ),
  };
}

afterEach(() => vi.clearAllMocks());

describe("live workspace boundary", () => {
  it.each([
    ["staff", "/admin/attendance/fixture"],
    ["editor", scanner],
  ] as const)("never mounts a forbidden page for %s", async (role, path) => {
    const app = mountWorkspace(role, path);
    expect(await screen.findByText(denied)).toBeVisible();
    expect(app.mounted).not.toHaveBeenCalled();
    expect(auth.rpc).toHaveBeenCalledExactlyOnceWith("effective_role");
  });
  it("detaches the scanner, removes old data and ignores a late callback after a role change", async () => {
    const app = mountWorkspace("staff");
    expect(await screen.findByText("Đã mở: staff")).toBeVisible();
    const reply = app.reply()!;
    app.cache.setQueryData(["attendance-history", "fixture"], "temporary");
    await app.changeRole("editor");
    expect(await screen.findByText(denied)).toBeVisible();
    reply();
    expect(
      app.cache.getQueryData(["attendance-history", "fixture"]),
    ).toBeUndefined();
    await app.changeRole("admin");
    expect(await screen.findByText("Đã mở: admin")).toBeVisible();
    await app.changeRole(null);
    expect(
      await screen.findByText("Tài khoản chưa có quyền quản trị"),
    ).toBeVisible();
    expect(screen.queryByText("Đã mở: admin")).not.toBeInTheDocument();
  });
  it("clears result data when an editor becomes staff", async () => {
    const app = mountWorkspace("editor", "/admin/attendance/fixture");
    expect(await screen.findByText("Đã mở: editor")).toBeVisible();
    app.cache.setQueryData(["attendance-results", "fixture"], ["temporary"]);
    await app.changeRole("staff");
    expect(await screen.findByText(denied)).toBeVisible();
    expect(
      app.cache.getQueryData(["attendance-results", "fixture"]),
    ).toBeUndefined();
  });
  it("isolates two identities with the same role and preserves only the scanner path at logout", async () => {
    const app = mountWorkspace("staff");
    await screen.findByText("Đã mở: staff");
    const reply = app.reply()!;
    app.cache.setQueryData(["staff-events"], ["temporary"]);
    app.switchUser("user-b");
    await waitFor(() => expect(auth.rpc).toHaveBeenCalledTimes(2));
    await screen.findByText("Đã mở: staff");
    reply();
    expect(app.cache.getQueryData(["staff-events"])).toBeUndefined();
    expect(
      app.cache.getQueryData(["attendance-history", "fixture"]),
    ).toBeUndefined();
    app.switchUser(null);
    expect(await screen.findByText(`Đăng nhập lại: ${scanner}`)).toBeVisible();
  });
});
