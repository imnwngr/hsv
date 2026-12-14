import { useEffect, useRef, useState } from "react";
import type { ClubEvent } from "../../types/domain";
import {
  attendanceStatus,
  attendanceErrorMessage,
  attendanceFailureCode,
  browserKey,
  ownAttendance,
  storageName,
} from "./api";
import {
  completedAttendance,
  type AttendanceRecord,
  type AttendanceStatus,
} from "./model";
import { serverDeadline } from "./attendanceProgress";
import { useVisiblePolling } from "./useVisiblePolling";
import { AttendanceFailure } from "./attendanceErrors";

type Snapshot = {
  status: AttendanceStatus;
  roundDeadline: number;
  gateDeadline: number;
};

export function useAttendanceSession(event: ClubEvent, alias: string) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [statusError, setStatusError] = useState("");
  const [ownerError, setOwnerError] = useState("");
  const [open, setOpen] = useState(false);
  const [version, setVersion] = useState(0);
  const [record, setRecord] = useState<AttendanceRecord | null>(null);
  const seen = useRef(new Set<string>());
  const ownerEpoch = useRef(0);
  const status = snapshot?.status ?? null;
  const done = !!record && completedAttendance(record);
  const offline = !!statusError;
  const unsupported = !!(
    status?.eligible &&
    (status.version ?? 1) < 2 &&
    (status.methods?.staff_verified ||
      event.attendance_config?.methods?.staff_verified)
  );
  const gate = !!(
    status?.eligible &&
    (status.methods?.staff_verified || unsupported)
  );
  const needsGate = gate && !record?.staff_verified;
  const round =
    !offline &&
    !unsupported &&
    status?.eligible &&
    status.methods?.self_checkin !== false &&
    !needsGate
      ? status.round
      : null;

  const applyRecord = (next: AttendanceRecord) => {
    if (next.event_id !== event.id) return;
    ownerEpoch.current++;
    setOwnerError("");
    setRecord((old) =>
      old && (old.revision ?? 0) > (next.revision ?? 0) ? old : next,
    );
  };
  const refreshOwner = () => setVersion((v) => v + 1);

  useVisiblePolling(
    true,
    String(done),
    async (signal) => {
      const started = performance.now();
      const result = await attendanceStatus(event.code, alias, signal);
      if (signal.aborted) return null;
      if (!result || typeof result.eligible !== "boolean")
        throw new AttendanceFailure("event_unavailable");
      const roundDeadline = serverDeadline(
        started,
        result.server_time,
        result.closes_at,
      );
      const gateDeadline = serverDeadline(
        started,
        result.server_time,
        result.staff_verification?.ends_at,
      );
      if (result.round && roundDeadline <= performance.now())
        result.round = null;
      if (result.staff_state === "open" && gateDeadline <= performance.now())
        result.staff_state = "closed";
      setStatusError("");
      setSnapshot({ status: result, roundDeadline, gateDeadline });
      return done ? null : 3000;
    },
    (cause) => {
      const code = attendanceFailureCode(cause);
      setStatusError(attendanceErrorMessage(code));
      return code !== "unsupported_backend";
    },
    () => {
      setStatusError(
        navigator.onLine
          ? "Đang kiểm tra lại giờ điểm danh…"
          : attendanceErrorMessage("network_error"),
      );
    },
  );

  // Stop accepting input at the server deadline even between two polls.
  useEffect(() => {
    if (!snapshot) return;
    const { status, roundDeadline, gateDeadline } = snapshot;
    const expire = (changes: Partial<AttendanceStatus>) => {
      setSnapshot((value) =>
        value === snapshot
          ? { ...snapshot, status: { ...status, ...changes } }
          : value,
      );
    };
    const delay = (end: number) =>
      Math.min(2147483647, Math.max(0, end - performance.now()));
    const roundTimer = status.round
      ? window.setTimeout(() => expire({ round: null }), delay(roundDeadline))
      : 0;
    const gateTimer =
      status.staff_state === "open"
        ? window.setTimeout(
            () => expire({ staff_state: "closed" }),
            delay(gateDeadline),
          )
        : 0;
    return () => {
      clearTimeout(roundTimer);
      clearTimeout(gateTimer);
    };
  }, [snapshot]);

  // No background key creation. Read the current owner again when returning,
  // opening results, or receiving a storage change from a neighbouring tab.
  useVisiblePolling(
    true,
    String(open) + ":" + version,
    async (signal) => {
      const epoch = ownerEpoch.current;
      const key = await browserKey(event.id);
      if (signal.aborted || epoch !== ownerEpoch.current) return null;
      if (!key) {
        if (record) {
          setRecord(null);
          setOwnerError(attendanceErrorMessage("invalid_credential"));
        }
        return null;
      }
      const own = await ownAttendance(event.code, key, signal);
      if (signal.aborted || epoch !== ownerEpoch.current) return null;
      if (own) applyRecord(own);
      else if (record) {
        setRecord(null);
        setOwnerError(attendanceErrorMessage("invalid_credential"));
      }
      return null;
    },
    (cause) => {
      const code = attendanceFailureCode(cause);
      if (record || code === "invalid_credential")
        setOwnerError(attendanceErrorMessage(code));
      if (code === "invalid_credential" || code === "storage_unavailable")
        setRecord(null);
      return code === "timeout" || code === "network_error";
    },
  );

  useEffect(() => {
    const onStorage = (eventData: StorageEvent) => {
      if (eventData.key !== null && eventData.key !== storageName(event.id))
        return;
      ownerEpoch.current++;
      setRecord(null);
      refreshOwner();
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [event.id]);

  const prompt = needsGate
    ? status?.staff_state === "open"
      ? "gate"
      : null
    : round;
  useEffect(() => {
    if (done || offline || unsupported || !prompt) return;
    const key = `hsv.attendance.popup.${event.id}.${prompt}`;
    if (seen.current.has(key)) return;
    seen.current.add(key);
    try {
      if (sessionStorage.getItem(key) === "seen") return;
      sessionStorage.setItem(key, "seen");
    } catch {
      /* In-memory suppression still works. */
    }
    setOpen(true);
  }, [event.id, prompt, done, offline, unsupported]);

  return {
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
  };
}
