import { db } from "../../lib/supabase";
import { completedAttendance } from "./model";
import { AttendanceFailure, attendanceFailureCode } from "./attendanceErrors";
import { qrPurpose } from "./qr";
export {
  attendanceErrorMessage,
  attendanceFailureCode,
} from "./attendanceErrors";
import type {
  AttendanceMethods,
  AttendanceConfig,
  AttendanceRecord,
  AttendanceStatus,
  PositionFix,
} from "./model";
export interface BrowserKey {
  id: string;
  secret: string;
}
export const storageName = (eventId: string) =>
  `hsv.attendance.key.v1.${eventId}`;
export async function browserKey(
  eventId: string,
  create = false,
): Promise<BrowserKey | null> {
  try {
    if (!navigator.locks) throw new AttendanceFailure("storage_unavailable");
    return await navigator.locks.request(storageName(eventId), () =>
      storedKey(eventId, create),
    );
  } catch {
    throw new AttendanceFailure("storage_unavailable");
  }
}
function storedKey(eventId: string, create: boolean): BrowserKey | null {
  const storage = window.localStorage;
  const name = storageName(eventId);
  const raw = storage.getItem(name);
  if (raw !== null) {
    const key = JSON.parse(raw) as BrowserKey;
    if (
      typeof key?.id !== "string" ||
      typeof key?.secret !== "string" ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(key.id) ||
      !/^[0-9a-f]{64}$/.test(key.secret)
    )
      throw Error("Không sử dụng được khóa điểm danh đã lưu.");
    // A write/read probe tests storage availability, not private-browsing mode.
    storage.setItem(name, raw);
    if (storage.getItem(name) !== raw)
      throw Error("Không lưu được khóa điểm danh.");
    return key;
  }
  if (!create) return null;
  const key = {
    id: crypto.randomUUID(),
    secret: Array.from(crypto.getRandomValues(new Uint8Array(32)), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join(""),
  };
  storage.setItem(name, JSON.stringify(key));
  if (storage.getItem(name) !== JSON.stringify(key))
    throw Error("Không lưu được khóa điểm danh.");
  return key;
}
export async function attendanceRpc<T>(
  name: string,
  body: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, 10_000);
  if (signal?.aborted) abort();
  signal?.addEventListener("abort", abort, { once: true });
  try {
    const { data, error, status } = await db()
      .rpc(name, body)
      .abortSignal(controller.signal);
    if (controller.signal.aborted) throw new AttendanceFailure("timeout");
    if (error) {
      if (status === 401) throw new AttendanceFailure("session_expired");
      if (status === 403) throw new AttendanceFailure("permission_denied");
      throw new AttendanceFailure(attendanceFailureCode(error));
    }
    return data as T;
  } catch (error) {
    throw new AttendanceFailure(
      controller.signal.aborted ? "timeout" : attendanceFailureCode(error),
    );
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

const auth = (code: string, key: BrowserKey) => ({
  p_code: code,
  p_browser_id: key.id,
  p_secret: key.secret,
});
export const attendanceStatus = (
  code: string,
  alias: string,
  signal?: AbortSignal,
) =>
  attendanceRpc<AttendanceStatus>(
    "attendance_status",
    { p_code: code, p_alias: alias },
    signal,
  );
export async function ownAttendance(
  code: string,
  key: BrowserKey,
  signal?: AbortSignal,
) {
  const row = await attendanceRpc<AttendanceRecord | null>(
    "attendance_own",
    auth(code, key),
    signal,
  );
  if (row && (!row.id || !row.student_id || !row.full_name))
    throw new AttendanceFailure("invalid_credential");
  return row;
}
export const editAttendance = (
  code: string,
  key: BrowserKey,
  name: string,
  student: string,
) =>
  attendanceRpc<{ ok: boolean; error?: string; record?: AttendanceRecord }>(
    "attendance_edit",
    {
      ...auth(code, key),
      p_name: name,
      p_student_id: student,
    },
  );
export const submitAttendance = (
  code: string,
  alias: string,
  key: BrowserKey,
  name: string,
  student: string,
  token: string,
  position: PositionFix,
) =>
  attendanceRpc<{
    ok: boolean;
    error?: string;
    round?: 1 | 2;
    record?: AttendanceRecord;
  }>("attendance_submit", {
    ...auth(code, key),
    p_alias: alias,
    p_name: name,
    p_student_id: student,
    p_token: token,
    p_position: position,
  });
export interface PendingCheckin {
  id: string;
  revision: number;
  full_name: string;
  student_id: string;
  expires_at: string;
  token_expires_at: string | null;
}
export type GateResponse =
  | { ok: false; error: string }
  | { ok: true; server_time: string; state: "none" | "expired" }
  | {
      ok: true;
      server_time: string;
      state: "pending";
      pending: PendingCheckin;
      token?: string;
    }
  | {
      ok: true;
      server_time: string;
      state: "verified";
      record: AttendanceRecord;
    };

export const staffStatus = (
  code: string,
  alias: string,
  key: BrowserKey,
  signal?: AbortSignal,
) =>
  attendanceRpc<GateResponse>(
    "attendance_staff_status",
    { ...auth(code, key), p_alias: alias },
    signal,
  );
export const requestStaffQr = (
  code: string,
  alias: string,
  key: BrowserKey,
  name: string,
  student: string,
) =>
  attendanceRpc<GateResponse>("attendance_request_staff_qr", {
    ...auth(code, key),
    p_alias: alias,
    p_name: name,
    p_student_id: student,
  });
export const refreshStaffQr = (
  code: string,
  alias: string,
  key: BrowserKey,
  pending: PendingCheckin,
) =>
  attendanceRpc<GateResponse>("attendance_refresh_staff_qr", {
    ...auth(code, key),
    p_alias: alias,
    p_pending_id: pending.id,
    p_revision: pending.revision,
  });

export interface DisplayState {
  title: string;
  server_time: string;
  round: 1 | 2 | null;
  token: string | null;
  expires_at?: string;
  closes_at?: string;
  qr_seconds?: number;
  config?: AttendanceConfig | null;
}
export async function attendanceDisplay(code: string, signal?: AbortSignal) {
  const state = await attendanceRpc<
    DisplayState & { ok?: boolean; error?: string }
  >("attendance_display", { p_code: code }, signal);
  if (!state) throw new AttendanceFailure("event_unavailable");
  if (state.ok === false)
    throw new AttendanceFailure(attendanceFailureCode({ code: state.error }));
  if (state.token && qrPurpose(state.token) !== "self")
    throw new AttendanceFailure("wrong_qr_type");
  return state;
}
export interface AttendanceAdminRecord extends AttendanceRecord {
  staff_verified_by?: string | null;
  staff_name?: string | null;
  history: {
    id: number;
    changed_at: string;
    old_name: string;
    old_student_id: string;
    new_name: string;
    new_student_id: string;
  }[];
}
export async function attendanceResults(code: string) {
  const rows = await attendanceRpc<
    AttendanceAdminRecord[] | { error?: string }
  >("attendance_results", { p_code: code });
  if (!Array.isArray(rows))
    throw new AttendanceFailure(attendanceFailureCode({ code: rows?.error }));
  return rows;
}

// Pick CSV fields explicitly. Never serialize raw result, pending or audit objects.
export function attendanceCsv(
  rows: AttendanceAdminRecord[],
  methods?: AttendanceMethods,
) {
  const cell = (value: string | number | null | undefined) => {
    let text = String(value ?? "");
    if (/^[\t\r\n]|^\s*[=+\-@]/u.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const iso = (value?: string | null) => {
    if (!value || !Number.isFinite(Date.parse(value))) return "";
    return new Date(value).toISOString().replace(".000Z", "Z");
  };
  const selected = rows[0]?.required_methods ??
    methods ?? { self_checkin: true, staff_verified: false };
  return (
    "\ufeff" +
    [
      [
        "ID",
        "Họ tên",
        "MSSV",
        "Số đợt",
        "Đợt 1 (UTC)",
        "Đợt 2 (UTC)",
        "ID thiệp",
        ...(selected.staff_verified
          ? ["Xác nhận tại cổng", "Giờ xác nhận (UTC)", "Người xác nhận"]
          : []),
        ...(selected.self_checkin
          ? ["Trạng thái đợt 1", "Trạng thái đợt 2"]
          : []),
        "Kết quả",
      ],
      ...rows.map((r) => [
        r.id,
        r.full_name,
        r.student_id,
        selected.self_checkin ? r.count : "",
        selected.self_checkin ? iso(r.round_one_at) : "",
        selected.self_checkin ? iso(r.round_two_at) : "",
        r.invitation_id,
        ...(selected.staff_verified
          ? [
              r.staff_verified ? "Đã xác nhận" : "Chưa xác nhận",
              iso(r.staff_verified_at),
              r.staff_name || r.staff_verified_by || "",
            ]
          : []),
        ...(selected.self_checkin
          ? [1, 2].map((round) => {
              if (r.required_rounds && !r.required_rounds.includes(round))
                return "";
              const done =
                r.completed_rounds?.includes(round) ??
                !!(round === 1 ? r.round_one_at : r.round_two_at);
              return done ? "Đã ghi nhận" : "Chưa ghi nhận";
            })
          : []),
        completedAttendance(r) ? "Hoàn thành điểm danh" : "Chưa hoàn thành",
      ]),
    ]
      .map((row) => row.map(cell).join(","))
      .join("\r\n")
  );
}
