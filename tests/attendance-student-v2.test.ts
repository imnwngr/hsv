import { createElement } from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AttendanceCard from "../src/features/attendance/AttendanceCard";
import {
  browserKey,
  storageName,
  attendanceCsv,
  attendanceErrorMessage,
  attendanceFailureCode,
  type AttendanceAdminRecord,
} from "../src/features/attendance/api";
import {
  attendanceMethods,
  attendanceSchema,
  attendanceWarning,
  completedAttendance,
  defaultAttendance,
  positionIssue,
  roundAt,
  staffStateAt,
  withAttendanceMethods,
  type AttendanceRecord,
  type AttendanceStatus,
} from "../src/features/attendance/model";
import {
  roundProgress,
  serverDeadline,
} from "../src/features/attendance/attendanceProgress";
import { qrPurpose, encodeQr } from "../src/features/attendance/qr";
import { decodeMatrix } from "../src/features/attendance/decodeQr";
import type { ClubEvent } from "../src/types/domain";

// No live services, camera, student records or location. Exercise the actual
// browser-key, request adapters, React dialog, polling and QR encoder.
const rpc = vi.hoisted(() => vi.fn());
vi.mock("../src/lib/supabase", () => ({
  db: () => ({
    rpc: (name: string, body: Record<string, unknown>) => ({
      abortSignal: async () => ({
        data: await rpc(name, body),
        error: null,
        status: 200,
      }),
    }),
  }),
}));

const now = Date.parse("2027-01-11T16:59:50Z");
const stamp = (ms = 0) => new Date(now + ms).toISOString();
const windowHours = { starts_at: stamp(-60_000), ends_at: stamp(120_000) };
const staffOnly = { self_checkin: false, staff_verified: true };
const both = { self_checkin: true, staff_verified: true };
const qr = "HSVS:" + "34".repeat(32);
const selfQr = "HSV1:" + "34".repeat(32);
const official: AttendanceRecord = {
  id: "fixture-result",
  event_id: "event-a",
  invitation_id: "group-a",
  full_name: "Người thử A",
  student_id: "00123",
  count: 0,
  updated_at: stamp(),
  round_one_at: null,
  round_two_at: null,
  staff_verified: true,
  staff_verified_at: stamp(),
  required_methods: staffOnly,
  required_rounds: [],
  completed_rounds: [],
  attendance_completed: true,
  revision: 1,
};

it("validates Staff-only with no Self placeholders, and rejects conflicting switches, malformed dates and invalid supplied numbers", () => {
  const input = { methods: staffOnly, staff_verification: windowHours };
  const config = attendanceSchema.parse(input);
  expect(config).toMatchObject({
    ...input,
    enabled: true,
    latitude: null,
    longitude: null,
  });
  expect(staffStateAt(config, now - 60_001)).toBe("not_open");
  expect(staffStateAt(config, now - 60_000)).toBe("open");
  expect(staffStateAt(config, now + 120_000)).toBe("closed");
  expect(roundAt(config, now)).toBeNull();
  for (const invalid of [
    { enabled: false },
    { radius_m: 1 },
    { duration_minutes: 0 },
    { staff_verification: null },
    {
      staff_verification: { ...windowHours, starts_at: "2027-01-10T06:50:00" },
    },
    { staff_verification: { ...windowHours, ends_at: windowHours.starts_at } },
    { staff_verification: { ...windowHours, ends_at: "2027-02-31T00:00:00Z" } },
  ])
    expect(attendanceSchema.safeParse({ ...input, ...invalid }).success).toBe(
      false,
    );
  expect(
    attendanceSchema.safeParse({
      methods: { self_checkin: false, staff_verified: false },
    }).success,
  ).toBe(true);
});

it("retains legacy Self and guards the first round deadline against a late gate", () => {
  const legacy = {
    ...defaultAttendance(),
    enabled: true,
    duration_minutes: undefined,
    pin_source: "venue",
    pin_confirmed: true,
    latitude: 10,
    longitude: 105,
    round_one: stamp(),
    round_two: stamp(900_000),
  };
  expect(attendanceMethods(legacy)).toEqual({
    self_checkin: true,
    staff_verified: false,
  });
  expect(roundAt(legacy, now + 899_999)).toBe(1);
  expect(roundAt(legacy, now + 900_000)).toBe(2);
  const good = {
    ...withAttendanceMethods(legacy, both),
    staff_verification: { starts_at: stamp(899_999), ends_at: stamp(910_000) },
  };
  expect(attendanceSchema.safeParse(good).success).toBe(true);
  expect(attendanceWarning(good)).toContain("lỡ đợt");
  expect(
    attendanceSchema.safeParse({
      ...good,
      staff_verification: {
        ...good.staff_verification,
        starts_at: stamp(900_000),
      },
    }).success,
  ).toBe(false);
  expect(workingStatus().staff_state).toBe("open");
  expect(
    serverDeadline(10, stamp(), stamp(4000), stamp(2000), stamp(1000)),
  ).toBe(1010);
  expect(serverDeadline(10, stamp(), undefined)).toBe(0);
});

it("does not infer completion from count or a successful gate; presents only backend progress", () => {
  expect(completedAttendance(official)).toBe(true);
  expect(
    completedAttendance({ ...official, count: 2, attendance_completed: false }),
  ).toBe(false);
  expect(
    completedAttendance({
      ...official,
      attendance_completed: undefined,
      round_one_at: stamp(),
      round_two_at: stamp(),
    }),
  ).toBe(false);
  expect(
    completedAttendance({
      ...official,
      required_methods: undefined,
      attendance_completed: undefined,
      round_one_at: stamp(),
      round_two_at: stamp(),
    }),
  ).toBe(true);
  expect(
    roundProgress(
      { ...workingStatus(), methods: both, round_one: stamp(1500) },
      1,
    ),
  ).toContain("Chưa đến giờ");
  expect(
    roundProgress(
      { ...workingStatus(), methods: both, round_one: stamp(-900_000) },
      1,
    ),
  ).toContain("đã kết thúc");
});

it("uses separate stale, inaccurate and outside-radius codes at the location boundaries", () => {
  const pin = { latitude: 10, longitude: 105 };
  const fix = { ...pin, accuracy: 25, captured_at: stamp(-30_000) };
  expect(positionIssue(fix, pin, 50, now)).toBeNull();
  expect(positionIssue({ ...fix, accuracy: 25.01 }, pin, 50, now)).toBe(
    "location_inaccurate",
  );
  expect(
    positionIssue({ ...fix, captured_at: stamp(5001) }, pin, 50, now),
  ).toBe("location_stale");
  expect(
    positionIssue({ ...fix, captured_at: stamp(-30001) }, pin, 50, now),
  ).toBe("location_stale");
  expect(positionIssue({ ...fix, latitude: 11 }, pin, 50, now)).toBe(
    "outside_radius",
  );
  expect(positionIssue({ ...fix, latitude: Number.NaN }, pin, 50, now)).toBe(
    "location_required",
  );
});

it("keeps the two 69-byte QR purposes distinct and never echoes unknown RPC details", () => {
  expect(qrPurpose(qr)).toBe("staff");
  expect(qrPurpose(selfQr)).toBe("self");
  expect(decodeMatrix(encodeQr(qr))).toBe(qr);
  for (const bad of [
    qr + "\n",
    qr.slice(1),
    "HSVS:" + "A".repeat(64),
    "HSV2:" + "b".repeat(64),
  ]) {
    expect(qrPurpose(bad)).toBeNull();
    expect(() => encodeQr(bad)).toThrow();
  }
  for (const unknown of [qr, "__proto__", "toString", undefined]) {
    expect(attendanceErrorMessage(unknown)).toBe(
      attendanceErrorMessage("internal_error"),
    );
  }
  expect(attendanceFailureCode({ code: "PGRST202" })).toBe(
    "unsupported_backend",
  );
  expect(attendanceFailureCode({ code: "42501" })).toBe("permission_denied");
  expect(attendanceFailureCode({ message: "TypeError: Failed to fetch" })).toBe(
    "network_error",
  );
  expect(attendanceFailureCode({ message: "secret:" + qr })).toBe(
    "internal_error",
  );
  expect(attendanceErrorMessage("student_locked")).toContain(
    "MSSV đã được khóa",
  );
  expect(attendanceErrorMessage("wrong_qr_type")).toContain(
    "không dùng cho màn hình quét hiện tại",
  );
});

it("exports only allowed official columns, ISO UTC, leading zeros and safe quoted values", () => {
  const row: AttendanceAdminRecord & {
    token: string;
    user_agent: string;
    browser_id: string;
  } = {
    ...official,
    full_name: '  +Thử, "A"\nB',
    staff_name: "=TEST",
    history: [],
    token: qr,
    staff_verified_at: "2027-01-12T06:50:00+07:00",
    user_agent: "fixture-UA",
    browser_id: "fixture-key",
  };
  const csv = attendanceCsv([row], both);
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv).toContain('"00123"');
  expect(csv).toContain('\'  +Thử, ""A""\nB');
  expect(csv).toContain("'=TEST");
  expect(csv).toContain("2027-01-11T23:50:00Z");
  expect(csv).toContain("Hoàn thành điểm danh");
  expect(csv).not.toContain("Trạng thái đợt");
  for (const privateField of [
    qr,
    "fixture-key",
    "fixture-UA",
    "secret",
    "IP",
    "GPS",
  ])
    expect(csv).not.toContain(privateField);
  expect(
    attendanceCsv([
      {
        ...row,
        required_methods: both,
        attendance_completed: false,
        required_rounds: [1, 2],
      },
    ]),
  ).toContain("Trạng thái đợt 1");
});

function workingStatus(): AttendanceStatus {
  return {
    version: 2,
    eligible: true,
    server_time: stamp(),
    round: null,
    closes_at: null,
    methods: staffOnly,
    staff_state: "open",
    staff_verification: windowHours,
  };
}
describe("student gate", () => {
  const event = {
    id: "event-a",
    code: "fixture-a",
    event_type: "invitation",
  } as ClubEvent;
  const nameInput = () => screen.getByLabelText("Họ tên");
  const idInput = () => screen.getByLabelText("MSSV");
  const button = (name: string) => screen.getByRole("button", { name });
  const image = () =>
    screen.queryByRole("img", { name: "QR cá nhân để xác nhận tại cổng" });
  const camera = vi.fn(),
    location = vi.fn();
  let status: AttendanceStatus;
  let owner: AttendanceRecord | null;
  let pending: {
    id: string;
    revision: number;
    full_name: string;
    student_id: string;
    expires_at: string;
    token_expires_at: string;
  } | null;
  let hidden = false;
  let denyStorage = false;
  let editLocked = false;
  let failRead = false;
  const changes: Array<() => void> = [];
  function property(target: object, key: string, value: unknown) {
    const old = Object.getOwnPropertyDescriptor(target, key);
    Object.defineProperty(target, key, { configurable: true, value });
    changes.push(() => {
      if (old) Object.defineProperty(target, key, old);
      else Reflect.deleteProperty(target, key);
    });
  }
  async function settle(milliseconds = 0) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(milliseconds);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
  }
  async function show() {
    const view = render(
      createElement(AttendanceCard, { event, alias: "fixture-group" }),
    );
    await settle();
    return view;
  }
  async function changeVisibility(value: boolean) {
    hidden = value;
    property(document, "hidden", hidden);
    fireEvent(document, new Event("visibilitychange"));
    await settle();
  }
  function fill() {
    fireEvent.change(nameInput(), { target: { value: " Người thử A " } });
    fireEvent.change(idInput(), { target: { value: " 00123 " } });
  }
  async function create() {
    fill();
    fireEvent.click(button("Tạo QR cá nhân"));
    await settle();
  }
  beforeEach(() => {
    vi.useFakeTimers();
    sessionStorage.clear();
    localStorage.clear();
    hidden = false;
    denyStorage = false;
    editLocked = false;
    failRead = false;
    pending = null;
    owner = null;
    status = workingStatus();
    camera.mockReset();
    location.mockReset();
    rpc.mockReset();
    property(document, "hidden", hidden);
    property(navigator, "onLine", true);
    property(navigator, "locks", {
      request: async (_: string, callback: () => unknown) => {
        if (denyStorage) throw new Error("blocked");
        return callback();
      },
    });
    property(navigator, "mediaDevices", { getUserMedia: camera });
    property(navigator, "geolocation", { getCurrentPosition: location });
    property(
      HTMLDialogElement.prototype,
      "showModal",
      function (this: HTMLDialogElement) {
        this.open = true;
      },
    );
    property(
      HTMLDialogElement.prototype,
      "close",
      function (this: HTMLDialogElement) {
        this.open = false;
      },
    );
    rpc.mockImplementation(
      async (method: string, body: Record<string, unknown>) => {
        const base = { ok: true, server_time: stamp() };
        if (method === "attendance_status") return { ...status };
        if (method === "attendance_own") return owner;
        if (method === "attendance_request_staff_qr") {
          pending = {
            id: "pending-a",
            revision: (pending?.revision ?? 0) + 1,
            full_name: String(body.p_name),
            student_id: String(body.p_student_id),
            expires_at: stamp(100_000),
            token_expires_at: stamp(30_000),
          };
          return { ...base, state: "pending", pending, token: qr };
        }
        if (method === "attendance_refresh_staff_qr" && pending) {
          if (
            body.p_revision !== pending.revision ||
            body.p_pending_id !== pending.id
          )
            return { ok: false, error: "stale_preview" };
          pending = { ...pending, revision: pending.revision + 1 };
          return { ...base, state: "pending", pending, token: qr };
        }
        if (method === "attendance_staff_status") {
          if (failRead) throw new TypeError("Failed to fetch");
          if (owner) return { ...base, state: "verified", record: owner };
          return pending
            ? { ...base, state: "pending", pending }
            : { ...base, state: "none" };
        }
        if (method === "attendance_edit" && owner) {
          if (editLocked || body.p_student_id !== owner.student_id)
            return { ok: false, error: "student_locked" };
          owner = { ...owner, full_name: String(body.p_name), revision: 2 };
          return { ok: true, record: owner };
        }
        throw new Error("Unexpected fixture RPC");
      },
    );
  });
  afterEach(() => {
    cleanup();
    for (const restore of changes.reverse()) restore();
    changes.length = 0;
    sessionStorage.clear();
    localStorage.clear();
    vi.useRealTimers();
  });

  it("requires a saved credential before requesting a QR and preserves form input if storage fails", async () => {
    await show();
    denyStorage = true;
    await create();
    expect(screen.getByText(/Không sử dụng được bộ nhớ/)).toBeInTheDocument();
    expect(idInput()).toHaveValue(" 00123 ");
    expect(
      rpc.mock.calls.some(([m]) => m === "attendance_request_staff_qr"),
    ).toBe(false);
    expect(camera).not.toHaveBeenCalled();
    expect(location).not.toHaveBeenCalled();
  });

  it("creates only pending, rotates manually, restores across tabs, and never requests GPS or camera", async () => {
    const view = await show();
    expect(localStorage.length).toBe(0);
    await create();
    expect(image()).not.toBeNull();
    expect(screen.getByText("Chờ Ban Tổ chức xác nhận")).toBeInTheDocument();
    expect(screen.queryByText("Hoàn thành điểm danh")).toBeNull();
    const request = rpc.mock.calls.find(
      ([name]) => name === "attendance_request_staff_qr",
    )?.[1];
    expect(request).toMatchObject({
      p_alias: "fixture-group",
      p_student_id: "00123",
      p_name: "Người thử A",
    });
    const saved = localStorage.getItem(storageName(event.id));
    expect(saved).not.toContain(qr);
    expect(saved).not.toContain("Người thử A");
    expect(document.body.textContent).not.toContain(qr);
    expect(location).not.toHaveBeenCalled();
    expect(camera).not.toHaveBeenCalled();
    view.unmount();
    await show();
    fireEvent.click(button("Xác nhận tại cổng"));
    await settle();
    expect(screen.getByText("Chờ Ban Tổ chức xác nhận")).toBeInTheDocument();
    expect(image()).toBeNull();
    fireEvent.click(button("Làm mới QR"));
    await settle();
    expect(image()).not.toBeNull();
    expect(localStorage.getItem(storageName(event.id))).toBe(saved);
    expect(pending?.revision).toBe(2);
    pending = { ...pending!, revision: 3 };
    await settle(3000);
    expect(image()).toBeNull();
    fireEvent.click(button("Sửa thông tin"));
    expect(idInput()).not.toHaveAttribute("readonly");
    fireEvent.change(idInput(), { target: { value: "ab012" } });
    fireEvent.click(button("Lưu và tạo QR mới"));
    await settle();
    expect(pending?.student_id).toBe("AB012");
    expect(pending?.revision).toBe(4);
    expect(image()).not.toBeNull();
    expect(camera).not.toHaveBeenCalled();
    expect(location).not.toHaveBeenCalled();
  });

  it("clears the QR on hide, pauses reads, backs off on failure, stops after verification and locks MSSV during edits", async () => {
    await show();
    await create();
    await changeVisibility(true);
    const count = rpc.mock.calls.length;
    await settle(10000);
    expect(rpc.mock.calls.length).toBe(count);
    expect(image()).toBeNull();
    await changeVisibility(false);
    expect(image()).toBeNull();
    fireEvent.click(button("Làm mới QR"));
    await settle();
    expect(image()).not.toBeNull();
    failRead = true;
    await settle(3000);
    expect(image()).toBeNull();
    expect(screen.getByText(/Mất kết nối/)).toBeInTheDocument();
    const statusReads = () =>
      rpc.mock.calls.filter(([m]) => m === "attendance_staff_status").length;
    const start = statusReads();
    await settle(1999);
    expect(statusReads()).toBe(start);
    failRead = false;
    owner = official;
    await settle(1);
    expect(screen.getByText("Hoàn thành điểm danh")).toBeInTheDocument();
    expect(screen.getByText("Đã xác nhận tại cổng")).toBeInTheDocument();
    expect(screen.queryByText("Lấy vị trí và quét QR")).toBeNull();
    const stop = statusReads();
    await settle(30_000);
    expect(statusReads()).toBe(stop);
    fireEvent.click(button("Chỉnh sửa thông tin"));
    expect(idInput()).toHaveAttribute("readonly");
    expect(
      screen.getByText(/Mã số sinh viên đã được khóa/),
    ).toBeInTheDocument();
    editLocked = true;
    fireEvent.change(nameInput(), { target: { value: "Tên mới" } });
    fireEvent.click(button("Lưu thông tin"));
    await settle();
    expect(nameInput()).toHaveValue("Tên mới");
    expect(screen.getByText(/MSSV đã được khóa/)).toBeInTheDocument();
    editLocked = false;
    fireEvent.click(button("Lưu thông tin"));
    await settle();
    expect(screen.getByText("Tên mới")).toBeInTheDocument();
    expect(owner.student_id).toBe("00123");
    expect(camera).not.toHaveBeenCalled();
    expect(location).not.toHaveBeenCalled();
  });

  it("requires the gate before Self but accepts verified owners after gate closure", async () => {
    status = {
      ...status,
      methods: both,
      round: 1,
      round_one: stamp(),
      round_two: stamp(600_000),
      closes_at: stamp(600_000),
    };
    await show();
    expect(screen.queryByText("Bắt đầu điểm danh")).toBeNull();
    await create();
    owner = {
      ...official,
      required_methods: both,
      required_rounds: [1, 2],
      attendance_completed: false,
    };
    status = { ...status, staff_state: "closed" };
    await settle(3000);
    expect(screen.getByText("Chưa hoàn thành điểm danh")).toBeInTheDocument();
    expect(
      screen.getByText("Chưa đến giờ điểm danh đợt 2"),
    ).toBeInTheDocument();
    fireEvent.click(button("Bắt đầu điểm danh"));
    await settle();
    expect(idInput()).toHaveValue("00123");
    expect(idInput()).toHaveAttribute("readonly");
    expect(button("Lấy vị trí và quét QR")).toBeEnabled();
    expect(location).not.toHaveBeenCalled();
    expect(camera).not.toHaveBeenCalled();
  });

  it("expires display-only tokens locally without automatic reissuance or false completion", async () => {
    await show();
    await create();
    expect(image()).not.toBeNull();
    await settle(30_250);
    expect(image()).toBeNull();
    expect(screen.getByText("Chờ Ban Tổ chức xác nhận")).toBeInTheDocument();
    expect(
      rpc.mock.calls.some(([m]) => m === "attendance_refresh_staff_qr"),
    ).toBe(false);
    expect(screen.queryByText("Hoàn thành điểm danh")).toBeNull();
  });

  it("shows gate hours even with no round open, without admitting submissions before opening", async () => {
    status = { ...status, staff_state: "not_open" };
    await show();
    fireEvent.click(button("Xác nhận tại cổng"));
    await settle();
    expect(screen.getByText("Cổng chưa mở")).toBeInTheDocument();
    expect(screen.getByText(/giờ Việt Nam/)).toBeInTheDocument();
    expect(screen.queryByText("Tạo QR cá nhân")).toBeNull();
    expect(camera).not.toHaveBeenCalled();
    expect(location).not.toHaveBeenCalled();
  });

  it("keeps an official Staff-only result readable after both methods have stopped accepting", async () => {
    status = {
      ...status,
      methods: { self_checkin: false, staff_verified: false },
      staff_state: "disabled",
      eligible: false,
    };
    await browserKey(event.id, true);
    owner = official;
    await show();
    fireEvent.click(button("Kết quả điểm danh"));
    await settle();
    expect(screen.getByText("Hoàn thành điểm danh")).toBeInTheDocument();
    expect(screen.queryByText(/đợt 1/i)).toBeNull();
    expect(screen.queryByText("Tạo QR cá nhân")).toBeNull();
  });
});
