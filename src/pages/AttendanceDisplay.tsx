import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useQueryClient } from "@tanstack/react-query";
import {
  attendanceDisplay,
  attendanceFailureCode,
  attendanceErrorMessage,
  type DisplayState,
} from "../features/attendance/api";
import { serverDeadline } from "../features/attendance/attendanceProgress";
import AttendanceQr from "../features/attendance/AttendanceQr";
import { useVisiblePolling } from "../features/attendance/useVisiblePolling";
import "../styles/attendance.css";

export default function AttendanceDisplay() {
  const { eventCode = "" } = useParams();
  return <Projection key={eventCode} eventCode={eventCode} />;
}
function Projection({ eventCode }: { eventCode: string }) {
  const client = useQueryClient();
  const [state, setState] = useState<DisplayState | null>(null);
  const [error, setError] = useState("");
  const [paused, setPaused] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const clearQr = () =>
    setState((value) => (value ? { ...value, token: null } : null));
  useVisiblePolling(
    !paused,
    eventCode,
    async (signal) => {
      const started = performance.now();
      const result = await attendanceDisplay(eventCode, signal);
      if (signal.aborted) return null;
      const expires = serverDeadline(
        started,
        result.server_time,
        result.expires_at,
        result.closes_at ?? result.expires_at,
      );
      const remaining = expires - performance.now();
      const show = result.round && result.token && remaining > 0;
      setState(show ? result : { ...result, token: null });
      setDeadline(show ? expires : 0);
      setError("");
      return show ? Math.max(150, remaining + 20) : 2000;
    },
    (cause) => {
      const code = attendanceFailureCode(cause);
      const denied = code === "permission_denied" || code === "session_expired";
      setState(null);
      setError(
        code === "network_error" || code === "timeout"
          ? "Mất kết nối. QR tạm dừng; đang thử kết nối lại."
          : attendanceErrorMessage(code),
      );
      if (denied) void client.invalidateQueries({ queryKey: ["admin"] });
      return !denied && code !== "unsupported_backend";
    },
    () => {
      clearQr();
      if (!navigator.onLine)
        setError("Mất kết nối. QR tạm dừng; đang thử kết nối lại.");
    },
  );
  useEffect(() => {
    if (!deadline) return;
    const timer = window.setTimeout(
      clearQr,
      Math.max(0, deadline - performance.now()),
    );
    return () => clearTimeout(timer);
  }, [deadline]);
  return (
    <section className="attendance-display">
      <h1>{state?.title ?? "Trình chiếu QR điểm danh"}</h1>
      <p className="round-label">
        {paused
          ? "Đã tạm dừng trình chiếu"
          : state?.round
            ? `Đợt ${state.round}`
            : "Chưa có đợt đang mở"}
      </p>
      {!paused && state?.token ? (
        <AttendanceQr token={state.token} label="QR điểm danh hiện tại" />
      ) : (
        <p role="status">
          {error ||
            (paused
              ? "Bấm tiếp tục để nhận QR mới."
              : state?.round
                ? "Đang nhận QR mới…"
                : "Điểm danh chỉ tiếp nhận theo lịch đã lưu và khi sự kiện được công khai.")}
        </p>
      )}
      {state?.closes_at && Number.isFinite(Date.parse(state.closes_at)) && (
        <p>
          Đóng đợt lúc{" "}
          {new Intl.DateTimeFormat("vi-VN", {
            timeZone: "Asia/Ho_Chi_Minh",
            timeStyle: "medium",
            hourCycle: "h23",
          }).format(new Date(state.closes_at))}
        </p>
      )}
      <button
        className="secondary"
        onClick={() => {
          clearQr();
          setError("");
          setPaused(!paused);
        }}
      >
        {paused ? "Tiếp tục trình chiếu" : "Tạm dừng trình chiếu"}
      </button>
      <p className="field-hint">
        Mở thiệp nhóm để điểm danh. QR tự thay theo thời gian máy chủ.
      </p>
    </section>
  );
}
