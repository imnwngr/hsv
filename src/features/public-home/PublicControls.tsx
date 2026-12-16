import { useId, useRef } from "react";
import { ArrowDown, ChevronDown, Search, SearchX, X } from "lucide-react";
import type { PublicEvents } from "./usePublicEvents";

export function PublicSearch({
  model,
  submit,
}: {
  model: PublicEvents;
  submit: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  return (
    <form
      className="ph-search"
      role="search"
      aria-label="Tìm và lọc sự kiện"
      onSubmit={(event) => {
        event.preventDefault();
        const heading = document.getElementById("events-title");
        heading?.focus({ preventScroll: true });
        heading?.scrollIntoView({ block: "start" });
      }}
    >
      <label className="sr-only" htmlFor={id}>
        Tìm sự kiện
      </label>
      <Search aria-hidden="true" />
      <input
        ref={input}
        id={id}
        type="search"
        name="q"
        placeholder="Tìm sự kiện"
        enterKeyHint="search"
        autoComplete="off"
        value={model.search}
        onChange={(e) => model.setSearch(e.target.value)}
      />
      {model.search && (
        <button
          type="button"
          className="ph-icon"
          aria-label="Xóa từ khóa"
          onClick={() => {
            model.setSearch("");
            input.current?.focus();
          }}
        >
          <X aria-hidden="true" />
        </button>
      )}
      {submit && (
        <button
          type="submit"
          className="ph-submit"
          aria-label="Xem kết quả tìm kiếm"
        >
          <Search aria-hidden="true" />
        </button>
      )}
    </form>
  );
}

const views = [
  ["", "Tất cả"],
  ["upcoming", "Sắp & đang diễn ra"],
  ["congratulation", "Thiệp chúc"],
  ["ended", "Đã kết thúc"],
];
const liveViews = [
  ["upcoming", "Cả hai"],
  ["future", "Sắp diễn ra"],
  ["ongoing", "Đang diễn ra"],
];

export function PublicFilters({ model }: { model: PublicEvents }) {
  const { month, year, years, view, selectedDay, hasFilters, total } = model;
  const live = liveViews.some(([value]) => value === view);

  return (
    <div className="ph-filters">
      <div
        className="ph-status-filters"
        role="group"
        aria-label="Lọc sự kiện công khai"
      >
        {views.map(([value, label]) => (
          <button
            key={value}
            type="button"
            aria-pressed={value === "upcoming" ? live : value === view}
            onClick={() => model.setView(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="ph-date-filters">
        <label>
          <span className="sr-only">Tháng</span>
          <select
            value={month}
            onChange={(e) => model.setMonth(e.target.value)}
            aria-label="Tháng"
          >
            <option value="">Tháng</option>
            {Array.from({ length: 12 }, (_, i) => (
              <option key={i} value={i + 1}>
                Tháng {i + 1}
              </option>
            ))}
          </select>
          <ChevronDown aria-hidden="true" />
        </label>
        <label>
          <span className="sr-only">Năm</span>
          <select
            value={year}
            onChange={(e) => model.setYear(e.target.value)}
            aria-label="Năm"
          >
            <option value="">Năm</option>
            {years.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
          <ChevronDown aria-hidden="true" />
        </label>
      </div>
      {hasFilters && (
        <div className="ph-active-filters">
          {live && (
            <div
              className="ph-live-filters"
              role="group"
              aria-label="Lọc theo thời điểm diễn ra"
            >
              {liveViews.map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={value === view}
                  onClick={() => model.setView(value)}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {selectedDay && (
            <button
              type="button"
              className="ph-day"
              onClick={() => model.setSelectedDay("")}
            >
              <span className="sr-only">Bỏ lọc ngày </span>
              {selectedDay.split("-").reverse().join("/")}
              <X aria-hidden="true" size={16} />
            </button>
          )}
          <button
            type="button"
            className="ph-reset"
            onClick={model.clearFilters}
          >
            Xóa bộ lọc
          </button>
        </div>
      )}
      <div className="sr-only" role="status">
        {!model.pending &&
          !model.error &&
          total +
            " sự kiện" +
            (hasFilters ? " phù hợp với bộ lọc" : " được công bố")}
      </div>
      <span className="sr-only">
        Thiệp mời theo ngày diễn ra; thiệp chúc theo ngày tạo.
      </span>
    </div>
  );
}

export function feedbackFor(model: PublicEvents) {
  if (model.pending)
    return (
      <div className="ph-loading" role="status">
        <span>Đang tải dữ liệu…</span>
        <div aria-hidden="true">
          <span />
          <span />
          <span />
        </div>
      </div>
    );
  if (model.error)
    return (
      <div className="ph-feedback" role="alert">
        <h2>Không thể tải dữ liệu</h2>
        <p>Không thể kết nối với danh sách sự kiện. Vui lòng thử lại sau.</p>
        <button type="button" onClick={model.retry}>
          Thử lại
        </button>
      </div>
    );
  if (model.total) return null;
  return (
    <div className="ph-feedback">
      <SearchX aria-hidden="true" size={36} />
      <h2>
        {model.hasFilters
          ? "Không tìm thấy sự kiện"
          : "Chưa có sự kiện công khai"}
      </h2>
      <p>
        {model.hasFilters
          ? model.selectedDay
            ? "Thử chọn ngày khác hoặc bỏ bộ lọc để xem tất cả sự kiện."
            : "Thử tên, mã hoặc thời gian khác để tìm sự kiện bạn cần."
          : "Các hoạt động mới sẽ xuất hiện tại đây khi được công bố."}
      </p>
      {model.hasFilters && (
        <button type="button" onClick={model.clearFilters}>
          Hiện tất cả sự kiện
        </button>
      )}
    </div>
  );
}

export function LoadMore({ model }: { model: PublicEvents }) {
  return (
    <button type="button" className="ph-load-more" onClick={model.loadMore}>
      Xem thêm sự kiện <ArrowDown size={18} aria-hidden="true" />
    </button>
  );
}
