import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Routes, Route } from "react-router-dom";
import StaffScanner from "../src/features/attendance/StaffScanner";
import { encodeQr } from "../src/features/attendance/qr";
import { attendanceErrorMessage } from "../src/features/attendance/attendanceErrors";

// Real camera loop, image decoder, request/response adapters and React route.
// No physical camera, Supabase client, student records or live events.
const rig = vi.hoisted(() => ({
  rpc: vi.fn(),
  actor: "staff-1",
}));
vi.mock("../src/features/admin/Auth", () => ({
  useAuth: () => ({ session: rig.actor ? { user: { id: rig.actor } } : null }),
}));
vi.mock("../src/lib/supabase", () => ({
  db: () => ({
    rpc: (name: string, body: Record<string, unknown>) => ({
      abortSignal: async (signal: AbortSignal) => ({
        data: await rig.rpc(name, body, signal),
        status: 200,
        error: null,
      }),
    }),
  }),
}));

const now = Date.parse("2027-01-14T16:59:50Z");
const stamp = (offset = 0) => new Date(now + offset).toISOString();
const qr = "HSVS:" + "a1".repeat(32);
const person = {
  ok: true,
  pending_id: "fixture-a",
  preview_id: "preview-a",
  revision: 7,
  full_name: "Người kiểm thử A",
  student_id: "00123",
  server_time: stamp(),
  expires_at: stamp(20000),
};
const receipt = {
  ok: true,
  verified_count: 9,
  verified_at: stamp(5500),
  replayed: false,
};
function openGate() {
  return {
    ok: true,
    code: "event-a",
    title: "Sự kiện thử A",
    verified_count: 8,
    staff_state: "open",
    server_time: stamp(),
    staff_verification: { starts_at: stamp(-30000), ends_at: stamp(60000) },
  };
}

function pixels(token: string | null) {
  const size = 205;
  const data = new Uint8ClampedArray(size * size * 4).fill(255);
  if (token) {
    const matrix = encodeQr(token);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        if (matrix[Math.floor(y / 5) - 4]?.[Math.floor(x / 5) - 4])
          data.fill(0, (y * size + x) * 4, (y * size + x) * 4 + 3);
      }
    }
  }
  return { width: size, height: size, data };
}

const camera = vi.fn();
const stop = vi.fn();
const preview = vi.fn();
const confirm = vi.fn();
const gate = vi.fn();
let frame: string | null;
let online = true;
let hidden = false;
const originalMedia = Object.getOwnPropertyDescriptor(
  navigator,
  "mediaDevices",
);

beforeEach(() => {
  vi.useFakeTimers();
  rig.actor = "staff-1";
  online = true;
  hidden = false;
  frame = qr;
  const track = { stop: stop.mockReset() };
  camera.mockReset().mockResolvedValue({
    getVideoTracks: () => [track],
    getTracks: () => [track],
  });
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: camera },
  });
  vi.spyOn(navigator, "onLine", "get").mockImplementation(() => online);
  vi.spyOn(document, "hidden", "get").mockImplementation(() => hidden);
  vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "videoWidth", "get").mockReturnValue(
    205,
  );
  vi.spyOn(HTMLVideoElement.prototype, "videoHeight", "get").mockReturnValue(
    205,
  );
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({
    drawImage() {},
    getImageData: () => pixels(frame),
  } as unknown as CanvasRenderingContext2D);
  gate.mockReset().mockReturnValue(openGate());
  preview.mockReset().mockReturnValue(person);
  confirm.mockReset().mockImplementation(() => {
    gate.mockReturnValue({
      ...openGate(),
      verified_count: receipt.verified_count,
    });
    return receipt;
  });
  rig.rpc.mockReset().mockImplementation((name, body) => {
    if (name === "attendance_scanner_status") return gate(body);
    if (name === "attendance_staff_preview") return preview(body);
    if (name === "attendance_staff_confirm") return confirm(body);
    throw new Error("Unexpected RPC");
  });
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  if (originalMedia)
    Object.defineProperty(navigator, "mediaDevices", originalMedia);
  else Reflect.deleteProperty(navigator, "mediaDevices");
});

function mount() {
  const client = new QueryClient();
  const node = () => (
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={["/admin/attendance/event-a/scan"]}>
        <Routes>
          <Route
            path="/admin/attendance/:eventCode/scan"
            element={<StaffScanner />}
          />
          <Route path="/admin/" element={<p>Trang sự kiện</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
  const view = render(node());
  return { ...view, client, update: () => view.rerender(node()) };
}

const button = (name: string) => screen.getByRole("button", { name });
const tick = async (ms = 0) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};
const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(button(name));
  });
};
async function scan() {
  const view = mount();
  await tick();
  await click("Bắt đầu quét");
  return view;
}

it.each([
  ["not_open", "Cổng chưa mở"],
  ["disabled", "Sự kiện chưa bật Staff Verified"],
  ["closed", "Cổng đã đóng"],
])("R03: %s never starts media or previews", async (state, label) => {
  gate.mockReturnValue({ ...openGate(), staff_state: state });
  mount();
  await tick();
  expect(screen.getByText(label)).toBeVisible();
  expect(button("Bắt đầu quét")).toBeDisabled();
  expect(camera).not.toHaveBeenCalled();
  expect(preview).not.toHaveBeenCalled();
});

it("R08: rechecks eligibility at the gesture, before requesting the camera", async () => {
  mount();
  await tick();
  gate.mockReturnValue({ ok: false, error: "permission_denied" });
  await click("Bắt đầu quét");
  expect(camera).not.toHaveBeenCalled();
  expect(screen.getByRole("alert")).toHaveTextContent(
    attendanceErrorMessage("permission_denied"),
  );
  expect(button("Bắt đầu quét")).toBeDisabled();
  await tick(30000);
  expect(gate).toHaveBeenCalledTimes(2);
});

it("Q02: the scanner stops on a Self QR and never previews it", async () => {
  frame = "HSV1:" + "ab".repeat(32);
  await scan();
  expect(screen.getByRole("alert")).toHaveTextContent(
    attendanceErrorMessage("wrong_qr_type"),
  );
  expect(preview).not.toHaveBeenCalled();
  expect(stop).toHaveBeenCalled();
});

it("Q03: preview is explicit, cancellable and repeatable without consuming the QR", async () => {
  const { client } = mount();
  await tick();
  expect(camera).not.toHaveBeenCalled();
  expect(screen.getByText("8")).toBeVisible();
  await click("Bắt đầu quét");
  expect(camera).toHaveBeenCalledWith(
    expect.objectContaining({
      audio: false,
      video: expect.objectContaining({ facingMode: { ideal: "environment" } }),
    }),
  );
  expect(screen.getByText(person.full_name)).toBeVisible();
  expect(screen.getByText(person.student_id)).toBeVisible();
  expect(
    screen.getByRole("heading", { name: "Đối chiếu với thẻ sinh viên" }),
  ).toHaveFocus();
  expect(stop).toHaveBeenCalled();
  expect(document.body.textContent).not.toContain(qr);
  expect(client.getQueryCache().getAll()).toEqual([]);
  expect(preview).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();
  await click("Hủy");
  expect(screen.queryByText(person.full_name)).not.toBeInTheDocument();
  await click("Bắt đầu quét");
  expect(preview).toHaveBeenCalledTimes(2);
  await click("Xác nhận");
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(confirm.mock.calls[0][0]).toMatchObject({
    p_code: "event-a",
    p_pending_id: person.pending_id,
    p_preview_id: person.preview_id,
    p_revision: 7,
    p_operation_id: expect.stringMatching(/^[a-f0-9-]{36}$/),
  });
  expect(screen.getByText("9")).toBeVisible();
  expect(screen.queryByText(person.student_id)).not.toBeInTheDocument();
  expect(button("Quét người tiếp theo")).toBeEnabled();
  expect(camera).toHaveBeenCalledTimes(2);
});

it.each([
  "stale_preview",
  "token_expired",
  "already_staff_verified",
  "conflict_mssv",
  "wrong_event",
  "unknown_detail",
])(
  "Q04/Q05/D08: %s clears the old identity, displays safe guidance and never advances the count",
  async (error) => {
    confirm.mockReturnValue({ ok: false, error });
    await scan();
    await click("Xác nhận");
    expect(screen.getByRole("alert")).toHaveTextContent(
      attendanceErrorMessage(error),
    );
    expect(screen.queryByText(person.full_name)).not.toBeInTheDocument();
    expect(document.body.textContent).not.toContain(error);
    expect(screen.getByText("8")).toBeVisible();
    expect(button("Quét lại")).toBeEnabled();
  },
);

it("Q07: token expiry in preview stops the operator without a write", async () => {
  preview.mockReturnValue({ ...person, expires_at: stamp(750) });
  await scan();
  expect(button("Xác nhận")).toBeEnabled();
  await tick(751);
  expect(screen.getByRole("alert")).toHaveTextContent(
    attendanceErrorMessage("token_expired"),
  );
  expect(screen.queryByText(person.full_name)).not.toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
});

it("Q07: an in-flight gate read cannot extend the current camera deadline", async () => {
  const short = openGate();
  short.staff_verification.ends_at = stamp(1200);
  gate.mockReturnValue(short);
  frame = null;
  await scan();
  expect(screen.getByLabelText("Camera quét QR sinh viên")).toBeVisible();
  gate.mockReturnValue(new Promise(() => {}));
  await tick(1201);
  expect(screen.getByText("Cổng đã đóng")).toBeVisible();
  expect(stop).toHaveBeenCalled();
  expect(button("Bắt đầu quét")).toBeDisabled();
});

it("Q08: only retries the original operation on demand, even after the gate closes", async () => {
  confirm
    .mockRejectedValueOnce(new DOMException("timeout", "TimeoutError"))
    .mockReturnValueOnce({ ...receipt, replayed: true });
  await scan();
  await click("Xác nhận");
  expect(screen.queryByText(person.full_name)).not.toBeInTheDocument();
  expect(screen.getByText(/Chưa rõ lượt vừa gửi/)).toBeVisible();
  online = false;
  fireEvent(window, new Event("offline"));
  expect(button("Kiểm tra lại kết quả")).toBeDisabled();
  gate.mockReturnValue({
    ...openGate(),
    staff_state: "closed",
    verified_count: 9,
  });
  online = true;
  fireEvent(window, new Event("online"));
  await tick(25000);
  expect(screen.getByText("Cổng đã đóng")).toBeVisible();
  expect(confirm).toHaveBeenCalledTimes(1);
  await click("Kiểm tra lại kết quả");
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(confirm.mock.calls[1][0]).toEqual(confirm.mock.calls[0][0]);
  expect(screen.getByText(/không ghi thêm lượt/)).toBeVisible();
  expect(screen.getByText("9")).toBeVisible();
  expect(button("Quét người tiếp theo")).toBeDisabled();
});

it("Q09: preview lost in transit neither writes nor leaves a loading screen", async () => {
  preview.mockRejectedValueOnce(new TypeError("Failed to fetch"));
  await scan();
  expect(screen.getByRole("alert")).toHaveTextContent(
    attendanceErrorMessage("network_error"),
  );
  expect(confirm).not.toHaveBeenCalled();
  expect(button("Quét lại")).toBeEnabled();
});

it("Q10: ignores a cancelled late preview and disables confirmation while sending", async () => {
  const first = Promise.withResolvers<typeof person>();
  preview.mockReturnValueOnce(first.promise);
  const saved = Promise.withResolvers<typeof receipt>();
  confirm.mockReturnValueOnce(saved.promise);
  await scan();
  await click("Hủy");
  preview.mockReturnValue({
    ...person,
    full_name: "Người kiểm thử B",
    student_id: "00999",
  });
  frame = "HSVS:" + "be".repeat(32);
  await click("Bắt đầu quét");
  await act(async () => {
    first.resolve(person);
  });
  expect(screen.getByText("Người kiểm thử B")).toBeVisible();
  expect(screen.queryByText(person.full_name)).not.toBeInTheDocument();
  await click("Xác nhận");
  expect(button("Xác nhận")).toBeDisabled();
  await click("Xác nhận");
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.queryByText("Người kiểm thử B")).not.toBeInTheDocument();
  gate.mockReturnValue({
    ...openGate(),
    verified_count: receipt.verified_count,
  });
  await act(async () => {
    saved.resolve(receipt);
  });
  expect(button("Quét người tiếp theo")).toBeEnabled();
});

it("R08/R11: role revocation and account changes erase personal data", async () => {
  const view = await scan();
  gate.mockReturnValue({ ok: false, error: "permission_denied" });
  await tick(5000);
  expect(screen.queryByText(person.student_id)).not.toBeInTheDocument();
  expect(button("Bắt đầu quét")).toBeDisabled();
  rig.actor = "staff-2";
  gate.mockReturnValue(openGate());
  view.update();
  await tick();
  await click("Bắt đầu quét");
  expect(screen.getByText(person.student_id)).toBeVisible();
  rig.actor = "staff-1";
  view.update();
  expect(screen.queryByText(person.student_id)).not.toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
});

it("Q10: leaving the tab stops camera tracks, never automatically restarts on return", async () => {
  frame = null;
  const view = await scan();
  hidden = true;
  fireEvent(document, new Event("visibilitychange"));
  expect(stop).toHaveBeenCalled();
  hidden = false;
  fireEvent(document, new Event("visibilitychange"));
  await tick();
  expect(button("Bắt đầu quét")).toBeEnabled();
  expect(camera).toHaveBeenCalledTimes(1);
  await click("Bắt đầu quét");
  view.unmount();
  expect(stop).toHaveBeenCalledTimes(2);
});

it.each([
  ["NotAllowedError", "chặn camera"],
  ["NotReadableError", "Camera đang bận"],
])("Q10: camera failure %s is actionable", async (name, message) => {
  camera.mockRejectedValueOnce(new DOMException("test", name));
  await scan();
  expect(screen.getByRole("alert")).toHaveTextContent(message);
  if (name === "NotAllowedError")
    expect(screen.getByText("Cách mở quyền camera")).toBeVisible();
  expect(button("Quét lại")).toBeEnabled();
  expect(preview).not.toHaveBeenCalled();
});

it("Q10: cancelling an outstanding preview aborts its read and erases late responses", async () => {
  const pending = Promise.withResolvers<typeof person>();
  preview.mockReturnValue(pending.promise);
  await scan();
  const read = rig.rpc.mock.calls.find(
    ([name]) => name === "attendance_staff_preview",
  )?.[2] as AbortSignal;
  expect(read.aborted).toBe(false);
  await click("Hủy");
  expect(read.aborted).toBe(true);
  await act(async () => {
    pending.resolve(person);
  });
  expect(screen.queryByText(person.full_name)).not.toBeInTheDocument();
  expect(button("Bắt đầu quét")).toBeEnabled();
  expect(confirm).not.toHaveBeenCalled();
});

it("R11: back/forward cache suspends the private view; restore revalidates before scanning", async () => {
  await scan();
  expect(screen.getByText(person.full_name)).toBeVisible();
  fireEvent(window, new Event("pagehide"));
  expect(screen.queryByText(person.full_name)).not.toBeInTheDocument();
  expect(button("Bắt đầu quét")).toBeDisabled();
  gate.mockReturnValue({ ...openGate(), staff_state: "closed" });
  fireEvent(window, Object.assign(new Event("pageshow"), { persisted: true }));
  await tick();
  expect(screen.getByText("Cổng đã đóng")).toBeVisible();
  expect(button("Bắt đầu quét")).toBeDisabled();
  expect(camera).toHaveBeenCalledTimes(1);
  expect(confirm).not.toHaveBeenCalled();
});

it("Q09: losing connectivity before confirm clears identity and never queues a write", async () => {
  await scan();
  online = false;
  fireEvent(window, new Event("offline"));
  expect(screen.queryByText(person.student_id)).not.toBeInTheDocument();
  expect(
    screen.queryByRole("button", { name: "Xác nhận" }),
  ).not.toBeInTheDocument();
  online = true;
  fireEvent(window, new Event("online"));
  await tick(15000);
  expect(button("Bắt đầu quét")).toBeEnabled();
  expect(confirm).not.toHaveBeenCalled();
  expect(camera).toHaveBeenCalledTimes(1);
});

it("Q10: a camera permission granted after logout cannot start playback", async () => {
  const media = Promise.withResolvers<{
    getTracks: () => { stop: typeof stop }[];
  }>();
  camera.mockReturnValue(media.promise);
  const view = await scan();
  view.unmount();
  await act(async () => {
    media.resolve({ getTracks: () => [{ stop }] });
  });
  expect(stop).toHaveBeenCalledTimes(1);
  expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  expect(preview).not.toHaveBeenCalled();
});

it("Q08: incomplete receipts require an explicit recheck without rolling back a newer total", async () => {
  confirm
    .mockReturnValueOnce({ ok: true, verified_count: 9 })
    .mockReturnValueOnce({ ...receipt, replayed: true });
  await scan();
  await click("Xác nhận");
  expect(screen.getByText(/Chưa rõ lượt vừa gửi/)).toBeVisible();
  expect(
    screen.queryByText(/Đã xác nhận tại cổng lúc/),
  ).not.toBeInTheDocument();
  gate.mockReturnValue({ ...openGate(), verified_count: 11 });
  await tick(5000);
  expect(screen.getByText("11")).toBeVisible();
  gate.mockReturnValue(new Promise(() => {}));
  await click("Kiểm tra lại kết quả");
  expect(confirm.mock.calls[1][0]).toEqual(confirm.mock.calls[0][0]);
  expect(screen.getByText("11")).toBeVisible();
  expect(screen.getByText(/không ghi thêm lượt/)).toBeVisible();
});
