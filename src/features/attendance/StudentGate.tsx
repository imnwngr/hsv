import { useEffect, useRef, useState } from "react";
import {
  attendanceErrorMessage,
  attendanceFailureCode,
  browserKey,
  refreshStaffQr,
  requestStaffQr,
  staffStatus,
  type GateResponse,
  type PendingCheckin,
} from "./api";
import { AttendanceFailure } from "./attendanceErrors";
import {
  displayGateWindow,
  displayTime,
  serverDeadline,
} from "./attendanceProgress";
import {
  personalInfoSchema,
  type AttendanceRecord,
  type AttendanceStatus,
} from "./model";
import { qrPurpose } from "./qr";
import { useVisiblePolling } from "./useVisiblePolling";
import AttendanceQr from "./AttendanceQr";

type Issued = { token: string; deadline: number; id: string; revision: number };

export default function StudentGate({
  eventId,
  code,
  alias,
  status,
  offline,
  onVerified,
}: {
  eventId: string;
  code: string;
  alias: string;
  status: AttendanceStatus;
  offline: boolean;
  onVerified: (record: AttendanceRecord) => void;
}) {
  const [pending, setPending] = useState<PendingCheckin | null>(null);
  const [issued, setIssued] = useState<Issued | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [name, setName] = useState("");
  const [student, setStudent] = useState("");
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState("");
  const [syncError, setSyncError] = useState("");
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState(0);
  const qrArea = useRef<HTMLDivElement>(null);
  const mounted = useRef(false);
  const writing = useRef(false);
  const gate = status.staff_verification;
  const isOpen = status.staff_state === "open" && !!gate;
  const active = isOpen && !offline;
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    if (!issued) return;
    qrArea.current?.scrollIntoView?.({ block: "nearest" });
    const tick = () => {
      const remaining = issued.deadline - performance.now();
      if (remaining <= 0) setIssued(null);
      else setSeconds(Math.ceil(remaining / 1000));
    };
    const timer = window.setInterval(tick, 250);
    return () => clearInterval(timer);
  }, [issued]);

  const sync = (result: GateResponse, started: number, fromWrite = false) => {
    if (!result.ok)
      throw new AttendanceFailure(
        attendanceFailureCode({ code: result.error }),
      );
    setSyncError("");
    setLoaded(true);
    if (result.state === "verified") {
      if (!result.record?.staff_verified || result.record.event_id !== eventId)
        throw new AttendanceFailure("invalid_credential");
      setIssued(null);
      setPending(null);
      onVerified(result.record);
      return null;
    }
    if (result.state !== "pending") {
      setPending(null);
      setIssued(null);
      if (result.state === "expired" && isOpen) {
        if (pending && !editing) {
          setName(pending.full_name);
          setStudent(pending.student_id);
        }
        setError(attendanceErrorMessage("pending_expired"));
      }
      return null;
    }
    const next = result.pending;
    if (!next?.id || !Number.isInteger(next.revision))
      throw new AttendanceFailure("invalid_pending");
    setPending(next);
    if (fromWrite) {
      setEditing(false);
      if (!result.token || qrPurpose(result.token) !== "staff")
        throw new AttendanceFailure("invalid_token");
      const deadline = serverDeadline(
        started,
        result.server_time,
        next.token_expires_at,
        next.expires_at,
        gate?.ends_at,
      );
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw new AttendanceFailure("token_expired");
      if (!document.hidden && navigator.onLine && active) {
        setSeconds(Math.ceil(remaining / 1000));
        setIssued({
          token: result.token,
          deadline,
          id: next.id,
          revision: next.revision,
        });
      }
    } else {
      // A different tab can rotate the QR while this screen is open.
      setIssued((current) =>
        current &&
        current.id === next.id &&
        current.revision === next.revision &&
        serverDeadline(
          started,
          result.server_time,
          next.token_expires_at,
          next.expires_at,
          gate?.ends_at,
        ) > performance.now()
          ? current
          : null,
      );
    }
    return isOpen ? 3000 : null;
  };

  useVisiblePolling(
    !busy && !offline,
    String(retry) + ":" + status.staff_state,
    async (signal) => {
      const key = await browserKey(eventId);
      if (signal.aborted || writing.current) return null;
      if (!key) {
        setLoaded(true);
        setSyncError("");
        if (pending) throw new AttendanceFailure("invalid_credential");
        return null;
      }
      const started = performance.now();
      const result = await staffStatus(code, alias, key, signal);
      if (signal.aborted || writing.current) return null;
      return sync(result, started);
    },
    (cause) => {
      const code = attendanceFailureCode(cause);
      setIssued(null);
      if (code === "invalid_credential") setPending(null);
      setSyncError(attendanceErrorMessage(code));
      return code === "network_error" || code === "timeout";
    },
    () => setIssued(null),
  );

  const issue = async (renew: boolean) => {
    if (writing.current || !active || document.hidden || !navigator.onLine)
      return;
    const parsed = personalInfoSchema.safeParse({
      full_name: renew ? pending?.full_name : name,
      student_id: renew ? pending?.student_id : student,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    writing.current = true;
    setBusy(true);
    setError("");
    setIssued(null);
    try {
      const key = await browserKey(eventId, !pending);
      if (!mounted.current || document.hidden || !navigator.onLine) return;
      if (!key) throw new AttendanceFailure("invalid_credential");
      const started = performance.now();
      const result =
        renew && pending
          ? await refreshStaffQr(code, alias, key, pending)
          : await requestStaffQr(
              code,
              alias,
              key,
              parsed.data.full_name,
              parsed.data.student_id,
            );
      if (mounted.current) sync(result, started, true);
    } catch (cause) {
      if (mounted.current)
        setError(attendanceErrorMessage(attendanceFailureCode(cause)));
    } finally {
      writing.current = false;
      if (mounted.current) setBusy(false);
    }
  };

  return (
    <section className="student-gate" aria-label="Xác nhận tại cổng">
      <p className="student-gate-hours">
        <strong>
          {status.staff_state === "not_open"
            ? "Cổng chưa mở"
            : isOpen
              ? "Cổng đang mở"
              : "Cổng đã đóng"}
        </strong>
        {gate && (
          <span>
            {displayGateWindow(gate.starts_at, gate.ends_at)} (giờ Việt Nam)
          </span>
        )}
      </p>
      {!isOpen && (
        <p>
          {attendanceErrorMessage(
            status.staff_state === "not_open"
              ? "staff_verification_not_open"
              : "staff_verification_closed",
          )}
        </p>
      )}
      {isOpen &&
        (!loaded && !syncError ? (
          <p role="status">Đang kiểm tra yêu cầu…</p>
        ) : pending && !editing ? (
          <>
            <p role="status">
              <strong>Chờ Ban Tổ chức xác nhận</strong>
            </p>
            <p>
              {pending.full_name} · {pending.student_id}
            </p>
            {issued && active ? (
              <div ref={qrArea} className="student-gate-qr">
                <AttendanceQr
                  token={issued.token}
                  label="QR cá nhân để xác nhận tại cổng"
                />
                <p role="timer">Mã còn hiệu lực trong {seconds} giây</p>
              </div>
            ) : (
              !busy && (
                <p>QR chưa hiển thị hoặc đã hết hạn. Làm mới để lấy mã mới.</p>
              )
            )}
            <p>
              Đưa mã và thẻ sinh viên cho Ban Tổ chức đối chiếu. Tạo QR chưa
              phải là điểm danh thành công.
            </p>
            <div className="student-gate-actions">
              <button
                disabled={busy || !active || !!syncError}
                onClick={() => void issue(true)}
              >
                {busy ? "Đang tạo mã…" : "Làm mới QR"}
              </button>
              <button
                className="secondary"
                disabled={busy || !active || !!syncError}
                onClick={() => {
                  setName(pending.full_name);
                  setStudent(pending.student_id);
                  setIssued(null);
                  setError("");
                  setEditing(true);
                }}
              >
                Sửa thông tin
              </button>
            </div>
            <p className="field-hint">
              Yêu cầu hết hạn lúc {displayTime(pending.expires_at)}. Làm mới
              hoặc lưu thông tin sẽ thay thế mã cũ.
            </p>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void issue(false);
            }}
          >
            <label>
              Họ tên
              <input
                autoComplete="name"
                name="full_name"
                maxLength={120}
                value={name}
                disabled={busy}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              MSSV
              <input
                name="student_id"
                autoCapitalize="characters"
                autoComplete="off"
                maxLength={30}
                value={student}
                disabled={busy}
                onChange={(e) => setStudent(e.target.value)}
              />
            </label>
            <p className="field-hint">
              Kiểm tra MSSV trước khi được xác nhận. Mã số sẽ được khóa sau khi
              điểm danh.
            </p>
            <button disabled={busy || !active || !!syncError}>
              {busy
                ? "Đang tạo mã…"
                : pending
                  ? "Lưu và tạo QR mới"
                  : "Tạo QR cá nhân"}
            </button>
            {pending && (
              <button
                type="button"
                disabled={busy}
                className="secondary"
                onClick={() => {
                  setEditing(false);
                  setError("");
                }}
              >
                Hủy chỉnh sửa
              </button>
            )}
          </form>
        ))}
      {(syncError || error) && (
        <p role="alert" className="field-error">
          {syncError || error}
        </p>
      )}
      {syncError && (
        <button
          type="button"
          className="secondary"
          disabled={busy || offline}
          onClick={() => setRetry((value) => value + 1)}
        >
          Kiểm tra lại
        </button>
      )}
      <p className="field-hint">
        Chỉ dùng mã của bạn. Nếu mất liên kết, hãy quay lại trình duyệt ban đầu
        hoặc liên hệ Ban Tổ chức.
        {status.methods?.self_checkin &&
          " Sau khi được xác nhận, bạn cần hoàn thành các đợt tự điểm danh."}
      </p>
    </section>
  );
}
