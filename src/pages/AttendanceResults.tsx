import { useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { useAdminLifetime } from "../features/admin/Auth";
import {
  attendanceCsv,
  type AttendanceAdminRecord,
} from "../features/attendance/api";
import {
  pendingCheckins,
  resultsSnapshot,
} from "../features/attendance/adminApi";
import {
  completedAttendance,
  type AttendanceMethods,
} from "../features/attendance/model";
import {
  displayTime,
  roundDone,
} from "../features/attendance/attendanceProgress";
import {
  allResults,
  completionLabel,
  filterResults,
  resultTotals,
  staffOptions,
  type ResultFilter,
} from "../features/attendance/resultModel";
import {
  CorrectionDialog,
  HistoryDialog,
  ResultsError,
} from "../features/attendance/ResultDialogs";
import { Loading } from "../components/Feedback";
import "../styles/attendance.css";
import "../styles/attendance-admin.css";

type Snapshot = Awaited<ReturnType<typeof resultsSnapshot>>;
type Dialog =
  | { kind: "history"; row: AttendanceAdminRecord | null }
  | { kind: "correction"; row: AttendanceAdminRecord };

function download(
  code: string,
  rows: AttendanceAdminRecord[],
  methods: AttendanceMethods,
) {
  const url = URL.createObjectURL(
    new Blob([attendanceCsv(rows, methods)], {
      type: "text/csv;charset=utf-8",
    }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `diem-danh-${code}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PendingPanel({ code }: { code: string }) {
  const pending = useQuery({
    queryKey: ["attendance-pending", code],
    queryFn: ({ signal }) => pendingCheckins(code, signal),
    retry: false,
    staleTime: 0,
    gcTime: 0,
    refetchInterval: 15_000,
  });
  if (pending.isPending) return <Loading />;
  if (pending.error)
    return (
      <ResultsError
        error={pending.error}
        retry={() => void pending.refetch()}
      />
    );
  return (
    <>
      <p className="field-hint">
        Yêu cầu còn hiệu lực, chưa tính vào kết quả và không xuất CSV. Tự cập
        nhật sau mỗi 15 giây.
      </p>
      {!pending.data.length ? (
        <p>Không có yêu cầu đang chờ.</p>
      ) : (
        <div className="results-scroll">
          <table className="attendance-table results-table">
            <caption className="sr-only">Chờ Staff xác nhận</caption>
            <thead>
              <tr>
                <th scope="col">Họ tên</th>
                <th scope="col">MSSV</th>
                <th scope="col">Thời gian tạo</th>
                <th scope="col">Hết hạn</th>
              </tr>
            </thead>
            <tbody>
              {pending.data.map((item) => (
                <tr key={item.id}>
                  <th scope="row">{item.full_name}</th>
                  <td data-label="MSSV">{item.student_id}</td>
                  <td data-label="Thời gian tạo">
                    {displayTime(item.created_at)}
                  </td>
                  <td data-label="Hết hạn">{displayTime(item.expires_at)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Filters({
  data,
  filter,
  onChange,
}: {
  data: Snapshot;
  filter: ResultFilter;
  onChange: (v: ResultFilter) => void;
}) {
  const people = staffOptions(data.rows);
  return (
    <div className="results-filters" role="group" aria-label="Lọc kết quả">
      <label>
        Trạng thái hoàn thành
        <select
          value={filter.completion}
          onChange={(e) =>
            onChange({
              ...filter,
              completion: e.target.value as ResultFilter["completion"],
            })
          }
        >
          <option value="">Tất cả</option>
          <option value="yes">Đã hoàn thành</option>
          <option value="no">Chưa hoàn thành</option>
        </select>
      </label>
      {data.methods.staff_verified && (
        <>
          <label>
            Xác nhận tại cổng
            <select
              value={filter.gate}
              onChange={(e) =>
                onChange({
                  ...filter,
                  gate: e.target.value as ResultFilter["gate"],
                })
              }
            >
              <option value="">Tất cả</option>
              <option value="yes">Đã xác nhận</option>
              <option value="no">Chưa xác nhận</option>
            </select>
          </label>
          {(people.length > 0 || filter.staff) && (
            <label>
              Nhân sự xác nhận
              <select
                value={filter.staff}
                onChange={(e) => onChange({ ...filter, staff: e.target.value })}
              >
                <option value="">Tất cả</option>
                {people.map(([id, label]) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          )}
        </>
      )}
      {data.methods.self_checkin && (
        <label>
          Đợt Self Check-in
          <select
            value={filter.round}
            onChange={(e) =>
              onChange({
                ...filter,
                round: e.target.value as ResultFilter["round"],
              })
            }
          >
            <option value="">Tất cả</option>
            <option value="1">Đã ghi nhận đợt 1</option>
            <option value="-1">Chưa ghi nhận đợt 1</option>
            <option value="2">Đã ghi nhận đợt 2</option>
            <option value="-2">Chưa ghi nhận đợt 2</option>
          </select>
        </label>
      )}
      {Object.values(filter).some(Boolean) && (
        <button className="secondary" onClick={() => onChange(allResults)}>
          Xóa bộ lọc
        </button>
      )}
    </div>
  );
}

function RecordRow({
  row,
  data,
  busy,
  open,
}: {
  row: AttendanceAdminRecord;
  data: Snapshot;
  busy: boolean;
  open: (dialog: Dialog) => void;
}) {
  return (
    <tr>
      <th scope="row">{row.full_name}</th>
      <td data-label="MSSV">{row.student_id}</td>
      <td data-label="Kết quả">
        <span className={completedAttendance(row) ? "result-completed" : ""}>
          {completionLabel(row, data.methods)}
        </span>
      </td>
      {data.methods.staff_verified && (
        <>
          <td data-label="Xác nhận tại cổng">
            {row.staff_verified ? "Đã xác nhận" : "Chưa xác nhận"}
          </td>
          <td data-label="Giờ xác nhận">
            {row.staff_verified_at
              ? displayTime(row.staff_verified_at)
              : "Không có dữ liệu"}
          </td>
          <td data-label="Người xác nhận">
            {row.staff_name || row.staff_verified_by || "Không có dữ liệu"}
          </td>
        </>
      )}
      {data.methods.self_checkin &&
        [1, 2].map((round) => {
          const time = round === 1 ? row.round_one_at : row.round_two_at;
          return (
            <td key={round} data-label={`Đợt ${round}`}>
              {row.required_rounds && !row.required_rounds.includes(round) ? (
                "Không áp dụng"
              ) : roundDone(row, round) ? (
                <>
                  Đã ghi nhận<small>{displayTime(time)}</small>
                </>
              ) : (
                "Chưa ghi nhận"
              )}
            </td>
          );
        })}
      <td className="result-actions">
        <button
          type="button"
          className="secondary"
          disabled={busy}
          onClick={() => open({ kind: "history", row })}
        >
          Lịch sử
        </button>
        <button
          type="button"
          className="secondary"
          disabled={busy || data.version !== 2}
          onClick={() => open({ kind: "correction", row })}
        >
          Sửa hồ sơ
        </button>
      </td>
    </tr>
  );
}

function ResultsContent({
  code,
  data,
  busy,
  refresh,
  authorizeExport,
}: {
  code: string;
  data: Snapshot;
  busy: boolean;
  refresh: () => void;
  authorizeExport: () => Promise<Snapshot | undefined>;
}) {
  const active = useAdminLifetime();
  const exporting = useRef(false);
  const [filter, setFilter] = useState(allResults);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [showPending, setShowPending] = useState(false);
  const pending = data.pendingAvailable && showPending;
  const rows = filterResults(data.rows, filter, data.methods);
  const totals = resultTotals(data.rows);
  const close = () => setDialog(null);
  async function exportCsv() {
    if (exporting.current) return;
    exporting.current = true;
    try {
      // Refetch the guarded source instead of exporting a potentially stale
      // cache after a permission change. Apply exactly the visible filters.
      const current = await authorizeExport();
      if (!active.current || !current) return;
      const selected = filterResults(current.rows, filter, current.methods);
      if (selected.length) download(code, selected, current.methods);
    } finally {
      exporting.current = false;
    }
  }
  return (
    <>
      <p className="results-event">{data.title} · Giờ Việt Nam (UTC+7)</p>
      {data.paused && (
        <p className="notice">
          Đã tạm dừng tiếp nhận. Kết quả vẫn theo tiêu chí đã chốt.
        </p>
      )}
      {data.version === 1 && (
        <p className="notice">
          Phiên bản hiện tại chỉ hỗ trợ kết quả Self Check-in. Cần cập nhật máy
          chủ để sửa hồ sơ và xem lịch sử gửi.
        </p>
      )}
      <div className="results-toolbar">
        {data.pendingAvailable && (
          <div
            className="event-views"
            role="group"
            aria-label="Danh sách điểm danh"
          >
            <button
              aria-pressed={!pending}
              onClick={() => setShowPending(false)}
            >
              Kết quả chính thức
            </button>
            <button aria-pressed={pending} onClick={() => setShowPending(true)}>
              Chờ Staff xác nhận
            </button>
          </div>
        )}
        <button className="secondary" disabled={busy} onClick={refresh}>
          Tải lại kết quả
        </button>
      </div>
      {pending ? (
        <PendingPanel code={code} />
      ) : (
        <>
          <dl className="results-totals">
            <div>
              <dt>Hồ sơ chính thức</dt>
              <dd>{totals.official}</dd>
            </div>
            {data.methods.staff_verified && (
              <div>
                <dt>Đã qua cổng</dt>
                <dd>{totals.gate}</dd>
              </div>
            )}
            <div>
              <dt>Đã hoàn thành</dt>
              <dd>{totals.completed}</dd>
            </div>
          </dl>
          {data.rows.length > 0 && (
            <Filters data={data} filter={filter} onChange={setFilter} />
          )}
          <div className="results-toolbar">
            <p role="status">
              {rows.length} bản ghi
              {rows.length !== data.rows.length && " phù hợp"}
            </p>
            <div className="actions">
              {data.version === 2 && (
                <button
                  className="secondary"
                  disabled={busy}
                  onClick={() => setDialog({ kind: "history", row: null })}
                >
                  Lần gửi chưa gắn hồ sơ
                </button>
              )}
              <button
                disabled={!rows.length || busy}
                onClick={() => void exportCsv()}
              >
                Xuất CSV
              </button>
            </div>
          </div>
          {!data.rows.length ? (
            <p>Chưa có lượt điểm danh.</p>
          ) : !rows.length ? (
            <p>Không có hồ sơ phù hợp với bộ lọc.</p>
          ) : (
            <div
              className="results-scroll"
              tabIndex={0}
              role="region"
              aria-label="Bảng kết quả, cuộn ngang để xem đủ cột"
            >
              <table className="attendance-table results-table">
                <caption className="sr-only">Kết quả chính thức</caption>
                <thead>
                  <tr>
                    <th scope="col">Họ tên</th>
                    <th scope="col">MSSV</th>
                    <th scope="col">Kết quả</th>
                    {data.methods.staff_verified && (
                      <>
                        <th scope="col">Xác nhận tại cổng</th>
                        <th scope="col">Giờ xác nhận</th>
                        <th scope="col">Người xác nhận</th>
                      </>
                    )}
                    {data.methods.self_checkin && (
                      <>
                        <th scope="col">Đợt 1</th>
                        <th scope="col">Đợt 2</th>
                      </>
                    )}
                    <th scope="col">Thao tác</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <RecordRow
                      key={row.id}
                      row={row}
                      data={data}
                      busy={busy}
                      open={setDialog}
                    />
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="field-hint">
            CSV chỉ gồm hồ sơ chính thức theo bộ lọc, mốc giờ UTC. Để giữ số 0
            đầu của MSSV, chọn kiểu Văn bản (Text) cho cột này khi nhập vào
            Excel. Trong Google Sheets, tắt tự động chuyển văn bản thành số và
            ngày.
          </p>
        </>
      )}
      {dialog?.kind === "history" && (
        <HistoryDialog
          code={code}
          row={dialog.row}
          legacy={data.version === 1}
          onClose={close}
        />
      )}
      {dialog?.kind === "correction" && (
        <CorrectionDialog
          code={code}
          row={dialog.row}
          onClose={close}
          onRefresh={() => {
            close();
            refresh();
          }}
        />
      )}
    </>
  );
}

export default function AttendanceResults() {
  const { eventCode = "" } = useParams();
  const cache = useQueryClient();
  const query = useQuery({
    queryKey: ["attendance-results", eventCode],
    queryFn: ({ signal }) => resultsSnapshot(eventCode, signal),
    gcTime: 0,
    staleTime: 0,
    retry: false,
  });
  const refresh = () => {
    void query.refetch();
    void cache.invalidateQueries({
      queryKey: ["attendance-pending", eventCode],
    });
  };
  return (
    <section className="admin results-page">
      <Link to={`/admin/edit/${encodeURIComponent(eventCode)}`}>
        Về chỉnh sửa sự kiện
      </Link>
      <h1>Kết quả điểm danh</h1>
      {query.isPending ? (
        <Loading />
      ) : query.error ? (
        <ResultsError error={query.error} retry={refresh} />
      ) : (
        <ResultsContent
          key={`${eventCode}:${query.data.version}:${query.data.methods.staff_verified}:${query.data.methods.self_checkin}`}
          code={eventCode}
          data={query.data}
          busy={query.isFetching}
          refresh={refresh}
          authorizeExport={async () => {
            const snapshot = await query.refetch();
            return snapshot.isSuccess ? snapshot.data : undefined;
          }}
        />
      )}
    </section>
  );
}
