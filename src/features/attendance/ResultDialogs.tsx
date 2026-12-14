import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loading } from "../../components/Feedback";
import {
  attendanceErrorMessage,
  attendanceFailureCode,
  type AttendanceAdminRecord,
} from "./api";
import {
  attendanceHistory,
  correctProfile,
  type AttendanceAttempt,
  type ProfileEdit,
} from "./adminApi";
import { displayTime } from "./attendanceProgress";
import { upgradeRequired } from "./configPolicy";

const noData = "Không có dữ liệu";
const revisionErrors = new Set([
  "stale_record",
  "network_error",
  "timeout",
  "internal_error",
]);
const authErrors = new Set(["permission_denied", "session_expired"]);

export function ResultsError({
  error,
  retry,
}: {
  error: unknown;
  retry: () => void;
}) {
  const code = attendanceFailureCode(error);
  const cache = useQueryClient();
  useEffect(() => {
    if (authErrors.has(code))
      void cache.invalidateQueries({ queryKey: ["admin"] });
  }, [cache, code]);
  const message =
    error instanceof Error && error.message === upgradeRequired
      ? "Máy chủ chưa hỗ trợ đầy đủ Attendance 2.0. Vui lòng liên hệ quản trị viên."
      : attendanceErrorMessage(code);
  return (
    <div className="notice" role="alert">
      <p>{message}</p>
      <button type="button" className="secondary" onClick={retry}>
        Thử lại
      </button>
    </div>
  );
}

function ResultDialog({
  title,
  children,
  onClose,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
}) {
  const id = useId();
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current!;
    const previous =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    dialog.showModal();
    return () => {
      dialog.close();
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      className="results-dialog"
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="results-dialog-head">
        <h2 id={id}>{title}</h2>
        <button
          type="button"
          className="secondary"
          onClick={onClose}
          disabled={busy}
        >
          Đóng
        </button>
      </div>
      {children}
    </dialog>
  );
}

function Edits({ edits }: { edits: ProfileEdit[] }) {
  const kind = {
    student_name: "Sinh viên sửa họ tên",
    admin_name: "Quản trị sửa họ tên",
    student_id: "Quản trị sửa MSSV",
  };
  return (
    <section>
      <h3>Lịch sử chỉnh sửa</h3>
      {!edits.length ? (
        <p>Không có chỉnh sửa trên trang này.</p>
      ) : (
        <ol className="result-history">
          {edits.map((edit) => (
            <li key={edit.id}>
              <strong>
                {edit.kind ? kind[edit.kind] : "Chỉnh sửa"} ·{" "}
                {displayTime(edit.changed_at)}
              </strong>
              <dl>
                <dt>Trước</dt>
                <dd>
                  {edit.old_name} · {edit.old_student_id}
                </dd>
                <dt>Sau</dt>
                <dd>
                  {edit.new_name} · {edit.new_student_id}
                </dd>
                <dt>Người sửa</dt>
                <dd>{edit.actor_id || noData}</dd>
                <dt>Lý do</dt>
                <dd>{edit.reason || noData}</dd>
              </dl>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

function Attempt({
  attempt: a,
  row,
}: {
  attempt: AttendanceAttempt;
  row: AttendanceAdminRecord | null;
}) {
  const staff = a.method === "staff_verified";
  const outcome = {
    success: "Thành công",
    rejected: "Bị từ chối",
    error: "Lỗi",
  };
  const code = a.error_code
    ? attendanceFailureCode({ code: a.error_code })
    : null;
  const location = a.fixation;
  return (
    <li>
      <strong>
        {staff ? "Staff Verified" : "Self Check-in"}
        {a.round ? ` · Đợt ${a.round}` : ""} · {outcome[a.outcome]}
      </strong>
      {a.replayed && (
        <p className="notice">Đã trả lại kết quả cũ, không ghi thêm lượt.</p>
      )}
      <dl>
        <dt>Giờ máy chủ</dt>
        <dd>{displayTime(a.server_time)}</dd>
        <dt>MSSV đã gửi</dt>
        <dd>{a.student_id || noData}</dd>
        {code && (
          <>
            <dt>Mã lỗi</dt>
            <dd>
              <code>{code}</code> · {attendanceErrorMessage(code)}
            </dd>
          </>
        )}
        <dt>{staff ? "Nhân sự xác nhận" : "Tài khoản gửi"}</dt>
        <dd>
          {a.actor_id &&
            row?.staff_verified_by === a.actor_id &&
            row.staff_name && <>{row.staff_name} · </>}
          {a.actor_id || noData}
        </dd>
        {!staff && (
          <>
            <dt>Vị trí</dt>
            <dd>
              Vĩ độ: {location?.latitude ?? noData} · Kinh độ:{" "}
              {location?.longitude ?? noData}
            </dd>
            <dt>Độ chính xác</dt>
            <dd>
              {location?.accuracy == null ? noData : `${location.accuracy} m`}
            </dd>
            <dt>Thời điểm lấy</dt>
            <dd>{a.captured_at ? displayTime(a.captured_at) : noData}</dd>
            <dt>Khoảng cách máy chủ</dt>
            <dd>
              {a.distance_m == null
                ? noData
                : `${a.distance_m.toLocaleString("vi-VN", { maximumFractionDigits: 2 })} m`}
            </dd>
          </>
        )}
        <dt>IP thiết bị gửi</dt>
        <dd>{a.client_ip || noData}</dd>
        <dt>User agent</dt>
        <dd>{a.user_agent || noData}</dd>
        <dt>ID lần gửi</dt>
        <dd>{a.id}</dd>
        {a.operation_id && (
          <>
            <dt>ID thao tác</dt>
            <dd>{a.operation_id}</dd>
          </>
        )}
      </dl>
    </li>
  );
}

export function HistoryDialog({
  code,
  row,
  legacy,
  onClose,
}: {
  code: string;
  row: AttendanceAdminRecord | null;
  legacy: boolean;
  onClose: () => void;
}) {
  const [page, setPage] = useState(0);
  const record = row?.id ?? null;
  const history = useQuery({
    queryKey: ["attendance-history", code, record, page],
    queryFn: ({ signal }) => attendanceHistory(code, record, page, signal),
    enabled: !legacy,
    retry: false,
    gcTime: 0,
    staleTime: 0,
  });
  const pages = (
    <div className="results-pages">
      <button
        className="secondary"
        disabled={page === 0 || history.isFetching}
        onClick={() => setPage(page - 1)}
      >
        Trang trước
      </button>
      <span role="status">Trang {page + 1}</span>
      <button
        className="secondary"
        disabled={!history.data?.has_more || history.isFetching}
        onClick={() => setPage(page + 1)}
      >
        Trang sau
      </button>
    </div>
  );
  return (
    <ResultDialog
      title={row ? "Lịch sử hồ sơ" : "Lần gửi chưa gắn hồ sơ"}
      onClose={onClose}
    >
      {row && (
        <p>
          <strong>
            {row.full_name} · {row.student_id}
          </strong>
        </p>
      )}
      <p className="field-hint">
        Giờ Việt Nam (UTC+7). Dữ liệu đối chiếu chỉ dành cho Admin và Editor.
      </p>
      {legacy ? (
        <Edits edits={row?.history ?? []} />
      ) : history.isPending ? (
        <Loading />
      ) : history.error ? (
        <ResultsError
          error={history.error}
          retry={() => void history.refetch()}
        />
      ) : (
        <>
          {pages}
          {row && <Edits edits={history.data.edits} />}
          <section>
            <h3>Lịch sử gửi</h3>
            {!history.data.attempts.length ? (
              <p>Không có lần gửi trên trang này.</p>
            ) : (
              <ol className="result-history">
                {history.data.attempts.map((a) => (
                  <Attempt key={a.id} attempt={a} row={row} />
                ))}
              </ol>
            )}
          </section>
        </>
      )}
    </ResultDialog>
  );
}

export function CorrectionDialog({
  code,
  row,
  onClose,
  onRefresh,
}: {
  code: string;
  row: AttendanceAdminRecord;
  onClose: () => void;
  onRefresh: () => void;
}) {
  const [name, setName] = useState(row.full_name);
  const [student, setStudent] = useState(row.student_id);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const cache = useQueryClient();
  const request = useRef<AbortController | null>(null);
  const idChanged = student.trim().toUpperCase() !== row.student_id;
  const needsReload = revisionErrors.has(error);
  useEffect(() => () => request.current?.abort(), []);
  async function save() {
    if (request.current || needsReload || authErrors.has(error)) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      await correctProfile(code, row, name, student, reason, controller.signal);
      if (controller.signal.aborted) return;
      toast.success("Đã cập nhật hồ sơ và lịch sử chỉnh sửa.");
      cache.removeQueries({ queryKey: ["attendance-history", code, row.id] });
      onRefresh();
    } catch (cause) {
      if (controller.signal.aborted) return;
      const failure = attendanceFailureCode(cause);
      setError(failure);
      if (authErrors.has(failure))
        void cache.invalidateQueries({ queryKey: ["admin"] });
    } finally {
      request.current = null;
      setBusy(false);
    }
  }
  return (
    <ResultDialog
      title="Sửa hồ sơ"
      onClose={needsReload ? onRefresh : onClose}
      busy={busy}
    >
      <p>
        Hiện tại:{" "}
        <strong>
          {row.full_name} · {row.student_id}
        </strong>
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset disabled={busy || needsReload || authErrors.has(error)}>
          <legend>Thông tin mới</legend>
          <label>
            Họ tên
            <input
              required
              minLength={2}
              maxLength={120}
              value={name}
              onChange={(e) => setName(e.target.value)}
              autoComplete="off"
            />
          </label>
          <label>
            MSSV
            <input
              type="text"
              required
              minLength={3}
              maxLength={30}
              value={student}
              onChange={(e) => setStudent(e.target.value)}
              autoComplete="off"
              spellCheck={false}
            />
          </label>
          <label>
            Lý do chỉnh sửa
            <textarea
              aria-describedby="reason-hint"
              required={idChanged}
              maxLength={1000}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
            />
          </label>
          <p id="reason-hint" className="field-hint">
            Bắt buộc ghi lý do khi sửa MSSV. Các mốc điểm danh và nhân sự xác
            nhận không thay đổi.
          </p>
        </fieldset>
        {error && (
          <p className="field-error" role="alert">
            {error === "conflict_mssv"
              ? "MSSV đã được sử dụng trong sự kiện này. Kiểm tra lại trước khi lưu."
              : attendanceErrorMessage(error)}
          </p>
        )}
        <div className="actions">
          {!needsReload && (
            <button
              type="button"
              className="secondary"
              onClick={onClose}
              disabled={busy}
            >
              Hủy
            </button>
          )}
          {needsReload ? (
            <button type="button" onClick={onRefresh}>
              Tải lại hồ sơ
            </button>
          ) : (
            <button type="submit" disabled={busy || authErrors.has(error)}>
              {busy ? "Đang lưu…" : "Xác nhận"}
            </button>
          )}
        </div>
      </form>
    </ResultDialog>
  );
}
