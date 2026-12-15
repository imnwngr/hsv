import { useMemo } from "react";
import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { Plus, SearchX } from "lucide-react";
import { listEvents } from "../features/events/api";
import {
  eventYear,
  filterEvents,
  eventListDate,
  eventStatus,
  orderAdminEvents,
} from "../lib/domain";
import { ErrorState } from "../components/Feedback";
import { EventFilters } from "../components/EventFilters";
import { EventSearch } from "../components/EventSearch";
import { useAdminRole } from "../features/admin/Auth";
import { allowed } from "../features/admin/permissions";
import {
  staffEvents,
  type DashboardEvent,
} from "../features/events/staffEvents";
import { useClock } from "../hooks/useClock";
import { useEventListFilters } from "../hooks/useEventListFilters";
import { EventMutationsProvider } from "../features/events/dashboard/EventMutations";
import { EventGridView } from "../features/events/dashboard/EventGridView";
import { EventListView } from "../features/events/dashboard/EventListView";
import { EventSplitView } from "../features/events/dashboard/EventSplitView";
import { useDashboardView } from "../features/events/dashboard/useDashboardView";
import { ViewModeSwitcher } from "../features/events/dashboard/ViewModeSwitcher";
import "../features/events/dashboard/dashboard.css";

const layouts = {
  grid: EventGridView,
  split: EventSplitView,
  list: EventListView,
};
const empty: DashboardEvent[] = [];

export default function Dashboard() {
  const now = useClock();
  const role = useAdminRole();
  const canEdit = allowed(role, "edit");
  const query = useQuery<DashboardEvent[]>({
    queryKey: canEdit ? ["events", "admin"] : ["staff-events"],
    enabled: canEdit || role === "staff",
    queryFn: ({ signal }) => (canEdit ? listEvents(true) : staffEvents(signal)),
    refetchInterval: canEdit ? false : 30_000,
    retry: false,
  });
  // 'view' in existing URLs is a status filter, not a layout choice.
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
  const events = query.data ?? empty;
  const hasFilters = !!(search || month || year || status);
  const years = useMemo(
    () =>
      [...new Set(events.map(eventListDate).filter(Boolean).map(eventYear))]
        .sort()
        .reverse(),
    [events],
  );
  const views = useMemo(
    () => [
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
    ],
    [events, now],
  );
  const filtered = useMemo(
    () =>
      orderAdminEvents(filterEvents(events, month, year, search)).filter(
        (e) =>
          !status ||
          (status === "upcoming"
            ? e.status === "published" && eventStatus(e, now) === "upcoming"
            : e.status === status),
      ),
    [events, month, year, search, status, now],
  );
  const { mode, changeMode, selectedId, selectEvent } =
    useDashboardView(filtered);
  const View = layouts[mode];

  return (
    <section className="admin event-dashboard" data-view-mode={mode}>
      <div className="section-head">
        <div>
          <h1>Quản lý sự kiện</h1>
          {role !== "admin" && (
            <p className="dashboard-description">
              {role === "staff"
                ? "Staff chỉ được quét QR sinh viên. Chọn Thao tác trên sự kiện để quét tại cổng."
                : "Editor quản lý nội dung và kết quả, không được quét QR sinh viên."}
            </p>
          )}
        </div>
        {canEdit ? (
          <Link className="button dashboard-create" to="/admin/new">
            <Plus size={19} aria-hidden="true" /> Thêm sự kiện
          </Link>
        ) : (
          <button
            type="button"
            className="dashboard-create permission-muted"
            title="Chỉ Admin và Editor được thêm sự kiện"
            disabled
          >
            <Plus size={19} aria-hidden="true" /> Thêm sự kiện
          </button>
        )}
      </div>
      <div className="dashboard-tools">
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
            years={years}
          />
        </div>
        <ViewModeSwitcher mode={mode} onChange={changeMode} />
        <div className="list-context">
          <p className="result-count" role="status">
            {!query.isPending && !query.error
              ? `${filtered.length} sự kiện${hasFilters ? " phù hợp" : " trong danh sách"}`
              : ""}
          </p>
          {hasFilters && (
            <button
              type="button"
              className="secondary filter-reset"
              onClick={clearFilters}
            >
              Xóa bộ lọc
            </button>
          )}
          <p>
            Ngày bắt đầu: mới nhất trước
            {canEdit && (
              <span className="filter-date-note">
                Thiệp chúc lọc theo ngày tạo
              </span>
            )}
          </p>
        </div>
      </div>
      <EventMutationsProvider>
        {query.isPending ? (
          <div role="status" className="dashboard-loading">
            <span className="sr-only">Đang tải dữ liệu…</span>
            {Array.from({ length: 6 }, (_, index) => (
              <span aria-hidden="true" key={index} />
            ))}
          </div>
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
              <button
                type="button"
                className="secondary"
                onClick={clearFilters}
              >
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
          <View
            events={filtered}
            selectedId={selectedId}
            onSelect={selectEvent}
          />
        )}
      </EventMutationsProvider>
    </section>
  );
}
