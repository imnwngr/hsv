import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { attendanceErrorMessage } from "./api";
import {
  confirmStaffQr,
  previewStaffQr,
  scannerStatus,
  staffOperation,
  type ScanFailure,
  type ScannerStatus,
  type StaffOperation,
  type StaffPreview,
  type StaffReceipt,
} from "./staffScannerApi";

type Step =
  | { kind: "ready" | "starting" | "camera" }
  | { kind: "previewing"; read: AbortController }
  | { kind: "review"; token: string; preview: StaffPreview; expires: number }
  | { kind: "sending" | "rechecking" }
  | { kind: "uncertain"; operation: StaffOperation; message: string }
  | { kind: "done"; receipt: StaffReceipt }
  | { kind: "error"; message: string; permissionHelp?: boolean };

const ready: Step = { kind: "ready" };
const available = () => !document.hidden && navigator.onLine;
const isOpen = (status: ScannerStatus | null) =>
  status?.ok &&
  status.staff_state === "open" &&
  status.closes > performance.now();
const denied = (code: string) =>
  code === "permission_denied" || code === "session_expired";

export function useStaffScanner(code: string) {
  const cache = useQueryClient();
  const [gate, setGate] = useState<ScannerStatus | null>(null);
  const [step, setStep] = useState<Step>(ready);
  const [online, setOnline] = useState(available);
  const current = useRef<Step>(ready);
  const refresh = useRef<() => Promise<ScannerStatus | null>>(async () => null);
  const halt = useRef<(reason: string) => void>(() => undefined);

  // Change the ticket synchronously, before another frame/click can arrive.
  // Promise results may update only the exact step that issued the request.
  const show = useCallback((next: Step) => {
    if (current.current.kind === "previewing") current.current.read.abort();
    current.current = next;
    setStep(next);
  }, []);

  useEffect(() => {
    let sequence = 0,
      timer = 0,
      boundary = 0,
      failures = 0;
    let stopped = false;
    let read: AbortController | undefined;
    function pause() {
      ++sequence;
      read?.abort();
      read = undefined;
      window.clearTimeout(timer);
      window.clearTimeout(boundary);
    }
    function releaseCameraAndPreview() {
      const { kind } = current.current;
      if (
        kind === "starting" ||
        kind === "camera" ||
        kind === "previewing" ||
        kind === "review"
      )
        show(ready);
    }
    function stopForAccess(reason: string) {
      pause();
      stopped = true;
      show(ready);
      setGate({ ok: false, error: reason });
      void cache.invalidateQueries({ queryKey: ["admin"] });
    }

    // Poll only the event's status, never a previous confirmation. Keep an
    // independent hard stop so a slow poll cannot extend the camera session.
    async function update(): Promise<ScannerStatus | null> {
      if (stopped || !available()) return null;
      window.clearTimeout(timer);
      const ticket = ++sequence;
      read?.abort();
      read = new AbortController();
      const result = await scannerStatus(code, read.signal);
      if (ticket !== sequence || stopped || !available()) return null;
      read = undefined;
      window.clearTimeout(boundary);
      if (!result.ok) {
        if (denied(result.error)) {
          stopForAccess(result.error);
          return null;
        }
        setGate(result);
        releaseCameraAndPreview();
        failures++;
        if (result.error !== "unsupported_backend") {
          timer = window.setTimeout(
            update,
            Math.min(30000, 2000 * 2 ** Math.min(failures, 4)),
          );
        }
        return result;
      }

      failures = 0;
      const remaining = result.closes - performance.now();
      const status =
        result.staff_state === "open" && remaining <= 0
          ? { ...result, staff_state: "closed" as const }
          : result;
      setGate(status);
      if (!isOpen(status)) releaseCameraAndPreview();
      if (status.staff_state === "open" && remaining < 2147483647) {
        boundary = window.setTimeout(() => {
          setGate((value) =>
            value?.ok ? { ...value, staff_state: "closed" } : value,
          );
          releaseCameraAndPreview();
          void update();
        }, remaining);
      }
      const delay =
        status.staff_state === "open"
          ? 5000
          : status.staff_state === "not_open"
            ? Math.min(15000, Math.max(1000, status.opens - performance.now()))
            : 15000;
      timer = window.setTimeout(update, delay);
      return status;
    }
    function connectionChanged(event: Event) {
      if (stopped) return;
      // Some mobile browsers put the page in the back/forward cache before
      // visibilitychange. Blank the private view and revalidate on restore.
      if (
        event.type === "pageshow" &&
        !(event as PageTransitionEvent).persisted
      )
        return;
      const live = event.type !== "pagehide" && available();
      pause();
      setOnline(live);
      releaseCameraAndPreview();
      setGate(null);
      if (live) void update();
    }
    refresh.current = update;
    halt.current = stopForAccess;
    void update();
    window.addEventListener("pagehide", connectionChanged);
    window.addEventListener("pageshow", connectionChanged);
    window.addEventListener("offline", connectionChanged);
    window.addEventListener("online", connectionChanged);
    document.addEventListener("visibilitychange", connectionChanged);
    return () => {
      stopped = true;
      pause();
      if (current.current.kind === "previewing") current.current.read.abort();
      current.current = ready;
      window.removeEventListener("pagehide", connectionChanged);
      window.removeEventListener("pageshow", connectionChanged);
      window.removeEventListener("offline", connectionChanged);
      window.removeEventListener("online", connectionChanged);
      document.removeEventListener("visibilitychange", connectionChanged);
    };
  }, [cache, code, show]);

  useEffect(() => {
    if (step.kind !== "review") return;
    const expiry = window.setTimeout(
      () => {
        if (current.current === step)
          show({
            kind: "error",
            message: attendanceErrorMessage("token_expired"),
          });
      },
      Math.max(0, step.expires - performance.now()),
    );
    return () => window.clearTimeout(expiry);
  }, [step, show]);

  function fail({ error }: ScanFailure) {
    if (denied(error)) return halt.current(error);
    show({ kind: "error", message: attendanceErrorMessage(error) });
    if (
      [
        "staff_verification_closed",
        "staff_verification_not_open",
        "method_disabled",
        "event_unavailable",
      ].includes(error)
    )
      void refresh.current();
  }

  async function start() {
    if (current.current !== step || !available() || !isOpen(gate)) return;
    const ticket = { kind: "starting" } as const;
    show(ticket);
    const fresh = await refresh.current();
    if (current.current !== ticket) return;
    show(available() && isOpen(fresh) ? { kind: "camera" } : ready);
  }

  async function decoded(token: string) {
    if (
      current.current !== step ||
      step.kind !== "camera" ||
      !available() ||
      !isOpen(gate)
    )
      return;
    const ticket = { kind: "previewing", read: new AbortController() } as const;
    show(ticket);
    const started = performance.now();
    const result = await previewStaffQr(code, token, ticket.read.signal);
    if (current.current !== ticket) return;
    if (!result.ok) return fail(result);
    const expires =
      started +
      (Date.parse(result.expires_at) - Date.parse(result.server_time));
    if (expires <= performance.now())
      return fail({ ok: false, error: "token_expired" });
    show({ kind: "review", preview: result, token, expires });
  }

  async function confirm() {
    if (current.current !== step || !available()) return;
    let operation: StaffOperation;
    if (step.kind === "review") {
      if (!isOpen(gate)) return show(ready);
      if (performance.now() >= step.expires)
        return fail({ ok: false, error: "token_expired" });
      if (!globalThis.crypto?.randomUUID)
        return fail({ ok: false, error: "internal_error" });
      operation = staffOperation(code, step.token, step.preview);
    } else if (step.kind === "uncertain") {
      operation = step.operation;
    } else return;

    const ticket = {
      kind: step.kind === "review" ? "sending" : "rechecking",
    } as const;
    show(ticket);
    const result = await confirmStaffQr(operation);
    if (current.current !== ticket) return;
    if (!result.ok) {
      if (
        !result.uncertain ||
        denied(result.error) ||
        result.error === "unsupported_backend"
      )
        return fail(result);
      // No name or MSSV survives in this state. The opaque request stays in
      // memory only, for an explicit, idempotent retry by this operator.
      show({
        kind: "uncertain",
        operation,
        message: attendanceErrorMessage(result.error),
      });
      return;
    }
    show({ kind: "done", receipt: result });
    setGate((value) =>
      // A replay is a historical receipt. A newer status poll can already
      // include more students; never roll that count back during a recheck.
      value?.ok && result.verified_count > value.verified_count
        ? { ...value, verified_count: result.verified_count }
        : value,
    );
    void refresh.current();
  }

  function cameraError(message: string, permissionHelp?: boolean) {
    if (current.current === step && step.kind === "camera")
      show({ kind: "error", message, permissionHelp });
  }
  const cancel = useCallback(() => {
    if (
      current.current.kind !== "sending" &&
      current.current.kind !== "rechecking"
    )
      show(ready);
  }, [show]);

  return {
    gate,
    online,
    step,
    canStart: !!(online && isOpen(gate)),
    start,
    decoded,
    cameraError,
    confirm,
    cancel,
    reload: () => void refresh.current(),
  };
}
