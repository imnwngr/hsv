import type { AttendanceRecord, AttendanceStatus } from "./model";

const hcm = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});
export const displayTime = (time?: string | null) =>
  time && Number.isFinite(Date.parse(time))
    ? hcm.format(new Date(time))
    : "Chưa có giờ";

export function displayGateWindow(start: string, end: string) {
  const a = Date.parse(start);
  const b = Date.parse(end);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return "Chưa có giờ";
  const zone = "Asia/Ho_Chi_Minh";
  const day = new Intl.DateTimeFormat("vi-VN", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const hours = new Intl.DateTimeFormat("vi-VN", {
    timeZone: zone,
    hour: "2-digit",
    minute: "2-digit",
    second: a % 60_000 || b % 60_000 ? "2-digit" : undefined,
    hourCycle: "h23",
  });
  return day.format(a) === day.format(b)
    ? `${hours.format(a)} – ${hours.format(b)} · ${day.format(a)}`
    : `${hours.format(a)} ${day.format(a)} đến ${hours.format(b)} ${day.format(b)}`;
}

// Anchor deadlines to monotonic time at request start. Network delay can
// shorten, never extend, the time a QR remains on screen.
export function serverDeadline(
  started: number,
  serverTime: string,
  ...ends: (string | null | undefined)[]
) {
  const end = Math.min(...ends.map((time) => Date.parse(time ?? "")));
  const deadline = started + end - Date.parse(serverTime);
  return Number.isFinite(deadline) ? deadline : 0;
}

export function roundDone(record: AttendanceRecord, round: number) {
  return (
    record.completed_rounds?.includes(round) ??
    Boolean(
      round === 1 ? record.round_one_at : round === 2 && record.round_two_at,
    )
  );
}

export function roundProgress(status: AttendanceStatus | null, round: number) {
  if (!status?.eligible || status.methods?.self_checkin === false)
    return "Tạm ngừng tiếp nhận";
  if (status.round === round) return `Đợt ${round} đang mở.`;
  const start = round === 1 ? status.round_one : status.round_two;
  if (!start) return `Chưa ghi nhận đợt ${round}`;
  const now = Date.parse(status.server_time);
  if (now < Date.parse(start)) return `Chưa đến giờ điểm danh đợt ${round}`;
  if (now >= Date.parse(start) + (status.duration_minutes ?? 15) * 60_000)
    return `Đợt ${round} đã kết thúc`;
  return `Chưa ghi nhận đợt ${round}`;
}
