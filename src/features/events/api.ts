import { discardMusic } from "./music";
import {
  needsV2,
  readAttendanceSupport,
  upgradeRequired,
} from "../attendance/configPolicy";
import { db } from "../../lib/supabase";
import type {
  ClubEvent,
  EventInput,
  Guest,
  Invitation,
} from "../../types/domain";
import { guestAlias } from "../../lib/domain";
import { discardVenueImage } from "./images";
import { iconValuesRequiringMigration } from "../../lib/agendaIcons";
import {
  DEFAULT_THEME,
  normalizeTheme,
  themeSchema,
} from "../../lib/eventTheme";
const normalizeEvent = (event: ClubEvent): ClubEvent => ({
  ...event,
  event_type: event.event_type ?? "invitation",
  theme: normalizeTheme(event.theme),
});
export async function listEvents(admin = false) {
  const events: ClubEvent[] = [];
  for (let offset = 0; ; offset += 500) {
    let query = db()
      .from("events")
      .select("*")
      .order("starts_at", { ascending: false })
      .order("id")
      .range(offset, offset + 499);
    if (!admin) query = query.eq("status", "published");
    const { data, error } = await query;
    if (error) throw error;
    events.push(...(data as ClubEvent[]).map(normalizeEvent));
    if (data.length < 500) return events;
  }
}
export async function getEvent(code: string) {
  const { data, error } = await db().rpc("get_event_v110", { p_code: code });
  if (error) throw error;
  return data ? normalizeEvent(data as ClubEvent) : null;
}
export async function setEventPublication(
  id: string,
  status: ClubEvent["status"],
) {
  const { data, error } = await db()
    .from("events")
    .update({ status })
    .eq("id", id)
    .select("id,status,updated_at")
    .single();
  if (error) throw error;
  if (data?.id !== id || data.status !== status)
    throw Error("Trạng thái chưa được lưu. Vui lòng thử lại.");
  return data as Pick<ClubEvent, "id" | "status" | "updated_at">;
}
export async function listGuests() {
  let { data, error } = await db()
    .from("guests")
    .select("*")
    .order("display_order")
    .order("id");
  if (error?.code === "42703" || error?.code === "PGRST204")
    ({ data, error } = await db()
      .from("guests")
      .select("*")
      .order("created_at")
      .order("id"));
  if (error) throw error;
  return data as Guest[];
}
export async function reorderGuests(expected: string[], order: string[]) {
  const { error } = await db().rpc("reorder_guests", {
    p_expected: expected,
    p_order: order,
  });
  if (error) throw error;
}
export async function guestOrderAvailable() {
  const { data, error } = await db().rpc("guest_order_available");
  return !error && data === true;
}
export async function listInvitations(eventId: string) {
  const { data, error } = await db()
    .from("event_guests")
    .select(
      "*,invitation_aliases!invitation_aliases_event_guest_id_event_id_fkey(id,alias)",
    )
    .eq("event_id", eventId)
    .order("created_at");
  if (error) throw error;
  return data as Invitation[];
}
export async function resolveInvitation(code: string, alias: string) {
  const { data, error } = await db().rpc("resolve_invitation", {
    p_code: code,
    p_alias: alias,
  });
  if (error) throw error;
  const result = data as { event: ClubEvent; invitation: Invitation } | null;
  return result ? { ...result, event: normalizeEvent(result.event) } : null;
}
export async function saveEvent(
  event: EventInput,
  guestIds: string[],
  existing?: ClubEvent,
) {
  if (
    event.attendance_config ||
    event.default_invitation_id ||
    existing?.attendance_config ||
    existing?.default_invitation_id
  ) {
    const support = await readAttendanceSupport();
    if (
      support.version !== 2 &&
      (needsV2(event.attendance_config) || needsV2(existing?.attendance_config))
    )
      throw new Error(upgradeRequired);
    if (
      needsV2(existing?.attendance_config) &&
      !needsV2(event.attendance_config)
    )
      throw new Error(
        "Cấu hình điểm danh đã thay đổi. Tải lại sự kiện trước khi lưu.",
      );
    if (
      event.attendance_config?.duration_minutes !== undefined &&
      !support.duration
    )
      throw Error(
        "Máy chủ chưa hỗ trợ thời lượng điểm danh tùy chỉnh. Thay đổi chưa được lưu.",
      );
  }
  const capability = await db().rpc("hsv_v3_capabilities");
  if (capability.error || capability.data?.version !== 3)
    throw Error(
      "Database chưa hỗ trợ phiên bản 3.0.0. Chưa lưu thay đổi; cần hoàn tất migration trước.",
    );
  if (
    event.description_rich ||
    existing?.description_rich ||
    event.music_path ||
    existing?.music_path
  ) {
    const capability = await db()
      .from("events")
      .select("description_rich,music_path")
      .limit(0);
    if (capability.error)
      throw Error(
        "Database chưa hỗ trợ mô tả định dạng và nhạc MP3. Chưa lưu sự kiện.",
      );
  }
  if (
    event.quote_one?.trim() ||
    existing?.quote_one?.trim() ||
    event.quote_two ||
    existing?.quote_two
  ) {
    const capability = await db()
      .from("events")
      .select("quote_one,quote_two")
      .limit(0);
    if (capability.error)
      throw Error(
        "Database chưa hỗ trợ quote. Chưa lưu sự kiện; cần áp dụng migration đã được duyệt.",
      );
  }
  const newIcons = (event.agenda ?? [])
    .map((item) => item.icon)
    .filter(
      (icon): icon is string =>
        !!icon && iconValuesRequiringMigration.has(icon),
    );
  if (newIcons.length) {
    const capability = await db().rpc("agenda_icon_capabilities");
    if (
      capability.error ||
      !Array.isArray(capability.data) ||
      newIcons.some((icon) => !capability.data.includes(icon))
    )
      throw Error(
        "Database chưa hỗ trợ icon mới. Chưa lưu sự kiện; cần áp dụng migration icon đã được phê duyệt.",
      );
  }
  if (event.agenda?.some((item) => item.end_time || item.icon)) {
    const capability = await db()
      .from("event_agenda_items")
      .select("end_time,icon")
      .limit(0);
    if (capability.error)
      throw Error(
        "Database chưa hỗ trợ khoảng giờ và icon chương trình. Chưa lưu thay đổi; cần áp dụng bản SQL nâng cấp đã được review.",
      );
  }
  const { default_invitation_alias: _resolvedAlias, ...editable } = event;
  void _resolvedAlias;
  const { data, error } = await db().rpc("save_event", {
    p_event: {
      ...editable,
      event_type: event.event_type ?? "invitation",
      theme: themeSchema.parse(event.theme ?? DEFAULT_THEME),
      starts_at: event.starts_at || null,
      ends_at: event.ends_at || null,
    },
    p_guest_ids: guestIds,
    p_id: existing?.id ?? null,
    p_expected_updated_at: existing?.updated_at ?? null,
  });
  if (error?.message === "attendance_requirements_locked")
    throw new Error(
      "Sự kiện đã có hồ sơ điểm danh. Tải lại để xem tiêu chí đã chốt. Bạn chỉ có thể tạm dừng hoặc mở lại đúng phương thức.",
    );
  if (error?.message === "attendance_config_reload_required")
    throw new Error(
      "Cấu hình điểm danh đã thay đổi. Tải lại sự kiện trước khi lưu.",
    );
  if (error?.message === "attendance_upgrade_incomplete")
    throw new Error(upgradeRequired);
  if (error?.code === "23514" && event.attendance_config)
    throw new Error(
      "Cấu hình không hợp lệ. Kiểm tra lịch, vị trí và phương thức điểm danh trước khi lưu.",
    );
  if (error) throw error;
  return data as ClubEvent;
}
export async function deleteEvent(id: string) {
  const before = await db()
    .from("events")
    .select("venue_image_path,music_path")
    .eq("id", id)
    .maybeSingle();
  if (before.error) throw before.error;
  const { error } = await db().from("events").delete().eq("id", id);
  if (error) throw error;
  if (before.data?.music_path) {
    try {
      await discardMusic(before.data.music_path);
    } catch {
      throw Error("Sự kiện đã xóa; nhạc còn trong danh sách dọn file tạm.");
    }
  }
  if (before.data?.venue_image_path) {
    try {
      await discardVenueImage(before.data.venue_image_path);
    } catch {
      throw Error(
        "Sự kiện đã xóa; ảnh chưa dùng vẫn có trong danh sách dọn ảnh tạm.",
      );
    }
  }
}
export async function saveGuest(guest: Omit<Guest, "id">, id?: string) {
  const payload: Partial<Omit<Guest, "id">> = {
    ...guest,
    primary_alias: guest.primary_alias || guestAlias(guest.name),
  };
  delete payload.display_order;
  // Active is saved by its independent switch; a directory edit must not overwrite a newer toggle.
  if (id) delete payload.active;
  const query = id
    ? db().from("guests").update(payload).eq("id", id)
    : db().from("guests").insert(payload);
  const { error } = await query;
  if (error) throw error;
}
export async function setGuestActive(id: string, active: boolean) {
  const { data, error } = await db()
    .from("guests")
    .update({ active })
    .eq("id", id)
    .select("id,active")
    .single();
  if (error) throw error;
  if (data?.id !== id || data.active !== active)
    throw Error("Trạng thái chưa được lưu. Vui lòng tải lại danh bạ.");
}
