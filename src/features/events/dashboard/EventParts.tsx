import { CalendarDays, ClipboardList, Pencil } from "lucide-react";
import { Link } from "react-router-dom";
import { eventListDate, formatDate, typeLabel } from "../../../lib/domain";
import { useAdminRole } from "../../admin/Auth";
import { allowed } from "../../admin/permissions";
import { attendanceMethods } from "../../attendance/model";
import { ScannerLink } from "../../attendance/ScannerLink";
import { EventActions } from "../EventActions";
import { PublicationSwitch } from "../PublicationSwitch";
import type { DashboardEvent } from "../staffEvents";
import { useEventMutations } from "./EventMutations";

export { EventCover } from "./EventCover";

const gateLabels = {
  disabled: "Chưa bật Staff Verified",
  not_open: "Cổng chưa mở",
  open: "Đang nhận xác nhận",
  closed: "Cổng đã đóng",
};

type EventProps = { event: DashboardEvent };

function methodsFor(event: DashboardEvent) {
  return "methods" in event
    ? event.methods
    : attendanceMethods(event.attendance_config);
}

export function EventLabels({ event }: EventProps) {
  const methods = methodsFor(event);
  const attendance =
    "staff_state" in event
      ? gateLabels[event.staff_state]
      : [
          methods.staff_verified && "Staff Verified",
          methods.self_checkin && "Self Check-in",
        ]
          .filter(Boolean)
          .join(" · ");
  return (
    <div className="admin-event-heading">
      <span className="event-type-label">{typeLabel(event.event_type)}</span>
      {event.duplicated_from_id && (
        <span className="event-copy-label">Bản sao</span>
      )}
      {event.event_type !== "congratulation" && attendance && (
        <span className="event-attendance-label">{attendance}</span>
      )}
    </div>
  );
}

export function EventTitle({ event }: EventProps) {
  const canEdit = allowed(useAdminRole(), "edit");
  return (
    <h2 className="event-title">
      {canEdit ? (
        <Link to={`/admin/edit/${encodeURIComponent(event.code)}`}>
          {event.title}
        </Link>
      ) : (
        event.title
      )}
    </h2>
  );
}

export function EventDate({ event }: EventProps) {
  const date = eventListDate(event);
  return (
    <p className="admin-event-date">
      <CalendarDays size={16} aria-hidden="true" />
      <span>
        {!date ? (
          "Chưa có lịch"
        ) : (
          <>
            {event.event_type === "congratulation"
              ? "Ngày tạo: "
              : !event.starts_at
                ? "Chưa có lịch. Ngày tạo: "
                : ""}
            <time dateTime={date}>{formatDate(date)}</time>
          </>
        )}
      </span>
    </p>
  );
}

export function EventPublicationBadge({ event }: EventProps) {
  const { published } = useEventMutations(event);
  return (
    <span className="dashboard-publication-badge" data-published={published}>
      {published ? "Đã công khai" : "Chưa công khai"}
    </span>
  );
}

export function EventPublicationControl({ event }: EventProps) {
  const canEdit = allowed(useAdminRole(), "edit");
  return <PublicationSwitch event={event} disabled={!canEdit} />;
}

export function EventControls({
  event,
  variant = "default",
}: EventProps & { variant?: "default" | "compact" | "detail" }) {
  const canEdit = allowed(useAdminRole(), "edit");
  const methods = methodsFor(event);
  const edit = (
    <>
      <Pencil size={17} aria-hidden="true" />
      <span>Chỉnh sửa</span>
    </>
  );
  const compact = variant === "compact";
  return (
    <div className="admin-event-controls" data-variant={variant}>
      {variant !== "detail" && (
        <PublicationSwitch
          event={event}
          disabled={!canEdit}
          compact={compact}
        />
      )}
      {canEdit ? (
        <Link
          className="button secondary dashboard-edit"
          title="Chỉnh sửa"
          aria-label="Chỉnh sửa"
          to={`/admin/edit/${encodeURIComponent(event.code)}`}
        >
          {edit}
        </Link>
      ) : (
        <button
          type="button"
          className="secondary dashboard-edit permission-muted"
          title="Bạn không có quyền chỉnh sửa"
          aria-label="Chỉnh sửa"
          disabled
        >
          {edit}
        </button>
      )}
      {variant === "detail" && event.event_type !== "congratulation" && (
        <>
          {canEdit && (
            <Link
              className="button secondary"
              to={`/admin/attendance/${encodeURIComponent(event.code)}`}
            >
              <ClipboardList size={17} aria-hidden="true" /> Kết quả điểm danh
            </Link>
          )}
          <ScannerLink
            code={event.code}
            enabled={methods.staff_verified}
            published={event.status === "published"}
            standalone
          />
        </>
      )}
      {!compact && <EventActions event={event} methods={methods} />}
    </div>
  );
}
