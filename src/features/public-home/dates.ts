import type { ClubEvent } from "../../types/domain";

const calendar = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});
const time = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function dayKey(timestamp: number) {
  return Number.isFinite(timestamp) ? calendar.format(timestamp) : "";
}

export function validDay(value: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  // Keep a whole week of headroom at both ISO year boundaries.
  if (value < "1900-01-01" || value > "9998-12-31") return false;
  const date = new Date(value + "T00:00:00Z");
  return (
    Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value
  );
}

// UTC arithmetic on civil dates avoids borrowing the browser's time zone.
export function shiftDay(day: string, distance: number) {
  const date = new Date(day + "T00:00:00Z");
  date.setUTCDate(date.getUTCDate() + distance);
  return date.toISOString().slice(0, 10);
}

export function mondayFor(day: string) {
  const weekday = new Date(day + "T00:00:00Z").getUTCDay();
  return shiftDay(day, -((weekday + 6) % 7));
}

export function eventOnDay(event: ClubEvent, day: string) {
  if (event.event_type === "congratulation")
    return dayKey(Date.parse(event.created_at)) === day;
  if (!event.starts_at || !event.ends_at) return false;
  const start = Date.parse(event.starts_at);
  const end = Date.parse(event.ends_at);
  const midnight = Date.parse(day + "T00:00:00+07:00");
  // Like eventStatus, use a half-open range: midnight endings do not
  // generate an extra event on the following day.
  return end > start && start < midnight + 86400000 && end > midnight;
}

export function eventWhen(event: ClubEvent) {
  const greeting = event.event_type === "congratulation";
  const at = Date.parse(greeting ? event.created_at : event.starts_at || "");
  const day = dayKey(at);
  if (!day || (!greeting && !event.ends_at))
    return greeting ? "Thiệp chúc" : "Chưa có lịch";
  const date = day.split("-").reverse().join("/");
  if (greeting) return "Ngày tạo: " + date;
  const from = date + " · " + time.format(at);
  const ends = Date.parse(event.ends_at || "");
  const endDay = dayKey(ends);
  return endDay && endDay !== day && ends > at
    ? from +
        " đến " +
        endDay.split("-").reverse().join("/") +
        " · " +
        time.format(ends)
    : from;
}

export function eventWhere(event: ClubEvent) {
  return event.event_type === "congratulation"
    ? ""
    : event.venue_name?.trim() ||
        event.address?.trim() ||
        "Địa điểm sẽ được thông báo";
}
