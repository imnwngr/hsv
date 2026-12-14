import { z } from "zod";

export const DEFAULT_ROUND_MINUTES = 10;
export const roundDurationMs = (config: { duration_minutes?: number }) =>
  (config.duration_minutes ?? 15) * 60_000;
export function attendanceTime(value: string) {
  const time = Date.parse(value);
  return Number.isFinite(time)
    ? new Date(time + 7 * 3600_000).toISOString().slice(11, 19)
    : value.startsWith("T")
      ? value.slice(1)
      : "";
}
export function attendanceDate(
  round: "round_one" | "round_two",
  starts?: string | null,
  ends?: string | null,
  durationMinutes = DEFAULT_ROUND_MINUTES,
) {
  const start = Date.parse(starts ?? ""),
    end = Date.parse(ends ?? "");
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    end <= start ||
    !Number.isInteger(durationMinutes) ||
    durationMinutes < 1 ||
    durationMinutes > 60
  )
    return "";
  const anchor =
    round === "round_one"
      ? start + (end - start) / 2 - durationMinutes * 30_000
      : end - durationMinutes * 60_000;
  return new Date(anchor + 7 * 3600_000).toISOString().slice(0, 10);
}
export function attendanceTimeOnEvent(
  time: string,
  round: "round_one" | "round_two",
  starts?: string | null,
  ends?: string | null,
  durationMinutes = DEFAULT_ROUND_MINUTES,
) {
  if (!time) return "";
  const date = attendanceDate(round, starts, ends, durationMinutes);
  if (!date || !/^([01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(time))
    return `T${time}`;
  return new Date(`${date}T${time}+07:00`).toISOString();
}
const methodsSchema = z
  .object({
    self_checkin: z.boolean(),
    staff_verified: z.boolean(),
  })
  .strict();
export type AttendanceMethods = z.infer<typeof methodsSchema>;
export type StaffWindow = { starts_at: string; ends_at: string };
export type StaffState = "disabled" | "not_open" | "open" | "closed";
const zonedTime = z.iso.datetime({ offset: true });
function validTime(value: string | undefined) {
  return (
    zonedTime.safeParse(value).success &&
    Number.isFinite(Date.parse(value ?? ""))
  );
}
const attendanceFields = z
  .object({
    enabled: z.boolean(),
    methods: methodsSchema.optional(),
    staff_verification: z
      .object({
        starts_at: z.string(),
        ends_at: z.string(),
      })
      .strict()
      .nullable()
      .optional(),
    duration_minutes: z.number().int().min(1).max(60).optional(),
    radius_m: z.number().int().min(10).max(1000),
    qr_seconds: z.number().int().min(3).max(60),
    latitude: z.number().min(-85).max(85).nullable(),
    longitude: z.number().min(-180).max(180).nullable(),
    pin_confirmed: z.boolean(),
    pin_source: z.string().max(5000),
    round_one: z.string(),
    round_two: z.string(),
  })
  .strict();
export type AttendanceConfig = z.infer<typeof attendanceFields>;

export function attendanceMethods(
  config?: AttendanceConfig | null,
): AttendanceMethods {
  return (
    config?.methods ?? {
      self_checkin: config?.enabled === true,
      staff_verified: false,
    }
  );
}
export function withAttendanceMethods(
  config: AttendanceConfig,
  methods: AttendanceMethods,
): AttendanceConfig {
  return {
    ...config,
    methods,
    enabled: methods.self_checkin || methods.staff_verified,
  };
}

// Normalize a wire payload only on input. A Staff-only event does not have to
// submit placeholder coordinates, a pin or Self rounds. Editors still get a
// complete dormant draft if the organizer later turns Self on.
export const attendanceSchema = z.preprocess(
  (raw: AttendanceConfig) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
    const methods = attendanceMethods(raw);
    const enabled =
      raw.enabled === undefined && raw.methods
        ? methods.self_checkin || methods.staff_verified
        : raw.enabled;
    if (methods.self_checkin) return { ...raw, enabled };
    return {
      ...{
        radius_m: 50,
        qr_seconds: 5,
        latitude: null,
        longitude: null,
        pin_confirmed: false,
        pin_source: "",
        round_one: "",
        round_two: "",
      },
      ...raw,
      enabled,
    };
  },
  attendanceFields.superRefine((config, context) => {
    const methods = attendanceMethods(config);
    if (config.enabled !== (methods.self_checkin || methods.staff_verified)) {
      context.addIssue({
        code: "custom",
        message: "Trạng thái điểm danh không khớp với phương thức đã chọn.",
      });
    }
    if (methods.staff_verified) {
      const gate = config.staff_verification;
      if (
        !gate ||
        !validTime(gate.starts_at) ||
        !validTime(gate.ends_at) ||
        Date.parse(gate.ends_at) <= Date.parse(gate.starts_at)
      ) {
        context.addIssue({
          code: "custom",
          message: "Chọn giờ mở và đóng cổng hợp lệ. Giờ đóng phải sau giờ mở.",
        });
      } else if (
        methods.self_checkin &&
        validTime(config.round_one) &&
        Date.parse(gate.starts_at) >=
          Date.parse(config.round_one) + roundDurationMs(config)
      ) {
        context.addIssue({
          code: "custom",
          message: "Cổng phải mở trước khi đợt tự điểm danh đầu tiên kết thúc.",
        });
      }
    }
    if (
      methods.self_checkin &&
      (!validTime(config.round_one) ||
        !validTime(config.round_two) ||
        Date.parse(config.round_one) + roundDurationMs(config) >
          Date.parse(config.round_two))
    ) {
      context.addIssue({
        code: "custom",
        message: "Hai đợt cần có múi giờ, theo thứ tự và không chồng nhau.",
      });
    }
  }),
);

export function attendanceWarning(config: AttendanceConfig): string | null {
  const methods = attendanceMethods(config);
  const gate = config.staff_verification;
  if (!methods.staff_verified || !methods.self_checkin || !gate) return null;
  const close = Date.parse(config.round_one) + roundDurationMs(config);
  return Date.parse(gate.starts_at) < close && Date.parse(gate.ends_at) > close
    ? "Người đến cuối giờ xác nhận có thể lỡ đợt tự điểm danh đầu tiên."
    : null;
}

export function staffStateAt(
  config: AttendanceConfig,
  serverTime: number,
): StaffState {
  const gate = config.staff_verification;
  if (
    !attendanceMethods(config).staff_verified ||
    !gate ||
    !Number.isFinite(serverTime) ||
    !validTime(gate.starts_at) ||
    !validTime(gate.ends_at) ||
    Date.parse(gate.starts_at) >= Date.parse(gate.ends_at)
  )
    return "disabled";
  if (serverTime < Date.parse(gate.starts_at)) return "not_open";
  return serverTime < Date.parse(gate.ends_at) ? "open" : "closed";
}
export type LocationSource = {
  maps_url: string;
  place_id: string;
  location_method?: string;
  venue_name: string;
  address: string;
  latitude: number | null;
  longitude: number | null;
};
export function locationSource(e: LocationSource) {
  return JSON.stringify([
    e.location_method ?? "url",
    e.maps_url,
    e.place_id,
    e.venue_name,
    e.address,
    e.latitude,
    e.longitude,
  ]);
}
export function defaultAttendance(
  starts?: string | null,
  ends?: string | null,
  durationMinutes = DEFAULT_ROUND_MINUTES,
): AttendanceConfig {
  const start = Date.parse(starts ?? ""),
    end = Date.parse(ends ?? "");
  const suitable =
    Number.isFinite(start) &&
    Number.isFinite(end) &&
    Number.isInteger(durationMinutes) &&
    durationMinutes >= 1 &&
    durationMinutes <= 60 &&
    end - start >= 3 * durationMinutes * 60_000 &&
    end - start <= 24 * 3600_000;
  return {
    enabled: false,
    duration_minutes: durationMinutes,
    radius_m: 50,
    qr_seconds: 5,
    latitude: null,
    longitude: null,
    pin_confirmed: false,
    pin_source: "",
    round_one: suitable
      ? new Date(
          start + (end - start) / 2 - durationMinutes * 30_000,
        ).toISOString()
      : "",
    round_two: suitable
      ? new Date(end - durationMinutes * 60_000).toISOString()
      : "",
  };
}
export function attendanceIssues(
  config: AttendanceConfig,
  e: LocationSource & {
    starts_at: string | null;
    ends_at: string | null;
    event_type?: string;
  },
) {
  const errors: string[] = [];
  const parsed = attendanceSchema.safeParse(config);
  if (!parsed.success) {
    const messages = parsed.error.issues
      .filter((issue) => issue.code === "custom")
      .map((issue) => issue.message);
    return messages.length
      ? messages
      : [
          "Kiểm tra cấu hình điểm danh: bán kính 10–1.000 m, chu kỳ QR 3–60 giây, thời lượng 1–60 phút và tọa độ hợp lệ.",
        ];
  }
  if (
    !attendanceMethods(parsed.data).self_checkin ||
    e.event_type === "congratulation"
  )
    return errors;
  if (
    !config.pin_confirmed ||
    config.latitude === null ||
    config.longitude === null ||
    config.pin_source !== locationSource(e)
  )
    errors.push("Kiểm tra và xác nhận ghim điểm danh cho địa điểm hiện tại.");
  const start = Date.parse(e.starts_at ?? ""),
    end = Date.parse(e.ends_at ?? "");
  const one = Date.parse(config.round_one),
    two = Date.parse(config.round_two);
  const duration = roundDurationMs(config);
  if (
    ![start, end, one, two].every(Number.isFinite) ||
    one < start ||
    two < start ||
    one + duration > end ||
    two + duration > end ||
    one + duration > two
  )
    errors.push(
      "Hai đợt phải theo thứ tự, không chồng nhau và nằm trong thời gian sự kiện.",
    );
  return errors;
}
export function roundAt(
  config: AttendanceConfig,
  serverTime: number,
): 1 | 2 | null {
  if (!config.enabled || !attendanceMethods(config).self_checkin) return null;
  for (const [index, time] of [config.round_one, config.round_two].entries()) {
    const open = Date.parse(time);
    if (serverTime >= open && serverTime < open + roundDurationMs(config))
      return (index + 1) as 1 | 2;
  }
  return null;
}
export function distanceMeters(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
) {
  const rad = Math.PI / 180;
  const value =
    Math.sin(((a.latitude - b.latitude) * rad) / 2) ** 2 +
    Math.cos(a.latitude * rad) *
      Math.cos(b.latitude * rad) *
      Math.sin(((a.longitude - b.longitude) * rad) / 2) ** 2;
  return 6_371_000 * 2 * Math.asin(Math.min(1, Math.sqrt(value)));
}
export interface PositionFix {
  latitude: number;
  longitude: number;
  accuracy: number;
  captured_at: string;
}
export function positionIssue(
  fix: PositionFix,
  pin: { latitude: number; longitude: number },
  radius: number,
  serverTime: number,
) {
  const age = serverTime - Date.parse(fix.captured_at);
  if (
    ![fix.latitude, fix.longitude].every(Number.isFinite) ||
    Math.abs(fix.latitude) > 90 ||
    Math.abs(fix.longitude) > 180
  )
    return "location_required";
  if (!Number.isFinite(age) || age < -5000 || age > 30_000)
    return "location_stale";
  if (
    !Number.isFinite(fix.accuracy) ||
    fix.accuracy <= 0 ||
    fix.accuracy > Math.min(50, radius / 2)
  )
    return "location_inaccurate";
  if (!(distanceMeters(fix, pin) <= radius)) return "outside_radius";
  return null;
}
export function validPosition(...input: Parameters<typeof positionIssue>) {
  return positionIssue(...input) === null;
}
export interface AttendanceRecord {
  id: string;
  event_id: string;
  invitation_id: string | null;
  full_name: string;
  student_id: string;
  round_one_at: string | null;
  round_two_at: string | null;
  count: number;
  // Older servers provide only Self timestamps. New servers return the frozen
  // requirements and completion; never derive v2 completion from count.
  staff_verified?: boolean;
  staff_verified_at?: string | null;
  required_methods?: AttendanceMethods;
  required_rounds?: number[];
  completed_rounds?: number[];
  attendance_completed?: boolean;
  revision?: number;
  updated_at: string;
}
export interface AttendanceStatus {
  eligible: boolean;
  version?: number;
  methods?: AttendanceMethods;
  staff_verification?: StaffWindow | null;
  staff_state?: StaffState;
  round_one?: string | null;
  round_two?: string | null;
  duration_minutes?: number;
  server_time: string;
  round: 1 | 2 | null;
  closes_at: string | null;
  radius_m?: number;
  latitude?: number;
  longitude?: number;
}
export function completedAttendance(record: AttendanceRecord) {
  if (record.attendance_completed !== undefined)
    return record.attendance_completed;
  // Only the pre-v2 payload lacks requirements; both timestamps were mandatory.
  return (
    !record.required_methods && !!record.round_one_at && !!record.round_two_at
  );
}
export const personalInfoSchema = z.object({
  full_name: z
    .string()
    .trim()
    .min(2, "Nhập họ tên đầy đủ.")
    .max(120, "Họ tên tối đa 120 ký tự."),
  student_id: z
    .string()
    .trim()
    .toUpperCase()
    .regex(
      /^[A-Z0-9][A-Z0-9._-]{2,29}$/,
      "MSSV gồm 3–30 chữ hoặc số, dấu chấm, gạch ngang, gạch dưới.",
    ),
});
