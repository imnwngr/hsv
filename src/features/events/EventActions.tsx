import { useEffect, useRef } from "react";
import { Link } from "react-router-dom";
import {
  ClipboardList,
  Copy,
  ExternalLink,
  MoreHorizontal,
  Monitor,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import type { DashboardEvent } from "./staffEvents";
import { ScannerLink } from "../attendance/ScannerLink";
import type { AttendanceMethods } from "../attendance/model";
import { useAdminRole } from "../admin/Auth";
import { allowed } from "../admin/permissions";
import { eventPath, invitationUrl } from "../../lib/domain";

// Disabled native controls cannot be activated. Also retain focus on the
// disclosure when a touch lands on the icon inside a disabled item.
function ignoreDisabledAction(event: React.SyntheticEvent) {
  if (
    event.target instanceof Element &&
    event.target.closest("button:disabled")
  ) {
    event.preventDefault();
    event.stopPropagation();
  }
}

export function EventActions({
  event,
  methods,
  onDelete,
}: {
  event: DashboardEvent;
  methods: AttendanceMethods;
  onDelete?: () => void;
}) {
  const role = useAdminRole();
  const canEdit = allowed(role, "edit");
  const results = (
    <>
      <ClipboardList size={17} aria-hidden="true" /> Kết quả điểm danh
    </>
  );
  const display = (
    <>
      <Monitor size={17} aria-hidden="true" /> Trình chiếu QR
    </>
  );
  const path = `/admin/attendance/${encodeURIComponent(event.code)}`;
  const disclosure = useRef<HTMLDetailsElement>(null);
  useEffect(() => {
    function dismiss(e: PointerEvent) {
      if (
        disclosure.current?.open &&
        !disclosure.current.contains(e.target as Node)
      )
        disclosure.current.open = false;
    }
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, []);
  return (
    <details
      className="event-actions"
      ref={disclosure}
      onKeyDown={(e) => {
        if (e.key === "Escape" && disclosure.current?.open) {
          e.preventDefault();
          disclosure.current.open = false;
          disclosure.current.querySelector("summary")?.focus();
        }
      }}
      onBlur={(e) => {
        if (
          e.relatedTarget &&
          !e.currentTarget.contains(e.relatedTarget as Node)
        )
          e.currentTarget.open = false;
      }}
    >
      <summary aria-label={`Thao tác cho ${event.title}`}>
        <MoreHorizontal size={18} aria-hidden="true" />
        <span className="action-label">Thao tác</span>
      </summary>
      <div
        className="event-actions-panel"
        onPointerDownCapture={ignoreDisabledAction}
        onClickCapture={ignoreDisabledAction}
      >
        <Link to={eventPath(event.code, event.event_type)}>
          <ExternalLink size={17} aria-hidden="true" /> Xem sự kiện
        </Link>
        <button
          type="button"
          onClick={() =>
            void navigator.clipboard
              .writeText(invitationUrl(event.code, undefined, event.event_type))
              .then(
                () => toast.success("Đã sao chép liên kết"),
                () => toast.error("Không thể truy cập clipboard"),
              )
          }
        >
          <Copy size={17} aria-hidden="true" /> Sao chép link
        </button>
        {event.event_type !== "congratulation" && (
          <>
            <ScannerLink
              code={event.code}
              enabled={methods.staff_verified}
              published={event.status === "published"}
            />
            {methods.self_checkin &&
              (canEdit && event.status === "published" ? (
                <Link to={`${path}/display`}>{display}</Link>
              ) : (
                <button disabled type="button" className="permission-muted">
                  {display}
                </button>
              ))}
            {canEdit ? (
              <Link to={path}>{results}</Link>
            ) : (
              <button disabled type="button" className="permission-muted">
                {results}
              </button>
            )}
          </>
        )}
        <button
          type="button"
          className={canEdit ? "danger-text" : "danger-text permission-muted"}
          disabled={!canEdit || !onDelete}
          onClick={
            !canEdit || !onDelete
              ? undefined
              : () => {
                  if (disclosure.current) {
                    disclosure.current.open = false;
                    disclosure.current.querySelector("summary")?.focus();
                  }
                  onDelete();
                }
          }
        >
          <Trash2 size={17} aria-hidden="true" /> Xóa sự kiện
        </button>
        {event.event_type !== "congratulation" &&
          (role === "editor" ? (
            <small>Chỉ Admin và Staff được quét QR sinh viên.</small>
          ) : !methods.staff_verified ? (
            <small>Sự kiện chưa bật Staff Verified.</small>
          ) : (
            event.status !== "published" && (
              <small>Sự kiện chưa được công khai.</small>
            )
          ))}
      </div>
    </details>
  );
}
