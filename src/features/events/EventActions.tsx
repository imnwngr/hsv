import { useLayoutEffect, useRef, useState } from "react";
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
import { DuplicateEventButton } from "./DuplicateEventButton";
import { useEventMutations } from "./dashboard/EventMutations";

// Disabled native controls cannot be activated. Keep the disclosure focused
// when a touch lands on the icon inside a disabled item.
function ignoreDisabledAction(event: React.SyntheticEvent) {
  if (
    event.target instanceof Element &&
    event.target.closest("button:disabled")
  ) {
    event.preventDefault();
    event.stopPropagation();
  }
}

function useActionDisclosure() {
  const disclosure = useRef<HTMLDetailsElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const details = disclosure.current;
    const menu = panel.current;
    const trigger = details?.querySelector("summary");
    if (!open || !details || !menu || !trigger) return;

    // Position only the open menu; a long action list can scroll separately.
    function place() {
      const rect = trigger!.getBoundingClientRect();
      const margin = 8;
      const height = window.visualViewport?.height ?? window.innerHeight;
      const width = document.documentElement.clientWidth;
      const above = rect.top - 2 * margin;
      const below = height - rect.bottom - 2 * margin;
      const up = below < menu!.scrollHeight && above > below;
      menu!.style.maxHeight = `${Math.max(96, Math.min(height - 2 * margin, up ? above : below))}px`;
      menu!.style.top = `${Math.max(margin, Math.min(height - menu!.offsetHeight - margin, up ? rect.top - menu!.offsetHeight - margin : rect.bottom + margin))}px`;
      menu!.style.left = `${Math.max(margin, Math.min(width - margin, rect.right) - menu!.offsetWidth)}px`;
    }
    function dismiss(e: PointerEvent) {
      if (e.target instanceof Node && !details!.contains(e.target))
        details!.open = false;
    }
    place();
    const observer = new ResizeObserver(place);
    observer.observe(menu);
    observer.observe(trigger);
    document.addEventListener("pointerdown", dismiss);
    window.addEventListener("resize", place);
    window.visualViewport?.addEventListener("resize", place);
    window.addEventListener("scroll", place, true);
    return () => {
      observer.disconnect();
      document.removeEventListener("pointerdown", dismiss);
      window.removeEventListener("resize", place);
      window.visualViewport?.removeEventListener("resize", place);
      window.removeEventListener("scroll", place, true);
    };
  }, [open]);

  function close() {
    if (!disclosure.current?.open) return;
    disclosure.current.open = false;
    disclosure.current.querySelector("summary")?.focus({ preventScroll: true });
  }
  return { disclosure, panel, setOpen, close };
}

export function EventActions({
  event,
  methods,
}: {
  event: DashboardEvent;
  methods: AttendanceMethods;
}) {
  const role = useAdminRole();
  const canEdit = allowed(role, "edit");
  const { busy, requestDelete } = useEventMutations(event);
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
  const { disclosure, panel, setOpen, close } = useActionDisclosure();
  async function copyLink() {
    try {
      await navigator.clipboard.writeText(
        invitationUrl(event.code, undefined, event.event_type),
      );
      toast.success("Đã sao chép liên kết");
    } catch {
      toast.error("Không thể truy cập clipboard");
    }
  }
  return (
    <details
      className="event-actions"
      ref={disclosure}
      onToggle={(e) => setOpen(e.currentTarget.open)}
      onKeyDown={(e) => {
        if (e.key === "Escape" && disclosure.current?.open) {
          e.preventDefault();
          close();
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
      <summary aria-label={`Thao tác cho ${event.title}`} title="Thao tác">
        <MoreHorizontal size={20} aria-hidden="true" />
      </summary>
      <div
        ref={panel}
        className="event-actions-panel"
        onPointerDownCapture={ignoreDisabledAction}
        onClickCapture={ignoreDisabledAction}
      >
        <Link to={eventPath(event.code, event.event_type)}>
          <ExternalLink size={17} aria-hidden="true" /> Xem sự kiện
        </Link>
        <button type="button" onClick={copyLink}>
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
        <DuplicateEventButton
          event={event}
          disabled={!canEdit}
          onSuccess={close}
        />
        <button
          type="button"
          className={canEdit ? "danger-text" : "danger-text permission-muted"}
          disabled={!canEdit || busy}
          onClick={() => {
            if (!canEdit || busy) return;
            close();
            requestDelete(event);
          }}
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
