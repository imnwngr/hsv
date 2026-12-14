import { getEvent } from "../events/api";
import {
  attendanceRpc,
  attendanceResults,
  attendanceFailureCode,
  type AttendanceAdminRecord,
} from "./api";
import { AttendanceFailure } from "./attendanceErrors";
import { attendanceMethods, personalInfoSchema } from "./model";
import {
  needsV2,
  readAttendanceSupport,
  readRequirements,
} from "./configPolicy";
import { resultMethods } from "./resultModel";

export interface PendingCheckin {
  id: string;
  full_name: string;
  student_id: string;
  invitation_id: string;
  created_at: string;
  expires_at: string;
}
export type ProfileEdit = AttendanceAdminRecord["history"][number] & {
  kind?: "student_name" | "admin_name" | "student_id" | null;
  actor_id?: string | null;
  reason?: string | null;
};
export interface AttendanceAttempt {
  id: string | number;
  operation_id: string | null;
  replayed: boolean;
  method: "self_checkin" | "staff_verified";
  round: number | null;
  student_id: string | null;
  server_time: string;
  captured_at: string | null;
  fixation: { latitude?: number; longitude?: number; accuracy?: number } | null;
  distance_m: number | null;
  client_ip: string | null;
  user_agent: string | null;
  actor_id: string | null;
  outcome: "success" | "rejected" | "error";
  error_code: string | null;
}
export type HistoryPage = {
  edits: ProfileEdit[];
  attempts: AttendanceAttempt[];
  has_more: boolean;
};

export async function resultsSnapshot(code: string, signal: AbortSignal) {
  const support = await readAttendanceSupport(signal);
  const [event, rows, frozen] = await Promise.all([
    getEvent(code),
    attendanceResults(code),
    support.version === 2 ? readRequirements(code, signal) : null,
  ]);
  if (!event || event.event_type === "congratulation")
    throw new AttendanceFailure("event_unavailable");
  const current = attendanceMethods(event.attendance_config);
  if (support.version === 1 && needsV2(event.attendance_config))
    throw new AttendanceFailure("unsupported_backend");
  if (
    support.version === 2 &&
    rows.some(
      (r) =>
        !r.required_methods ||
        !Array.isArray(r.required_rounds) ||
        !Array.isArray(r.completed_rounds) ||
        typeof r.attendance_completed !== "boolean" ||
        !Number.isSafeInteger(r.revision),
    )
  )
    throw new AttendanceFailure("unsupported_backend");
  return {
    title: event.title,
    rows,
    version: support.version,
    methods: resultMethods(rows, frozen, current),
    pendingAvailable:
      support.version === 2 &&
      current.staff_verified &&
      event.status === "published",
    paused:
      event.status !== "published" ||
      (!current.self_checkin && !current.staff_verified),
  };
}

export async function pendingCheckins(code: string, signal: AbortSignal) {
  const rows = await attendanceRpc<PendingCheckin[]>(
    "attendance_pending",
    { p_code: code },
    signal,
  );
  if (!Array.isArray(rows)) throw new AttendanceFailure("internal_error");
  return rows;
}

export const historyPageSize = 20;
export async function attendanceHistory(
  code: string,
  record: string | null,
  page: number,
  signal: AbortSignal,
) {
  const history = await attendanceRpc<HistoryPage>(
    "attendance_history",
    {
      p_code: code,
      p_record_id: record,
      p_offset: page * historyPageSize,
      p_limit: historyPageSize,
    },
    signal,
  );
  if (
    !history ||
    !Array.isArray(history.edits) ||
    !Array.isArray(history.attempts) ||
    typeof history.has_more !== "boolean"
  )
    throw new AttendanceFailure("internal_error");
  return history;
}

export function correctionInput(
  row: AttendanceAdminRecord,
  name: string,
  studentId: string,
  reason: string,
) {
  const parsed = personalInfoSchema.safeParse({
    full_name: name,
    student_id: studentId,
  });
  if (!parsed.success)
    throw new AttendanceFailure(
      parsed.error.issues[0].path[0] === "student_id"
        ? "invalid_student_id"
        : "invalid_name",
    );
  if (!Number.isSafeInteger(row.revision))
    throw new AttendanceFailure("stale_record");
  const idChanged = row.student_id !== parsed.data.student_id;
  if (!idChanged && parsed.data.full_name === row.full_name)
    throw new AttendanceFailure("no_change");
  if ((idChanged && !reason.trim()) || reason.trim().length > 1000)
    throw new AttendanceFailure("correction_reason_required");
  return {
    p_record_id: row.id,
    p_revision: row.revision,
    p_name: parsed.data.full_name,
    p_student_id: parsed.data.student_id,
    p_reason: reason.trim() || null,
  };
}

export async function correctProfile(
  code: string,
  row: AttendanceAdminRecord,
  name: string,
  studentId: string,
  reason: string,
  signal: AbortSignal,
) {
  const input = correctionInput(row, name, studentId, reason);
  const result = await attendanceRpc<{
    ok: boolean;
    error?: string;
    record?: AttendanceAdminRecord;
  }>("attendance_admin_correct_student_id", { p_code: code, ...input }, signal);
  if (!result?.ok)
    throw new AttendanceFailure(attendanceFailureCode({ code: result?.error }));
  const saved = result.record;
  if (
    !saved ||
    saved.id !== row.id ||
    saved.event_id !== row.event_id ||
    saved.student_id !== input.p_student_id ||
    saved.full_name !== input.p_name ||
    saved.revision !== row.revision! + 1
  )
    throw new AttendanceFailure("stale_record");
  return saved;
}
