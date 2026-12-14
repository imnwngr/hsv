import { z } from "zod";
import { attendanceFailureCode, attendanceRpc } from "./api";

const timestamp = z
  .string()
  .refine((value) => Number.isFinite(Date.parse(value)));
const count = z.number().int().nonnegative();
const gate = z.object({
  ok: z.literal(true),
  code: z.string(),
  title: z.string(),
  server_time: timestamp,
  staff_state: z.enum(["disabled", "not_open", "open", "closed"]),
  staff_verification: z
    .object({ starts_at: timestamp, ends_at: timestamp })
    .nullable(),
  verified_count: count,
});
const preview = z.object({
  ok: z.literal(true),
  pending_id: z.string().min(1),
  revision: count,
  preview_id: z.string().min(1),
  full_name: z.string().min(1),
  student_id: z.string().min(1),
  server_time: timestamp,
  expires_at: timestamp,
});
const receipt = z.object({
  ok: z.literal(true),
  verified_at: timestamp,
  verified_count: count,
  replayed: z.boolean(),
});
const rejection = z.object({
  ok: z.literal(false),
  error: z.string().min(1).max(64),
});
export type ScanFailure = z.infer<typeof rejection> & { uncertain?: boolean };
export type StaffPreview = z.infer<typeof preview>;
export type StaffReceipt = z.infer<typeof receipt>;

// Project to the fields the operator actually needs. Do not retain raw
// responses, exception messages or any scanner payload in a query cache.
async function request<T>(
  name: string,
  body: Record<string, unknown>,
  shape: z.ZodType<T>,
  signal?: AbortSignal,
): Promise<T | ScanFailure> {
  try {
    const data = await attendanceRpc<unknown>(name, body, signal);
    const parsed = shape.safeParse(data);
    if (parsed.success) return parsed.data;
    const failure = rejection.safeParse(data);
    if (failure.success) return failure.data;
    return { ok: false, error: "internal_error", uncertain: true };
  } catch (error) {
    return { ok: false, error: attendanceFailureCode(error), uncertain: true };
  }
}

export async function scannerStatus(code: string, signal?: AbortSignal) {
  const started = performance.now();
  const result = await request(
    "attendance_scanner_status",
    { p_code: code },
    gate,
    signal,
  );
  if (!result.ok) return result;
  if (result.code !== code) return { ok: false as const, error: "wrong_event" };
  const schedule = result.staff_verification;
  const server = Date.parse(result.server_time);
  if (
    result.staff_state !== "disabled" &&
    (!schedule ||
      Date.parse(schedule.starts_at) >= Date.parse(schedule.ends_at) ||
      (result.staff_state === "open" &&
        Date.parse(schedule.starts_at) > server))
  ) {
    return { ok: false as const, error: "internal_error" };
  }
  // A conservative local timeout only *stops* the camera. Only a new server
  // response may open the gate, never the device's wall clock.
  return {
    ...result,
    closes: schedule ? started + (Date.parse(schedule.ends_at) - server) : 0,
    opens: schedule ? started + (Date.parse(schedule.starts_at) - server) : 0,
  };
}
export type ScannerStatus = Awaited<ReturnType<typeof scannerStatus>>;

export function previewStaffQr(
  code: string,
  token: string,
  signal?: AbortSignal,
) {
  return request(
    "attendance_staff_preview",
    { p_code: code, p_token: token },
    preview,
    signal,
  );
}

// Generate once per explicit confirmation click. A user-initiated recheck
// repeats the very same arguments, even if the QR or gate has since expired.
export function staffOperation(
  code: string,
  token: string,
  value: StaffPreview,
) {
  return {
    p_code: code,
    p_token: token,
    p_pending_id: value.pending_id,
    p_revision: value.revision,
    p_preview_id: value.preview_id,
    p_operation_id: crypto.randomUUID(),
  };
}
export type StaffOperation = ReturnType<typeof staffOperation>;
export function confirmStaffQr(operation: StaffOperation) {
  return request("attendance_staff_confirm", operation, receipt);
}
