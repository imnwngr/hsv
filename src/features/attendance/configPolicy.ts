import { db } from "../../lib/supabase";
import {
  attendanceMethods,
  defaultAttendance,
  withAttendanceMethods,
  type AttendanceConfig,
  type AttendanceMethods,
  type StaffWindow,
} from "./model";

export interface AttendanceSupport {
  version: 1 | 2;
  duration: boolean;
}

export const upgradeRequired =
  "Máy chủ chưa hỗ trợ đầy đủ Attendance 2.0 và vai trò Staff. Chưa lưu thay đổi điểm danh.";

export async function readAttendanceSupport(
  signal?: AbortSignal,
): Promise<AttendanceSupport> {
  const timeout = AbortSignal.timeout(10_000);
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const { data, error } = await db()
    .rpc("attendance_capabilities")
    .abortSignal(abort);
  if (error || !data)
    throw new Error(
      "Không kiểm tra được phiên bản điểm danh. Kiểm tra kết nối và thử lại.",
    );
  if (data.version === 1)
    return { version: 1, duration: data.duration_minutes === true };
  if (
    data.version !== 2 ||
    data.duration_minutes !== true ||
    data.staff_verified !== true ||
    data.audit !== true ||
    data.student_locked !== true
  )
    throw new Error(upgradeRequired);
  const roles = await db().rpc("account_role_capabilities").abortSignal(abort);
  if (
    roles.error ||
    roles.data?.version !== 2 ||
    roles.data.staff !== true ||
    roles.data.admin_assignment !== true ||
    roles.data.last_admin_guard !== true
  )
    throw new Error(upgradeRequired);
  return { version: 2, duration: true };
}

export async function readRequirements(
  code: string,
  signal: AbortSignal,
): Promise<AttendanceMethods | null> {
  const { data, error } = await db()
    .rpc("attendance_requirements", { p_code: code })
    .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(10_000)]));
  if (
    error ||
    (data !== null &&
      (typeof data?.self_checkin !== "boolean" ||
        typeof data?.staff_verified !== "boolean" ||
        (!data.self_checkin && !data.staff_verified)))
  )
    throw new Error(
      "Chưa kiểm tra được tiêu chí điểm danh đã chốt. Tải lại để kiểm tra.",
    );
  return data;
}

export function needsV2(config?: AttendanceConfig | null) {
  return (
    !!config &&
    (config.methods !== undefined || config.staff_verification !== undefined)
  );
}

export function suggestedGate(
  eventStart: string | null,
  firstRound?: string,
): StaffWindow {
  const start = Date.parse(eventStart ?? "");
  const first = Date.parse(firstRound ?? "");
  if (!Number.isFinite(start) && !Number.isFinite(first))
    return { starts_at: "", ends_at: "" };
  const close = Math.min(...[start, first].filter(Number.isFinite));
  return {
    starts_at: new Date(close - 30 * 60_000).toISOString(),
    ends_at: new Date(close).toISOString(),
  };
}

export function toggleMethod(
  config: AttendanceConfig,
  field: keyof AttendanceMethods,
  checked: boolean,
  eventStart: string | null,
  frozen: AttendanceMethods | null,
  version: AttendanceSupport["version"],
): AttendanceConfig {
  if (version === 1 && (field === "staff_verified" || needsV2(config)))
    return config;
  if (frozen && !frozen[field]) return config;
  const methods = frozen
    ? checked
      ? frozen
      : { self_checkin: false, staff_verified: false }
    : { ...attendanceMethods(config), [field]: checked };
  const next =
    version === 1
      ? { ...config, enabled: methods.self_checkin }
      : withAttendanceMethods(config, methods);
  if (methods.staff_verified && !next.staff_verification) {
    next.staff_verification = suggestedGate(
      eventStart,
      methods.self_checkin ? config.round_one : undefined,
    );
  }
  // Invalid, now hidden number inputs must not trap an organizer in Self mode.
  if (!methods.self_checkin) {
    const valid = (value: number, min: number, max: number) =>
      Number.isInteger(value) && value >= min && value <= max;
    if (
      next.latitude == null ||
      next.longitude == null ||
      !Number.isFinite(next.latitude) ||
      !Number.isFinite(next.longitude) ||
      Math.abs(next.latitude) > 85 ||
      Math.abs(next.longitude) > 180
    ) {
      next.latitude = null;
      next.longitude = null;
      next.pin_confirmed = false;
      next.pin_source = "";
    }
    if (!valid(next.radius_m, 10, 1000)) next.radius_m = 50;
    if (!valid(next.qr_seconds, 3, 60)) next.qr_seconds = 5;
    if (
      next.duration_minutes !== undefined &&
      !valid(next.duration_minutes, 1, 60)
    )
      next.duration_minutes = 10;
  }
  return next;
}

// Removing a tentative method choice must restore an initially null form
// without discarding any deliberately edited, now dormant settings.
export function isDefaultAttendance(
  config: AttendanceConfig,
  start: string | null,
  end: string | null,
) {
  const methods = attendanceMethods(config);
  if (config.enabled || methods.self_checkin || methods.staff_verified)
    return false;
  const defaults = defaultAttendance(start, end);
  const keys = Object.keys(defaults) as (keyof AttendanceConfig)[];
  if (!keys.every((key) => config[key] === defaults[key])) return false;
  const gate = config.staff_verification;
  if (!gate) return true;
  const proposed = suggestedGate(start, defaults.round_one);
  return (
    gate.starts_at === proposed.starts_at && gate.ends_at === proposed.ends_at
  );
}
