import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { EventSplitView } from "../src/features/events/dashboard/EventSplitView";
import { EventMutationsProvider } from "../src/features/events/dashboard/EventMutations";
import type { ClubEvent } from "../src/types/domain";
import type { DashboardEvent } from "../src/features/events/staffEvents";

const rig = vi.hoisted(() => ({ role: "admin", db: vi.fn() }));
vi.mock("../src/features/admin/Auth", () => ({
  useAdminRole: () => rig.role,
  useAdminLifetime: () => ({ current: true }),
  useAuth: () => ({ session: { user: { id: "split-test" } } }),
}));
vi.mock("../src/lib/supabase", () => ({ db: rig.db }));

const invitation: ClubEvent = {
  id: "event-1",
  code: "invite",
  title: "Sự kiện thử",
  status: "published",
  event_type: "invitation",
  description: "Mô tả kiểm thử",
  starts_at: "2026-04-10T16:30:00Z",
  ends_at: "2026-04-10T18:30:00Z",
  venue_name: "Hội trường mẫu",
  address: "Địa chỉ kiểm thử",
  directions: "",
  latitude: null,
  longitude: null,
  place_id: "",
  maps_url: "",
  created_at: "2026-03-20T01:00:00Z",
  updated_at: "2026-03-20T01:00:00Z",
};
const greeting: ClubEvent = {
  ...invitation,
  id: "event-2",
  code: "greeting",
  title: "Thiệp kiểm thử",
  event_type: "congratulation",
  venue_image_path: "unused/image",
};

function Split({ events }: { events: DashboardEvent[] }) {
  const [selectedId, onSelect] = useState(events[0].id);
  return (
    <EventSplitView
      events={events}
      selectedId={selectedId}
      onSelect={onSelect}
    />
  );
}

function show(events: DashboardEvent[]) {
  render(
    <MemoryRouter>
      <QueryClientProvider client={new QueryClient()}>
        <EventMutationsProvider>
          <Split events={events} />
        </EventMutationsProvider>
      </QueryClientProvider>
    </MemoryRouter>,
  );
}

afterEach(() => {
  rig.role = "admin";
  rig.db.mockClear();
  vi.unstubAllGlobals();
});

const detail = () => screen.getByRole("region", { name: "Chi tiết sự kiện" });

it("renders rich descriptions as plain text and shows both local dates across midnight", () => {
  show([
    {
      ...invitation,
      description_rich: {
        type: "doc",
        content: [
          {
            type: "heading",
            attrs: { level: 1 },
            content: [{ type: "text", text: "Chương trình" }],
          },
          {
            type: "paragraph",
            content: [
              { type: "text", text: "Nội" },
              { type: "text", text: " dung", marks: [{ type: "bold" }] },
            ],
          },
        ],
      },
    },
  ]);
  expect(detail()).toHaveTextContent("10/04/2026 · 23:30 – 11/04/2026 · 01:30");
  expect(detail()).toHaveTextContent("Chương trình Nội dung");
  expect(detail().querySelector("h1")).toBeNull();
  expect(detail()).not.toHaveTextContent(invitation.description);
});

it("preserves keyboard selection, focus and page position on narrow back navigation", async () => {
  vi.stubGlobal("matchMedia", () => ({
    matches: true,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  }));
  const scroll = vi.fn();
  vi.stubGlobal("scrollTo", scroll);
  vi.stubGlobal("scrollY", 643);
  const user = userEvent.setup();
  show([invitation, greeting]);
  expect(screen.queryByRole("region", { name: "Chi tiết sự kiện" })).toBeNull();
  const button = () =>
    screen.getByRole("button", { name: "Xem chi tiết Thiệp kiểm thử" });
  button().focus();
  await user.keyboard("{Enter}");
  const back = within(detail()).getByRole("button", {
    name: "Quay lại danh sách",
  });
  expect(back).toHaveFocus();
  expect(detail()).toHaveTextContent("Ngày tạo");
  expect(detail()).toHaveTextContent("20/03/2026");
  expect(detail()).not.toHaveTextContent("10/04/2026");
  expect(detail()).not.toHaveTextContent(invitation.venue_name);
  expect(rig.db).not.toHaveBeenCalled();
  await user.keyboard("{Enter}");
  expect(button()).toHaveFocus();
  expect(button()).toHaveAttribute("aria-pressed", "true");
  expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ top: 643 }));
});

it("never expands the staff projection with content or venue media", () => {
  rig.role = "staff";
  show([
    {
      ...invitation,
      event_type: "invitation",
      status: "published",
      duplicated_from_id: undefined,
      methods: { self_checkin: false, staff_verified: true },
      staff_state: "open",
      venue_image_path: "restricted/image",
    },
  ]);
  expect(detail()).not.toHaveTextContent(invitation.description);
  expect(detail()).not.toHaveTextContent(invitation.venue_name);
  expect(detail()).not.toHaveTextContent(invitation.address);
  expect(within(detail()).getByRole("switch")).toBeDisabled();
  expect(
    within(detail()).getByRole("button", { name: "Chỉnh sửa" }),
  ).toBeDisabled();
  expect(detail().querySelector('a[href$="/scan"]')).not.toBeNull();
  expect(rig.db).not.toHaveBeenCalled();
});
