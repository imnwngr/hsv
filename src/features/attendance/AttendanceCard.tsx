import { lazy, Suspense, useEffect, useRef, useState } from "react";
import type { ClubEvent } from "../../types/domain";
import {
  attendanceErrorMessage,
  attendanceFailureCode,
  attendanceStatus,
  browserKey,
  editAttendance,
  ownAttendance,
  submitAttendance,
} from "./api";
import { AttendanceFailure } from "./attendanceErrors";
import { roundDone } from "./attendanceProgress";
import {
  personalInfoSchema,
  positionIssue,
  type AttendanceRecord,
  type PositionFix,
} from "./model";
import { qrPurpose } from "./qr";
import { useAttendanceSession } from "./useAttendanceSession";
import StudentGate from "./StudentGate";
import { LockedStudentHint, StudentResult } from "./StudentResult";
import AttendancePermissionHelp from "./AttendancePermissionHelp";
import "../../styles/attendance.css";
import "./studentAttendance.css";

const QrScanner = lazy(() => import("./QrScanner"));
type Phase =
  | "notice"
  | "prepare"
  | "locating"
  | "scan"
  | "submitting"
  | "success"
  | "edit"
  | "failure";
type Props = { event: ClubEvent; alias: string };

export default function AttendanceCard({ event, alias }: Props) {
  if (event.event_type === "congratulation") return null;
  return (
    <AttendanceSession
      key={JSON.stringify([event.id, event.code, alias])}
      event={event}
      alias={alias}
    />
  );
}

function AttendanceSession({ event, alias }: Props) {
  const {
    open,
    setOpen,
    record,
    applyRecord,
    refreshOwner,
    status,
    round,
    offline,
    statusError,
    ownerError,
    needsGate,
    unsupported,
    version,
  } = useAttendanceSession(event, alias);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const request = useRef(false);
  const mounted = useRef(true);
  const [phase, setPhase] = useState<Phase>("notice");
  const [name, setName] = useState("");
  const [student, setStudent] = useState("");
  const [error, setError] = useState("");
  const [permissionHelp, setPermissionHelp] = useState<
    "location" | "camera" | null
  >(null);
  const [fix, setFix] = useState<PositionFix | null>(null);
  const [recordedRound, setRecordedRound] = useState<1 | 2 | null>(null);
  const [editingBusy, setEditingBusy] = useState(false);
  const [starting, setStarting] = useState(false);
  const fixingRound = useRef<1 | 2 | null>(null);
  const generation = useRef(0);
  const complete = (value: AttendanceRecord, current: 1 | 2 | null = null) => {
    if (value.event_id !== event.id) {
      setError(attendanceErrorMessage("invalid_credential"));
      setPhase("notice");
      return;
    }
    applyRecord(value);
    setRecordedRound(current);
    setPhase("success");
    setError("");
    setName("");
    setStudent("");
  };
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const element = dialog.current;
    if (open && element && !element.open) element.showModal();
    if (!open && element?.open) element.close();
  }, [open]);
  useEffect(() => {
    if (!open) return;
    if (phase === "prepare" || phase === "edit")
      dialog.current
        ?.querySelector<HTMLInputElement>('input[name="full_name"]')
        ?.focus();
    if (phase === "success" || phase === "failure")
      dialog.current?.querySelector<HTMLElement>("h2")?.focus();
  }, [phase, open]);
  useEffect(() => {
    if (phase !== "scan") return;
    const timer = window.setTimeout(() => {
      setFix(null);
      setPhase("prepare");
      setError(attendanceErrorMessage("location_stale"));
    }, 25_000);
    return () => window.clearTimeout(timer);
  }, [phase]);

  useEffect(() => {
    if (
      (phase === "scan" || phase === "locating") &&
      (!round || fixingRound.current !== round)
    ) {
      generation.current++;
      setPhase(needsGate ? "notice" : "prepare");
      setFix(null);
      setError(
        offline
          ? "Mất kết nối. Kết nối lại rồi thử tiếp."
          : attendanceErrorMessage(
              needsGate ? "staff_verification_required" : "round_closed",
            ),
      );
    }
  }, [round, offline, phase, needsGate]);
  const close = () => {
    generation.current++;
    setOpen(false);
    setFix(null);
    setError("");
    setPermissionHelp(null);
    setRecordedRound(null);
    setPhase("notice");
    request.current = false;
    dialog.current?.close();
    trigger.current?.focus({ preventScroll: true });
  };
  const start = async () => {
    if (starting || !round || needsGate) return;
    const attempt = ++generation.current;
    setError("");
    setStarting(true);
    try {
      const key = await browserKey(event.id, !record);
      if (!key) throw new AttendanceFailure("invalid_credential");
      const own = await ownAttendance(event.code, key);
      if (!mounted.current || generation.current !== attempt) return;
      if ((record && !own) || (own && own.event_id !== event.id))
        throw new AttendanceFailure("invalid_credential");
      if (own) {
        applyRecord(own);
        if (roundDone(own, round)) {
          complete(own);
          return;
        }
      }
      if (status?.methods?.staff_verified && !own?.staff_verified)
        throw new AttendanceFailure("staff_verification_required");
      setPhase("prepare");
    } catch (cause) {
      if (mounted.current && generation.current === attempt)
        setError(attendanceErrorMessage(attendanceFailureCode(cause)));
    } finally {
      if (mounted.current) setStarting(false);
    }
  };
  const locate = async () => {
    if (!round || needsGate || offline) return;
    const parsed = personalInfoSchema.safeParse({
      full_name: record?.full_name ?? name,
      student_id: record?.student_id ?? student,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    const attempt = ++generation.current;
    fixingRound.current = round;
    if (!record) {
      setName(parsed.data.full_name);
      setStudent(parsed.data.student_id);
    }
    setError("");
    setPermissionHelp(null);
    setFix(null);
    setPhase("locating");
    try {
      if (!(await browserKey(event.id)))
        throw new AttendanceFailure("invalid_credential");
      if (!mounted.current || generation.current !== attempt) return;
      if (document.hidden) throw new AttendanceFailure("location_required");
      if (!navigator.geolocation)
        throw new AttendanceFailure("location_required");
      const position = await new Promise<GeolocationPosition>(
        (resolve, reject) =>
          navigator.geolocation.getCurrentPosition(resolve, reject, {
            enableHighAccuracy: true,
            maximumAge: 0,
            timeout: 15_000,
          }),
      );
      if (!mounted.current || generation.current !== attempt) return;
      const current = await attendanceStatus(event.code, alias);
      if (!mounted.current || generation.current !== attempt) return;
      if (
        !current?.eligible ||
        current.round !== round ||
        current.methods?.self_checkin === false ||
        current.latitude == null ||
        current.longitude == null ||
        !current.radius_m
      )
        throw new AttendanceFailure("round_closed");
      if (current.methods?.staff_verified && !record?.staff_verified)
        throw new AttendanceFailure("staff_verification_required");
      const age = Date.now() - position.timestamp;
      const serverTime = Date.parse(current.server_time);
      if (
        !Number.isFinite(age) ||
        !Number.isFinite(serverTime) ||
        age < -5000 ||
        age > 30_000
      )
        throw new AttendanceFailure("location_stale");
      const point = {
        latitude: position.coords.latitude,
        longitude: position.coords.longitude,
        accuracy: position.coords.accuracy,
        captured_at: new Date(serverTime - age).toISOString(),
      };
      const issue = positionIssue(
        point,
        { latitude: current.latitude, longitude: current.longitude },
        current.radius_m,
        serverTime,
      );
      if (issue) throw new AttendanceFailure(issue);
      setFix(point);
      setPhase("scan");
    } catch (cause) {
      if (!mounted.current || generation.current !== attempt) return;
      setPhase("prepare");
      const code =
        cause && typeof cause === "object" && "code" in cause
          ? cause.code
          : null;
      setPermissionHelp(code === 1 ? "location" : null);
      setError(
        code === 1
          ? "Trình duyệt hoặc thiết bị đang chặn vị trí. Nếu đã cho phép trên website, kiểm tra cả quyền định vị của điện thoại theo hướng dẫn bên dưới."
          : code === 2
            ? "Thiết bị chưa xác định được vị trí. Bật Dịch vụ định vị, đến nơi có tín hiệu tốt rồi thử lại."
            : code === 3
              ? "Lấy vị trí quá 15 giây. Đến nơi có tín hiệu tốt rồi thử lại."
              : attendanceErrorMessage(attendanceFailureCode(cause)),
      );
    }
  };

  const readAfterSubmit = async () => {
    const key = await browserKey(event.id);
    if (!key) throw new AttendanceFailure("invalid_credential");
    const own = await ownAttendance(event.code, key);
    if (!mounted.current || !own) return false;
    const attemptRound = fixingRound.current;
    if (attemptRound && roundDone(own, attemptRound)) {
      complete(own, attemptRound);
      return true;
    }
    applyRecord(own);
    return false;
  };
  const submit = async (token: string) => {
    if (
      request.current ||
      !fix ||
      !round ||
      round !== fixingRound.current ||
      needsGate
    )
      return;
    request.current = true;
    setPhase("submitting");
    setError("");
    try {
      if (qrPurpose(token) !== "self")
        throw new AttendanceFailure("wrong_qr_type");
      const key = await browserKey(event.id);
      if (!key) throw new AttendanceFailure("invalid_credential");
      if (!mounted.current) return;
      const result = await submitAttendance(
        event.code,
        alias,
        key,
        record?.full_name ?? name,
        record?.student_id ?? student,
        token,
        fix,
      );
      if (!mounted.current) return;
      if (!result?.ok || !result.record) {
        setError(
          result?.error
            ? attendanceErrorMessage(result.error)
            : "Không thể ghi nhận điểm danh.",
        );
        setPhase("failure");
        return;
      }
      complete(result.record, result.round ?? null);
    } catch (cause) {
      if (!mounted.current) return;
      const code = attendanceFailureCode(cause);
      // The write may have succeeded even though its response was lost. Only
      // the attempted round on this browser's official result counts.
      if (
        code === "timeout" ||
        code === "network_error" ||
        code === "internal_error"
      ) {
        try {
          if (await readAfterSubmit()) return;
        } catch {
          /* A manual retry must re-read before asking for a fresh scan. */
        }
      }
      if (mounted.current) {
        setError(attendanceErrorMessage(code));
        setPhase("failure");
      }
    } finally {
      request.current = false;
      if (mounted.current) setFix(null);
    }
  };
  const retry = async () => {
    if (request.current) return;
    request.current = true;
    setStarting(true);
    try {
      if ((await readAfterSubmit()) || !mounted.current) return;
      setError("");
      setPhase(round && !needsGate ? "prepare" : "notice");
    } catch (cause) {
      if (mounted.current)
        setError(attendanceErrorMessage(attendanceFailureCode(cause)));
    } finally {
      request.current = false;
      if (mounted.current) setStarting(false);
    }
  };
  const edit = async () => {
    if (request.current || !record) return;
    const parsed = personalInfoSchema.safeParse({
      full_name: name,
      student_id: record.student_id,
    });
    if (!parsed.success) {
      setError(parsed.error.issues[0].message);
      return;
    }
    request.current = true;
    setEditingBusy(true);
    setError("");
    try {
      const key = await browserKey(event.id);
      if (!key) throw new AttendanceFailure("invalid_credential");
      if (!mounted.current) return;
      // Never take the locked MSSV from an editable input.
      const result = await editAttendance(
        event.code,
        key,
        parsed.data.full_name,
        record.student_id,
      );
      if (!mounted.current) return;
      if (!result?.ok || !result.record) {
        setError(
          result?.error
            ? attendanceErrorMessage(result.error)
            : "Không thể cập nhật thông tin.",
        );
        if (
          result?.error === "student_locked" ||
          result?.error === "stale_record"
        )
          refreshOwner();
        return;
      }
      complete(result.record);
    } catch (cause) {
      if (mounted.current) {
        setError(attendanceErrorMessage(attendanceFailureCode(cause)));
        refreshOwner();
      }
    } finally {
      request.current = false;
      if (mounted.current) setEditingBusy(false);
    }
  };
  const startEdit = () => {
    setName(record?.full_name ?? "");
    setError("");
    setPermissionHelp(null);
    setPhase("edit");
  };
  const busy = phase === "submitting" || editingBusy || starting;
  const canStart = !!round && (!record || !roundDone(record, round));
  const message = error || ownerError || statusError;
  const startButton = (
    <button disabled={starting || !canStart} onClick={() => void start()}>
      {starting ? "Đang kiểm tra liên kết…" : "Bắt đầu điểm danh"}
    </button>
  );
  const privacy = (
    <p className="field-hint">
      Họ tên, MSSV, kết quả, địa chỉ IP và thông tin trình duyệt được dùng để
      đối chiếu tham dự.
      {status?.methods?.self_checkin !== false &&
        " Khi tự điểm danh, vị trí và độ chính xác cũng được ghi nhận."}
    </p>
  );

  return (
    <>
      {(round || needsGate || record || offline || ownerError) && (
        <button
          ref={trigger}
          className="attendance-trigger"
          onClick={() => {
            setPhase(record && !round && !needsGate ? "success" : "notice");
            setOpen(true);
          }}
        >
          {needsGate
            ? "Xác nhận tại cổng"
            : round
              ? `Điểm danh đợt ${round}`
              : record
                ? "Kết quả điểm danh"
                : "Kiểm tra điểm danh"}
        </button>
      )}
      <dialog
        ref={dialog}
        className="attendance-dialog"
        aria-labelledby="attendance-title"
        onCancel={(e) => {
          e.preventDefault();
          if (!busy) close();
        }}
      >
        <div className="dialog-heading">
          <h2 id="attendance-title" tabIndex={-1}>
            {phase === "edit"
              ? "Chỉnh sửa thông tin"
              : phase === "success" && record
                ? "Đã ghi nhận điểm danh"
                : needsGate
                  ? "Xác nhận tại cổng"
                  : "Điểm danh sự kiện"}
          </h2>
          <button
            type="button"
            className="secondary"
            disabled={busy}
            onClick={close}
            aria-label="Đóng điểm danh"
          >
            Đóng
          </button>
        </div>
        {phase === "notice" &&
          (unsupported ? (
            <p role="alert">{attendanceErrorMessage("unsupported_backend")}</p>
          ) : needsGate && status ? (
            <>
              {open && (
                <StudentGate
                  key={version}
                  eventId={event.id}
                  code={event.code}
                  alias={alias}
                  status={status}
                  offline={offline}
                  onVerified={(value) => complete(value)}
                />
              )}
              {privacy}
            </>
          ) : (
            <>
              <p>
                {round
                  ? `Đợt ${round} đang mở.`
                  : offline
                    ? "Không có kết nối máy chủ."
                    : "Hiện chưa có đợt đang mở."}
              </p>
              {record?.staff_verified && <p>Đã xác nhận tại cổng.</p>}
              <p>
                Sau khi điểm danh xong, vui lòng giữ trạng thái web hiện tại để
                điểm danh cho đợt sau.
              </p>
              <p className="field-hint">
                Dùng cùng trình duyệt và không xóa dữ liệu duyệt web trong thời
                gian sự kiện. Nếu mất liên kết, hãy quay lại trình duyệt ban đầu
                hoặc liên hệ Ban Tổ chức.
              </p>
              {privacy}
              <div className="student-gate-actions">
                {canStart && startButton}
                {record && (
                  <button
                    className="secondary"
                    onClick={() => complete(record)}
                  >
                    Xem kết quả đã lưu
                  </button>
                )}
              </div>
            </>
          ))}
        {(phase === "prepare" || phase === "locating" || phase === "edit") && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (phase === "edit") void edit();
              else if (phase === "prepare") void locate();
            }}
          >
            <label>
              Họ tên
              <input
                autoComplete="name"
                name="full_name"
                maxLength={120}
                value={phase === "edit" ? name : (record?.full_name ?? name)}
                onChange={(e) => setName(e.target.value)}
                readOnly={
                  phase === "locating" ||
                  editingBusy ||
                  (phase !== "edit" && !!record)
                }
              />
            </label>
            <label>
              MSSV
              <input
                name="student_id"
                autoCapitalize="characters"
                autoComplete="off"
                maxLength={30}
                value={record?.student_id ?? student}
                onChange={(e) => setStudent(e.target.value)}
                readOnly={!!record || phase === "locating" || phase === "edit"}
                aria-describedby={record ? "student-lock-note" : undefined}
              />
            </label>
            {record && <LockedStudentHint />}
            {phase === "prepare" && record && (
              <button type="button" className="secondary" onClick={startEdit}>
                Chỉnh sửa thông tin
              </button>
            )}
            <button
              disabled={
                editingBusy ||
                phase === "locating" ||
                (phase === "edit" ? !record : !canStart)
              }
            >
              {phase === "edit"
                ? editingBusy
                  ? "Đang lưu…"
                  : "Lưu thông tin"
                : phase === "locating"
                  ? "Đang lấy vị trí…"
                  : "Lấy vị trí và quét QR"}
            </button>
            {phase === "edit" && (
              <button
                type="button"
                className="secondary"
                disabled={editingBusy}
                onClick={() => {
                  setName("");
                  setError("");
                  setPhase(record ? "success" : "notice");
                }}
              >
                Hủy chỉnh sửa
              </button>
            )}
            {phase === "prepare" && !canStart && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  setError("");
                  setPhase("notice");
                }}
              >
                Xem trạng thái điểm danh
              </button>
            )}
          </form>
        )}
        {phase === "scan" && (
          <Suspense fallback={<p role="status">Đang tải phần quét QR…</p>}>
            <QrScanner
              onToken={(token) => void submit(token)}
              onError={(message, permissionDenied) => {
                setFix(null);
                setError(message);
                setPermissionHelp(permissionDenied ? "camera" : null);
                setPhase("prepare");
              }}
            />
          </Suspense>
        )}
        {phase === "submitting" && (
          <p role="status">Máy chủ đang kiểm tra và ghi nhận…</p>
        )}

        {phase === "success" && record && (
          <>
            <StudentResult
              record={record}
              status={status}
              recordedRound={recordedRound}
            />
            <div className="student-gate-actions">
              {canStart && startButton}
              <button
                className={canStart ? "secondary" : undefined}
                onClick={startEdit}
              >
                Chỉnh sửa thông tin
              </button>
            </div>
            <p className="field-hint">
              Giữ dữ liệu trình duyệt để xem kết quả và tiếp tục các đợt sau
              (nếu có).
            </p>
          </>
        )}
        {phase === "success" && !record && (
          <p>{attendanceErrorMessage("invalid_credential")}</p>
        )}
        {message && (
          <p className="field-error" role="alert">
            {message}
          </p>
        )}
        {error && permissionHelp && phase === "prepare" && (
          <AttendancePermissionHelp permission={permissionHelp} />
        )}
        {phase === "failure" && (
          <button disabled={starting} onClick={() => void retry()}>
            {starting ? "Đang kiểm tra…" : "Thử lại"}
          </button>
        )}
      </dialog>
    </>
  );
}
