import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  adminReturnPath,
  allowed,
  isRole,
} from "../src/features/admin/permissions";
import { accountResultMessage } from "../src/lib/editorAccounts";
import {
  defaultAttendance,
  attendanceMethods,
  personalInfoSchema,
} from "../src/features/attendance/model";
import {
  isDefaultAttendance,
  readAttendanceSupport,
  readRequirements,
  suggestedGate,
  toggleMethod,
} from "../src/features/attendance/configPolicy";
import {
  correctionInput,
  correctProfile,
  attendanceHistory,
  historyPageSize,
} from "../src/features/attendance/adminApi";
import {
  allResults,
  completionLabel,
  filterResults,
  resultMethods,
  resultTotals,
  staffOptions,
} from "../src/features/attendance/resultModel";
import type { AttendanceAdminRecord } from "../src/features/attendance/api";
import { staffEvents } from "../src/features/events/staffEvents";
import { saveEvent } from "../src/features/events/api";
import type { ClubEvent, EventInput } from "../src/types/domain";

const { rpc } = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("../src/lib/supabase", () => ({ db: () => ({ rpc }) }));

const signal = () => new AbortController().signal;
const response = (data: unknown) => {
  const result = { data, error: null, status: 200 };
  return { ...result, abortSignal: async () => result };
};
const both = { self_checkin: true, staff_verified: true };
const neither = { self_checkin: false, staff_verified: false };
const gateOnly = { self_checkin: false, staff_verified: true };
const selfOnly = { self_checkin: true, staff_verified: false };
const old = { version: 1, duration_minutes: true };
const capabilities = {
  version: 2,
  duration_minutes: true,
  staff_verified: true,
  audit: true,
  student_locked: true,
};
const roles = {
  version: 2,
  staff: true,
  admin_assignment: true,
  last_admin_guard: true,
};
const starts = "2031-02-04T00:05:00+07:00";
const ends = "2031-02-04T02:05:00+07:00";
const draft = defaultAttendance(starts, ends);
const row: AttendanceAdminRecord = {
  id: "record-a",
  event_id: "event-a",
  invitation_id: "invitation-a",
  full_name: "Người thử nghiệm",
  student_id: "0001",
  updated_at: starts,
  revision: 4,
  count: 0,
  round_one_at: null,
  round_two_at: null,
  required_methods: both,
  required_rounds: [1, 2],
  completed_rounds: [],
  attendance_completed: false,
  history: [],
  staff_verified: true,
  staff_verified_at: starts,
  staff_verified_by: "staff-a",
  staff_name: "Cổng A",
};
beforeEach(() => rpc.mockReset());

describe("workspace permissions and login routing", () => {
  it.each([
    ["admin", true, true, true],
    ["editor", true, false, false],
    ["staff", false, true, false],
    [null, false, false, false],
  ] as const)(
    "keeps %s capabilities exclusive where required",
    (role, edit, scan, manage) => {
      expect([
        allowed(role, "edit"),
        allowed(role, "scan"),
        allowed(role, "manage"),
      ]).toEqual([edit, scan, manage]);
      expect(isRole(role)).toBe(role !== null);
    },
  );
  it("recognizes only assigned roles and returns to the exact scanner route", () => {
    expect(isRole("unassigned")).toBe(false);
    expect(isRole(true)).toBe(false);
    const path = "/admin/attendance/fixture-03/scan";
    expect(adminReturnPath(path)).toBe(path);
    for (const invalid of [
      "//fixture.invalid",
      "/admin/other",
      path + "?other=1",
      path + "#details",
      null,
    ])
      expect(adminReturnPath(invalid)).toBe("/admin/");
    expect(accountResultMessage("already_staff", "invited", "staff")).toContain(
      "Staff",
    );
    expect(accountResultMessage("already_staff", "invited", "staff")).toContain(
      "Không gửi thêm email",
    );
  });
  it("uses the published scanner projection and retains only list fields", async () => {
    const listing = {
      id: "e",
      title: "Fixture",
      code: "fixture",
      starts_at: starts,
      ends_at: ends,
      staff_state: "open",
      methods: gateOnly,
    };
    rpc.mockReturnValue(
      response([
        {
          ...listing,
          description: "unused",
          attendance_config: {},
          guests: [],
          status: "published",
        },
      ]),
    );
    expect(await staffEvents(signal())).toEqual([
      { ...listing, event_type: "invitation", status: "published" },
    ]);
    expect(rpc).toHaveBeenCalledExactlyOnceWith("attendance_staff_events");
  });
});

describe("event policy and capability gates", () => {
  it("restores an untouched null config on undo without losing edited settings", () => {
    for (const field of ["self_checkin", "staff_verified"] as const) {
      const enabled = toggleMethod(draft, field, true, starts, null, 2);
      const disabled = toggleMethod(enabled, field, false, starts, null, 2);
      expect(isDefaultAttendance(disabled, starts, ends)).toBe(true);
      expect(
        isDefaultAttendance({ ...disabled, radius_m: 71 }, starts, ends),
      ).toBe(false);
    }
  });
  it("keeps the two methods independent and proposes a cross-midnight UTC+7 gate", () => {
    const staff = toggleMethod(draft, "staff_verified", true, starts, null, 2);
    expect(attendanceMethods(staff)).toEqual(gateOnly);
    expect(staff.enabled).toBe(true);
    expect(staff.staff_verification).toEqual({
      starts_at: "2031-02-03T16:35:00.000Z",
      ends_at: "2031-02-03T17:05:00.000Z",
    });
    expect(suggestedGate(null)).toEqual({ starts_at: "", ends_at: "" });
    const combined = toggleMethod(staff, "self_checkin", true, starts, null, 2);
    expect(attendanceMethods(combined)).toEqual(both);
    expect(combined.staff_verification).toEqual(staff.staff_verification);
    const paused = toggleMethod(
      combined,
      "self_checkin",
      false,
      starts,
      both,
      2,
    );
    expect(paused).toMatchObject({ enabled: false, methods: neither });
    expect(
      toggleMethod(paused, "staff_verified", true, starts, both, 2),
    ).toMatchObject({ enabled: true, methods: both });
    expect(toggleMethod(staff, "self_checkin", true, starts, gateOnly, 2)).toBe(
      staff,
    );
  });
  it("does not demand invisible Self fields after opting out of Self", () => {
    const invalid = {
      ...draft,
      enabled: true,
      methods: both,
      radius_m: NaN,
      duration_minutes: 0,
      qr_seconds: 99,
      latitude: 99,
      longitude: null,
      pin_confirmed: true,
    };
    expect(
      toggleMethod(invalid, "self_checkin", false, starts, null, 2),
    ).toMatchObject({
      methods: gateOnly,
      enabled: true,
      radius_m: 50,
      duration_minutes: 10,
      qr_seconds: 5,
      pin_confirmed: false,
      latitude: null,
      longitude: null,
    });
  });
  it("supports an implicit legacy Self payload and refuses new methods on v1", async () => {
    expect(toggleMethod(draft, "self_checkin", true, starts, null, 1)).toEqual({
      ...draft,
      enabled: true,
    });
    expect(toggleMethod(draft, "staff_verified", true, starts, null, 1)).toBe(
      draft,
    );
    rpc.mockReturnValue(response(old));
    const event = {
      attendance_config: toggleMethod(
        draft,
        "staff_verified",
        true,
        starts,
        null,
        2,
      ),
    } as EventInput;
    await expect(saveEvent(event, [])).rejects.toThrow("Attendance 2.0");
    expect(rpc).toHaveBeenCalledExactlyOnceWith("attendance_capabilities");
  });
  it("requires both role and attendance capabilities before accepting a v2 save", async () => {
    rpc.mockReturnValueOnce(response({ ...capabilities, audit: false }));
    await expect(readAttendanceSupport()).rejects.toThrow("Attendance 2.0");
    rpc
      .mockReturnValueOnce(response(capabilities))
      .mockReturnValueOnce(response({ ...roles, staff: false }));
    await expect(readAttendanceSupport()).rejects.toThrow("Attendance 2.0");
    rpc
      .mockReturnValueOnce(response(capabilities))
      .mockReturnValueOnce(response(roles));
    await expect(readAttendanceSupport()).resolves.toEqual({
      version: 2,
      duration: true,
    });
    rpc
      .mockReturnValueOnce(response(capabilities))
      .mockReturnValueOnce(response(roles));
    await expect(
      saveEvent(
        { attendance_config: { ...draft, enabled: true } } as EventInput,
        [],
        {
          attendance_config: { ...draft, enabled: true, methods: gateOnly },
        } as ClubEvent,
      ),
    ).rejects.toThrow("Tải lại");
    expect(rpc.mock.calls.some(([name]) => name === "save_event")).toBe(false);
  });
  it("recognizes an unfrozen event and rejects malformed requirements", async () => {
    rpc
      .mockReturnValueOnce(response(null))
      .mockReturnValueOnce(response(both))
      .mockReturnValueOnce(response(neither));
    await expect(readRequirements("fixture", signal())).resolves.toBeNull();
    await expect(readRequirements("fixture", signal())).resolves.toEqual(both);
    await expect(readRequirements("fixture", signal())).rejects.toThrow(
      "tiêu chí",
    );
  });
});

describe("official results and minimal correction payloads", () => {
  const partial = {
    ...row,
    id: "record-b",
    count: 1,
    completed_rounds: [1],
    round_one_at: starts,
    staff_verified_by: "staff-b",
    staff_name: "Cổng B",
  };
  const complete = {
    ...row,
    id: "record-c",
    count: 2,
    completed_rounds: [1, 2],
    round_one_at: starts,
    round_two_at: ends,
    attendance_completed: true,
  };
  const rows = [row, partial, complete];
  it("uses historical methods, server completion and only applicable filters", () => {
    expect(resultMethods(rows, null, neither)).toEqual(both);
    expect(resultMethods([], both, neither)).toEqual(both);
    expect(resultMethods([], null, neither)).toEqual(neither);
    expect(
      resultMethods([{ ...row, required_methods: undefined }], null, neither),
    ).toEqual(selfOnly);
    expect(rows.map((r) => completionLabel(r, both))).toEqual([
      "Đã xác nhận tại cổng · Chưa hoàn thành Self Check-in",
      "Hoàn thành một phần",
      "Hoàn thành điểm danh",
    ]);
    expect(resultTotals(rows)).toEqual({ official: 3, gate: 3, completed: 1 });
    expect(staffOptions(rows)).toEqual([
      ["staff-a", "Cổng A"],
      ["staff-b", "Cổng B"],
    ]);
    expect(
      filterResults(
        rows,
        { ...allResults, completion: "no", round: "1" },
        both,
      ),
    ).toEqual([partial]);
    expect(
      filterResults(
        rows,
        { ...allResults, staff: "staff-a", round: "-2" },
        both,
      ),
    ).toEqual([row]);
    expect(filterResults(rows, { ...allResults, gate: "no" }, both)).toEqual(
      [],
    );
    const only = {
      ...row,
      required_methods: gateOnly,
      required_rounds: [],
      attendance_completed: true,
    };
    expect(completionLabel(only, gateOnly)).toBe("Hoàn thành điểm danh");
    expect(
      filterResults(
        [only],
        { ...allResults, completion: "yes", round: "1" },
        gateOnly,
      ),
    ).toEqual([only]);
  });
  it("normalizes a string MSSV, requires a reason only for ID changes and never sends attendance evidence", () => {
    expect(
      personalInfoSchema.safeParse({ ...row, student_id: "001a" }).success,
    ).toBe(true);
    expect(
      correctionInput(row, " Tên mới ", "001a", " Đối chiếu thẻ "),
    ).toEqual({
      p_record_id: row.id,
      p_revision: 4,
      p_name: "Tên mới",
      p_student_id: "001A",
      p_reason: "Đối chiếu thẻ",
    });
    expect(correctionInput(row, "Tên mới", "0001", "").p_reason).toBeNull();
    expect(() => correctionInput(row, row.full_name, "0001", "")).toThrow(
      "chưa thay đổi",
    );
    expect(() => correctionInput(row, row.full_name, "0002", "  ")).toThrow(
      "lý do",
    );
    expect(() => correctionInput(row, row.full_name, "!", "Đối chiếu")).toThrow(
      "định dạng",
    );
  });
  it("refuses stale or ambiguous writes, requires refresh before claiming an update", async () => {
    const updated = { ...row, student_id: "001A", revision: 5 };
    rpc
      .mockReturnValueOnce(response({ ok: false, error: "stale_record" }))
      .mockReturnValueOnce(response({ ok: true, record: row }))
      .mockReturnValueOnce(response({ ok: true, record: updated }));
    const save = () =>
      correctProfile(
        "fixture",
        row,
        row.full_name,
        "001a",
        "Đối chiếu",
        signal(),
      );
    await expect(save()).rejects.toMatchObject({ code: "stale_record" });
    await expect(save()).rejects.toMatchObject({ code: "stale_record" });
    await expect(save()).resolves.toEqual(updated);
    expect(rpc).toHaveBeenCalledWith("attendance_admin_correct_student_id", {
      p_code: "fixture",
      p_record_id: row.id,
      p_revision: 4,
      p_name: row.full_name,
      p_student_id: "001A",
      p_reason: "Đối chiếu",
    });
  });
  it("paginates history by stable record ID and separates unlinked attempts", async () => {
    const page = { edits: [], attempts: [], has_more: true };
    rpc.mockReturnValue(response(page));
    await attendanceHistory("fixture", row.id, 1, signal());
    await attendanceHistory("fixture", null, 0, signal());
    expect(rpc.mock.calls).toEqual([
      [
        "attendance_history",
        {
          p_code: "fixture",
          p_record_id: row.id,
          p_offset: historyPageSize,
          p_limit: historyPageSize,
        },
      ],
      [
        "attendance_history",
        {
          p_code: "fixture",
          p_record_id: null,
          p_offset: 0,
          p_limit: historyPageSize,
        },
      ],
    ]);
  });
});
