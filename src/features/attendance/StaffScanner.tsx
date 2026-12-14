import { useEffect, useRef } from "react";
import { ArrowLeft, Check, CircleCheck, ScanLine } from "lucide-react";
import { Link, useParams } from "react-router-dom";
import { useAuth } from "../admin/Auth";
import { attendanceErrorMessage } from "./api";
import { attendanceTime } from "./model";
import QrScanner from "./QrScanner";
import { useStaffScanner } from "./useStaffScanner";
import type { ScannerStatus } from "./staffScannerApi";
import "../../styles/attendance.css";
import "../../styles/staff-scanner.css";

const gateLabels = {
  disabled: "Sự kiện chưa bật Staff Verified",
  not_open: "Cổng chưa mở",
  open: "Cổng đang mở",
  closed: "Cổng đã đóng",
};
const when = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  dateStyle: "short",
  timeStyle: "short",
  hourCycle: "h23",
});

function GateSummary({ gate }: { gate: Extract<ScannerStatus, { ok: true }> }) {
  const schedule = gate.staff_verification;
  return (
    <header className="staff-scan-summary">
      <div>
        <h2>{gate.title}</h2>
        <p className="staff-scan-code">
          Mã sự kiện: <bdi>{gate.code}</bdi>
        </p>
        <p
          className="staff-scan-state"
          data-state={gate.staff_state}
          role="status"
        >
          {gateLabels[gate.staff_state]}
        </p>
        {schedule && gate.staff_state !== "disabled" && (
          <p className="staff-scan-window">
            <time dateTime={schedule.starts_at}>
              {when.format(new Date(schedule.starts_at))}
            </time>
            {" đến "}
            <time dateTime={schedule.ends_at}>
              {when.format(new Date(schedule.ends_at))}
            </time>
            {" (UTC+7)"}
          </p>
        )}
      </div>
      <p className="staff-scan-count">
        Đã xác nhận tại cổng <strong>{gate.verified_count}</strong>
      </p>
    </header>
  );
}

function CameraHelp() {
  return (
    <details className="attendance-permission-help attendance-camera-help" open>
      <summary>Cách mở quyền camera</summary>
      <ol>
        <li>
          Cho phép trang này dùng camera trong cài đặt của trình duyệt và thiết
          bị.
        </li>
        <li>
          Trên iPhone, mở trực tiếp bằng Safari, chọn{" "}
          <strong>Cài đặt trang web → Camera → Cho phép</strong>. Kiểm tra cả{" "}
          <strong>Cài đặt → Ứng dụng → Safari → Camera</strong>.
        </li>
        <li>
          Đóng ứng dụng khác đang dùng camera rồi thử quét lại. Không cần bật
          micro.
        </li>
      </ol>
    </details>
  );
}

function SessionScanner({ code }: { code: string }) {
  const {
    gate,
    step,
    online,
    canStart,
    start,
    decoded,
    cameraError,
    confirm,
    cancel,
    reload,
  } = useStaffScanner(code);
  const body = useRef<HTMLDivElement>(null);
  const focus = useRef<HTMLHeadingElement>(null);
  const action = useRef<HTMLButtonElement>(null);
  const cancelable = ["starting", "camera", "previewing", "review"].includes(
    step.kind,
  );
  const busy = step.kind === "sending" || step.kind === "rechecking";

  useEffect(() => {
    if (!cancelable) return;
    const escape = (event: KeyboardEvent) => {
      if (
        event.key === "Escape" &&
        !event.defaultPrevented &&
        !document.querySelector("dialog[open]")
      )
        cancel();
    };
    document.addEventListener("keydown", escape);
    return () => document.removeEventListener("keydown", escape);
  }, [cancel, cancelable]);

  useEffect(() => {
    // Focus the identity prompt, never the confirm button: a held key must
    // not acknowledge a different person on the next scan.
    if (document.hidden || document.activeElement !== document.body) return;
    if (step.kind === "review") focus.current?.focus();
    else if (step.kind === "uncertain") body.current?.focus();
    else if (step.kind !== "ready") action.current?.focus();
    // Keep both the image and controls within reach on narrow screens.
    if (step.kind === "review" || step.kind === "camera")
      body.current?.scrollIntoView?.({ block: "nearest" });
  }, [step.kind]);

  return (
    <section className="admin staff-scan" aria-labelledby="staff-scan-title">
      <div className="staff-scan-heading">
        <h1 id="staff-scan-title">Quét QR sinh viên</h1>
        <Link to="/admin/">
          <ArrowLeft size={17} aria-hidden="true" /> Sự kiện
        </Link>
      </div>
      <div className="staff-scan-panel">
        {gate?.ok && <GateSummary gate={gate} />}
        <div className="staff-scan-body" ref={body} tabIndex={-1}>
          {!online ? (
            <p role="alert" className="field-error">
              Mất kết nối. Hãy kết nối mạng trước khi tiếp tục.
            </p>
          ) : !gate ? (
            <p role="status">Đang kiểm tra quyền và trạng thái cổng…</p>
          ) : !gate.ok ? (
            <>
              <p role="alert" className="field-error">
                {attendanceErrorMessage(gate.error)}
              </p>
              {![
                "permission_denied",
                "session_expired",
                "unsupported_backend",
              ].includes(gate.error) && (
                <button type="button" className="secondary" onClick={reload}>
                  Kiểm tra lại cổng
                </button>
              )}
            </>
          ) : null}

          {step.kind === "camera" && canStart && (
            <div className="staff-scan-camera">
              <QrScanner mode="staff" onToken={decoded} onError={cameraError} />
            </div>
          )}
          {step.kind === "starting" && (
            <p role="status">Đang kiểm tra cổng trước khi mở camera…</p>
          )}
          {step.kind === "previewing" && (
            <p role="status">Đang kiểm tra mã QR…</p>
          )}
          {step.kind === "review" && canStart && (
            <>
              <h3 ref={focus} tabIndex={-1}>
                Đối chiếu với thẻ sinh viên
              </h3>
              <dl className="staff-scan-identity">
                <dt>Họ tên</dt>
                <dd>
                  <bdi>{step.preview.full_name}</bdi>
                </dd>
                <dt>MSSV</dt>
                <dd>
                  <bdi>{step.preview.student_id}</bdi>
                </dd>
              </dl>
              <p>
                Chỉ xác nhận khi cả hai thông tin khớp. Không chụp hoặc lưu ảnh
                thẻ.
              </p>
              <p className="field-hint">
                Mã hết hạn lúc{" "}
                <time dateTime={step.preview.expires_at}>
                  {attendanceTime(step.preview.expires_at)}
                </time>{" "}
                (UTC+7).
              </p>
            </>
          )}
          {busy && (
            <p role="status">
              {step.kind === "sending"
                ? "Đang gửi xác nhận…"
                : "Đang kiểm tra kết quả xác nhận…"}
            </p>
          )}
          {step.kind === "uncertain" && (
            <>
              <p role="alert" className="field-error">
                {step.message}
              </p>
              <p>
                Chưa rõ lượt vừa gửi đã được ghi nhận chưa. Kiểm tra lại đúng
                lượt này trước khi quét người khác.
              </p>
            </>
          )}
          {step.kind === "done" && (
            <p role="status" className="staff-scan-success">
              <CircleCheck size={22} aria-hidden="true" />
              <span>
                Đã xác nhận tại cổng lúc{" "}
                <time dateTime={step.receipt.verified_at}>
                  {attendanceTime(step.receipt.verified_at)}
                </time>{" "}
                (UTC+7).
                {step.receipt.replayed &&
                  " Đây là kết quả đã lưu, không ghi thêm lượt."}
              </span>
            </p>
          )}
          {step.kind === "error" && (
            <>
              <p role="alert" className="field-error">
                {step.message}
              </p>
              {step.permissionHelp && <CameraHelp />}
            </>
          )}
          {step.kind === "ready" && canStart && (
            <p>
              Quét mã QR cá nhân trên điện thoại của sinh viên, sau đó đối chiếu
              họ tên và MSSV trước khi xác nhận.
            </p>
          )}
          <div className="staff-scan-actions">
            {["ready", "done", "error"].includes(step.kind) && (
              <button
                ref={action}
                type="button"
                disabled={!canStart}
                onClick={start}
              >
                <ScanLine size={19} aria-hidden="true" />
                {step.kind === "done"
                  ? "Quét người tiếp theo"
                  : step.kind === "error"
                    ? "Quét lại"
                    : "Bắt đầu quét"}
              </button>
            )}
            {(step.kind === "review" || step.kind === "sending") && (
              <button
                type="button"
                disabled={!canStart || busy}
                onClick={confirm}
              >
                <Check size={19} aria-hidden="true" /> Xác nhận
              </button>
            )}
            {(step.kind === "uncertain" || step.kind === "rechecking") && (
              <button
                type="button"
                disabled={!online || busy}
                onClick={confirm}
              >
                Kiểm tra lại kết quả
              </button>
            )}
            {(cancelable || step.kind === "uncertain") && (
              <button type="button" className="secondary" onClick={cancel}>
                {step.kind === "uncertain" ? "Bỏ qua kiểm tra" : "Hủy"}
              </button>
            )}
          </div>
          {step.kind === "ready" && canStart && (
            <p className="field-hint">
              Hệ thống ghi giờ, tài khoản xác nhận, IP và thông tin trình duyệt
              để đối chiếu lịch sử.
            </p>
          )}
        </div>
      </div>
    </section>
  );
}

export default function StaffScanner() {
  const { eventCode = "" } = useParams();
  const { session } = useAuth();
  if (!session || !eventCode)
    return <p role="alert">{attendanceErrorMessage("permission_denied")}</p>;
  return (
    <SessionScanner
      code={eventCode}
      key={JSON.stringify([session.user.id, eventCode])}
    />
  );
}
