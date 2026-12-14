import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { listEvents, deleteEvent } from "../features/events/api";
import {
  eventYear,
  filterEvents,
  formatDate,
  eventListDate,
  eventStatus,
  orderAdminEvents,
  typeLabel,
} from "../lib/domain";
import { errorMessage } from "../lib/supabase";
import { ErrorState, Loading } from "../components/Feedback";
import { EventFilters } from "../components/EventFilters";
import { EventSearch } from "../components/EventSearch";
import { Confirm } from "../components/Confirm";
import { useAdminLifetime, useAdminRole } from "../features/admin/Auth";
import { allowed } from "../features/admin/permissions";
import {
  staffEvents,
  type DashboardEvent,
} from "../features/events/staffEvents";
import { attendanceMethods } from "../features/attendance/model";
import { Plus, ArrowUpRight, CalendarDays, SearchX } from "lucide-react";
import { useClock } from "../hooks/useClock";
import { useEventListFilters } from "../hooks/useEventListFilters";
import { PublicationSwitch } from "../features/events/PublicationSwitch";
import { DuplicateEventButton } from "../features/events/DuplicateEventButton";
import { EventActions } from "../features/events/EventActions";
const gateLabels = {
  disabled: "Chưa bật Staff Verified",
  not_open: "Cổng chưa mở",
  open: "Đang nhận xác nhận",
  closed: "Cổng đã đóng",
};

export default function Dashboard() {
  const now = useClock();
  const active = useAdminLifetime();
  const role = useAdminRole();
  const canEdit = allowed(role, "edit");
  const query = useQuery<DashboardEvent[]>({
    queryKey: canEdit ? ["events", "admin"] : ["staff-events"],
    enabled: canEdit || role === "staff",
    queryFn: ({ signal }) => (canEdit ? listEvents(true) : staffEvents(signal)),
    refetchInterval: canEdit ? false : 30_000,
    retry: false,
  });
  const cache = useQueryClient();
  const {
    search,
    setSearch,
    month,
    setMonth,
    year,
    setYear,
    view: status,
    setView: setStatus,
    clearFilters,
  } = useEventListFilters();
  const [deleting, setDeleting] = useState<DashboardEvent | null>(null);
  const [busy, setBusy] = useState(false);
  const events = query.data ?? [];
  const hasFilters = !!(search || month || year || status);
  const views = [
    { value: "", label: "Tất cả", count: events.length },
    {
      value: "published",
      label: "Đã công khai",
      count: events.filter((e) => e.status === "published").length,
    },
    {
      value: "draft",
      label: "Chưa công khai",
      count: events.filter((e) => e.status === "draft").length,
    },
    {
      value: "upcoming",
      label: "Sắp diễn ra",
      count: events.filter(
        (e) => e.status === "published" && eventStatus(e, now) === "upcoming",
      ).length,
    },
  ];
  const filtered = orderAdminEvents(
    filterEvents(events, month, year, search),
  ).filter(
    (e) =>
      !status ||
      (status === "upcoming"
        ? e.status === "published" && eventStatus(e, now) === "upcoming"
        : e.status === status),
  );
  return (
    <section className="admin event-dashboard">
      <div className="section-head">
        <div>
          <h1>Quản lý sự kiện</h1>
          <p className="dashboard-description">
            {role === "staff"
              ? "Staff chỉ được quét QR sinh viên. Mở Thao tác trên sự kiện để xem lịch và quét tại cổng."
              : role === "editor"
                ? "Editor quản lý nội dung và kết quả, không được quét QR sinh viên."
                : "Nội dung, thiệp và điểm danh trong một nơi."}
          </p>
        </div>
        <div className="actions">
          {canEdit ? (
            <Link className="button" to="/admin/new">
              <Plus size={18} aria-hidden="true" /> Thêm sự kiện
            </Link>
          ) : (
            <button type="button" className="permission-muted" disabled>
              <Plus size={18} aria-hidden="true" /> Thêm sự kiện
            </button>
          )}
        </div>
      </div>
      {query.data && !query.error && (
        <div
          className="event-views"
          role="group"
          aria-label="Lọc trạng thái sự kiện"
        >
          {views.map((view) => (
            <button
              key={view.value}
              type="button"
              aria-pressed={status === view.value}
              onClick={() => setStatus(view.value)}
            >
              {view.label}
              <span className="view-count">{view.count}</span>
            </button>
          ))}
        </div>
      )}
      <div
        className="event-toolbar"
        role="search"
        aria-label="Tìm và lọc sự kiện"
      >
        <EventSearch value={search} onChange={setSearch} />
        <EventFilters
          month={month}
          year={year}
          setMonth={setMonth}
          setYear={setYear}
          showReset={false}
          years={[
            ...new Set(
              events.map(eventListDate).filter(Boolean).map(eventYear),
            ),
          ]
            .sort()
            .reverse()}
        />
        {hasFilters && (
          <button
            type="button"
            className="secondary filter-reset"
            onClick={clearFilters}
          >
            Xóa bộ lọc
          </button>
        )}
      </div>
      <div className="list-context">
        <p className="result-count" role="status">
          {!query.isPending && !query.error
            ? `${filtered.length} sự kiện${hasFilters ? " phù hợp" : " trong danh sách"}`
            : ""}
        </p>
        <p>
          Ngày bắt đầu: mới nhất trước
          {canEdit && (
            <span className="filter-date-note">
              Thiệp chúc lọc theo ngày tạo
            </span>
          )}
        </p>
      </div>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ErrorState error={query.error} retry={() => void query.refetch()} />
      ) : !filtered.length ? (
        <div className="state">
          <SearchX size={28} aria-hidden="true" />
          <h2>
            {hasFilters
              ? "Không tìm thấy sự kiện"
              : canEdit
                ? "Bắt đầu với sự kiện đầu tiên"
                : "Chưa có sự kiện công khai"}
          </h2>
          <p>
            {hasFilters
              ? "Thử tên, mã hoặc thời gian khác."
              : canEdit
                ? "Tạo nội dung, chọn người nhận rồi công khai khi đã sẵn sàng."
                : "Khi sự kiện được công khai, bạn sẽ thấy lịch xác nhận tại đây."}
          </p>
          {hasFilters ? (
            <button type="button" className="secondary" onClick={clearFilters}>
              Hiện tất cả sự kiện
            </button>
          ) : (
            canEdit && (
              <Link className="button" to="/admin/new">
                Thêm sự kiện đầu tiên
              </Link>
            )
          )}
        </div>
      ) : (
        <div className="admin-list">
          {filtered.map((event) => {
            const methods =
              "methods" in event
                ? event.methods
                : attendanceMethods(event.attendance_config);
            const editLabel = (
              <>
                Chỉnh sửa
                <span className="edit-invitations-label"> & thiệp</span>{" "}
                <ArrowUpRight size={16} aria-hidden="true" />
              </>
            );
            return (
              <article
                className="admin-event"
                key={event.id}
                data-event-code={event.code}
                aria-labelledby={`event-${event.id}`}
              >
                <div className="admin-event-content">
                  <div className="admin-event-heading">
                    <span className="event-type-label">
                      {typeLabel(event.event_type)}
                    </span>
                    {event.duplicated_from_id && (
                      <span className="event-copy-label">Bản sao</span>
                    )}
                    {event.event_type !== "congratulation" &&
                      ("staff_state" in event ? (
                        <span className="event-attendance-label">
                          {gateLabels[event.staff_state]}
                        </span>
                      ) : (
                        (methods.self_checkin || methods.staff_verified) && (
                          <span className="event-attendance-label">
                            Có điểm danh
                            {methods.staff_verified && " · Staff Verified"}
                          </span>
                        )
                      ))}
                  </div>
                  <h2 className="event-title" id={`event-${event.id}`}>
                    {canEdit ? (
                      <Link to={`/admin/edit/${event.code}`}>
                        {event.title}
                      </Link>
                    ) : (
                      event.title
                    )}
                  </h2>
                  <p className="admin-event-date">
                    <CalendarDays size={16} aria-hidden="true" />
                    <span>
                      {!eventListDate(event) ? (
                        "Chưa có lịch"
                      ) : (
                        <>
                          {event.event_type === "congratulation"
                            ? "Ngày tạo: "
                            : !event.starts_at
                              ? "Chưa có lịch. Ngày tạo: "
                              : ""}
                          <time dateTime={eventListDate(event)}>
                            {formatDate(eventListDate(event))}
                          </time>
                        </>
                      )}
                    </span>
                  </p>
                  <p className="event-code">{event.code}</p>
                </div>
                <div className="admin-event-controls">
                  <PublicationSwitch event={event} disabled={!canEdit} />
                  <div className="admin-event-actions">
                    {canEdit ? (
                      <Link
                        className="button secondary"
                        to={`/admin/edit/${event.code}`}
                      >
                        {editLabel}
                      </Link>
                    ) : (
                      <button
                        className="secondary permission-muted"
                        type="button"
                        disabled
                      >
                        {editLabel}
                      </button>
                    )}
                    <DuplicateEventButton event={event} disabled={!canEdit} />
                    <EventActions
                      event={event}
                      methods={methods}
                      onDelete={canEdit ? () => setDeleting(event) : undefined}
                    />
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      {canEdit && deleting && (
        <Confirm
          title="Xóa sự kiện?"
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            setBusy(true);
            try {
              await deleteEvent(deleting.id);
              if (!active.current) return;
              await cache.invalidateQueries();
              if (!active.current) return;
              toast.success("Đã xóa sự kiện");
              setDeleting(null);
            } catch (error) {
              if (active.current) toast.error(errorMessage(error));
            } finally {
              setBusy(false);
            }
          }}
        >
          Sự kiện “<span className="event-title">{deleting.title}</span>” và
          thiệp liên quan sẽ bị xóa. Danh bạ khách mời được giữ lại.
        </Confirm>
      )}
    </section>
  );
}
