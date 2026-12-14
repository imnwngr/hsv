import { db } from "../../lib/supabase";
import type { ClubEvent } from "../../types/domain";
import type { AttendanceMethods, StaffState } from "../attendance/model";

// Unlike an editor's ClubEvent, this projection contains no draft, guest,
// location, content or attendee fields. It must never feed a save operation.
type StaffListing = Pick<
  ClubEvent,
  "id" | "title" | "code" | "starts_at" | "ends_at"
> & {
  methods: AttendanceMethods;
  staff_state: StaffState;
};
export type StaffEvent = StaffListing & {
  event_type: "invitation";
  status: "published";
  duplicated_from_id?: never;
};
export type DashboardEvent = ClubEvent | StaffEvent;

export async function staffEvents(signal: AbortSignal): Promise<StaffEvent[]> {
  const { data, error } = await db()
    .rpc("attendance_staff_events")
    .abortSignal(AbortSignal.any([signal, AbortSignal.timeout(12_000)]));
  if (error || !Array.isArray(data))
    throw new Error(
      "Không tải được danh sách cổng. Kiểm tra kết nối và quyền Staff rồi thử lại.",
    );
  return (data as StaffListing[]).map(
    ({ id, title, code, starts_at, ends_at, methods, staff_state }) => ({
      id,
      title,
      code,
      starts_at,
      ends_at,
      methods,
      staff_state,
      event_type: "invitation",
      status: "published",
    }),
  );
}
