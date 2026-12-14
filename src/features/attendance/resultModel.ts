import type { AttendanceAdminRecord } from "./api";
import { completedAttendance, type AttendanceMethods } from "./model";
import { roundDone } from "./attendanceProgress";

export type ResultFilter = {
  completion: "" | "yes" | "no";
  gate: "" | "yes" | "no";
  staff: string;
  round: "" | "1" | "2" | "-1" | "-2";
};
export const allResults: ResultFilter = {
  completion: "",
  gate: "",
  staff: "",
  round: "",
};

export function resultMethods(
  rows: AttendanceAdminRecord[],
  frozen: AttendanceMethods | null,
  current: AttendanceMethods,
): AttendanceMethods {
  // Legacy results predate frozen requirements and only represent Self,
  // even if the organizer has since paused the event.
  return (
    rows[0]?.required_methods ??
    frozen ??
    (rows.length ? { self_checkin: true, staff_verified: false } : current)
  );
}

export function completionLabel(
  row: AttendanceAdminRecord,
  methods: AttendanceMethods,
) {
  if (completedAttendance(row)) return "Hoàn thành điểm danh";
  if (
    methods.self_checkin &&
    (row.required_rounds ?? [1, 2]).some((round) => roundDone(row, round))
  )
    return "Hoàn thành một phần";
  if (methods.self_checkin && methods.staff_verified && row.staff_verified)
    return "Đã xác nhận tại cổng · Chưa hoàn thành Self Check-in";
  return "Chưa hoàn thành";
}

export function staffOptions(rows: AttendanceAdminRecord[]) {
  const labels = new Map<string, string>();
  for (const row of rows) {
    if (row.staff_verified && row.staff_verified_by)
      labels.set(
        row.staff_verified_by,
        row.staff_name || row.staff_verified_by,
      );
  }
  return [...labels.entries()].sort((a, b) => a[1].localeCompare(b[1], "vi"));
}

export function filterResults(
  rows: AttendanceAdminRecord[],
  filter: ResultFilter,
  methods: AttendanceMethods,
) {
  return rows.filter((row) => {
    if (
      filter.completion &&
      completedAttendance(row) !== (filter.completion === "yes")
    )
      return false;
    if (methods.staff_verified) {
      if (filter.gate && !!row.staff_verified !== (filter.gate === "yes"))
        return false;
      if (
        filter.staff &&
        (!row.staff_verified || row.staff_verified_by !== filter.staff)
      )
        return false;
    }
    if (methods.self_checkin && filter.round) {
      const round = Math.abs(Number(filter.round));
      if (row.required_rounds && !row.required_rounds.includes(round))
        return false;
      if (roundDone(row, round) !== Number(filter.round) > 0) return false;
    }
    return true;
  });
}

export function resultTotals(rows: AttendanceAdminRecord[]) {
  return {
    official: rows.length,
    gate: rows.filter((r) => r.staff_verified === true).length,
    completed: rows.filter(completedAttendance).length,
  };
}
