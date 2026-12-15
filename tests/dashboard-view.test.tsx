import { act, render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useDashboardView } from "../src/features/events/dashboard/useDashboardView";
import { ViewModeSwitcher } from "../src/features/events/dashboard/ViewModeSwitcher";
import type { StaffEvent } from "../src/features/events/staffEvents";

vi.mock("../src/features/admin/Auth", () => ({
  useAuth: () => ({ session: { user: { id: "account-a" } } }),
}));

const key = "hsv.admin.viewMode:account-a";
const events: StaffEvent[] = ["one", "two", "three"].map((id) => ({
  id,
  code: id,
  title: id,
  status: "published",
  starts_at: null,
  ends_at: null,
  event_type: "invitation",
  methods: { self_checkin: false, staff_verified: true },
  staff_state: "open",
}));

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("admin event presentation", () => {
  it("ignores invalid or other accounts' preferences and remembers only the layout", () => {
    const otherKey = "hsv.admin.viewMode:account-b";
    localStorage.setItem(otherKey, "split");
    localStorage.setItem(key, "published");
    const first = renderHook(() => useDashboardView(events));
    expect(first.result.current.mode).toBe("grid");
    act(() => first.result.current.changeMode("list"));
    expect(localStorage.getItem(key)).toBe("list");
    expect(localStorage.getItem(otherKey)).toBe("split");
    first.unmount();
    expect(renderHook(() => useDashboardView(events)).result.current.mode).toBe(
      "list",
    );
  });

  it("keeps working in memory when browser storage is unavailable", () => {
    const blocked = () => {
      throw new DOMException("Blocked", "SecurityError");
    };
    vi.stubGlobal("localStorage", { getItem: blocked, setItem: blocked });
    const { result } = renderHook(() => useDashboardView(events));
    expect(result.current.mode).toBe("grid");
    act(() => result.current.changeMode("split"));
    expect(result.current.mode).toBe("split");
    expect(result.current.selectedId).toBe("one");
  });

  it("follows event identity across layouts and promotes a neighboring row after removal", () => {
    const { result, rerender } = renderHook(useDashboardView, {
      initialProps: events,
    });
    expect(result.current.selectedId).toBe("");
    act(() => result.current.changeMode("split"));
    expect(result.current.selectedId).toBe("one");
    act(() => result.current.selectEvent("two"));
    act(() => result.current.changeMode("grid"));
    rerender([events[1], events[2], events[0]]);
    act(() => result.current.changeMode("split"));
    expect(result.current.selectedId).toBe("two");
    rerender([events[2], events[0]]);
    expect(result.current.selectedId).toBe("three");
    act(() => result.current.selectEvent("one"));
    rerender([events[2]]);
    expect(result.current.selectedId).toBe("three");
    rerender([]);
    expect(result.current.selectedId).toBe("");
  });

  it("uses a single tab stop and moves focus with the active view", async () => {
    function Toolbar() {
      const { mode, changeMode } = useDashboardView(events);
      return <ViewModeSwitcher mode={mode} onChange={changeMode} />;
    }
    const user = userEvent.setup();
    render(<Toolbar />);
    const grid = screen.getByRole("button", { name: "Dạng lưới" });
    const split = screen.getByRole("button", { name: "Danh sách và chi tiết" });
    const list = screen.getByRole("button", { name: "Dạng danh sách" });
    await user.tab();
    expect(grid).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(split).toHaveFocus();
    expect(split).toHaveAttribute("aria-pressed", "true");
    expect(grid.tabIndex).toBe(-1);
    expect(list.tabIndex).toBe(-1);
    await user.keyboard("{End}");
    expect(list).toHaveFocus();
    await user.keyboard("{Home}");
    expect(grid).toHaveFocus();
    await user.keyboard("{ArrowLeft}");
    expect(list).toHaveFocus();
    expect(localStorage.getItem(key)).toBe("list");
  });
});
