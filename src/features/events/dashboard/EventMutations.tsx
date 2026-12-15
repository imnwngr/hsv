import {
  createContext,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Confirm } from "../../../components/Confirm";
import { db, errorMessage } from "../../../lib/supabase";
import type { ClubEvent } from "../../../types/domain";
import { useAdminLifetime, useAdminRole, useAuth } from "../../admin/Auth";
import { allowed } from "../../admin/permissions";
import { deleteEvent, setEventPublication } from "../api";
import type { DashboardEvent } from "../staffEvents";

type MutationState = {
  publishing?: boolean;
  publishError?: string;
  duplicating?: boolean;
  duplicateError?: string;
};

interface EventMutations {
  changes: Map<string, MutationState>;
  publish: (event: DashboardEvent, checked: boolean) => Promise<void>;
  duplicate: (event: DashboardEvent) => Promise<boolean>;
  requestDelete: (event: DashboardEvent) => void;
}

const Actions = createContext<EventMutations | null>(null);

export function useEventMutations(event: DashboardEvent) {
  const actions = useContext(Actions);
  if (!actions) throw new Error("Missing dashboard actions");
  const state = actions.changes.get(event.id);
  return {
    ...actions,
    ...state,
    busy: state?.publishing !== undefined || !!state?.duplicating,
    published: state?.publishing ?? event.status === "published",
  };
}

// Keep requests above the active presentation. This protects every instance
// of the same switch and preserves pending edits across a layout change.
export function EventMutationsProvider({ children }: { children: ReactNode }) {
  const cache = useQueryClient();
  const { session } = useAuth();
  const active = useAdminLifetime();
  const canEdit = allowed(useAdminRole(), "edit");
  const locks = useRef(new Set<string>());
  const [changes, setChanges] = useState(new Map<string, MutationState>());
  const [deleting, setDeleting] = useState<DashboardEvent | null>(null);
  const [busy, setBusy] = useState(false);

  function record(id: string, state?: MutationState) {
    setChanges((current) => {
      const next = new Map(current);
      if (state) next.set(id, state);
      else next.delete(id);
      return next;
    });
  }
  function permitted(event: DashboardEvent) {
    return (
      canEdit &&
      active.current &&
      !("staff_state" in event) &&
      !locks.current.has(event.id)
    );
  }

  async function publish(event: DashboardEvent, value: boolean) {
    if (!permitted(event)) return;
    locks.current.add(event.id);
    record(event.id, { publishing: value });
    try {
      const saved = await setEventPublication(
        event.id,
        value ? "published" : "draft",
      );
      if (!active.current) return;
      // A simultaneous duplication may have started an older list refetch.
      await cache.cancelQueries({ queryKey: ["events", "admin"], exact: true });
      if (!active.current) return;
      cache.setQueryData<ClubEvent[]>(["events", "admin"], (items) =>
        items?.map((item) =>
          item.id === event.id ? { ...item, ...saved } : item,
        ),
      );
      // Mark editors stale without refetching/remounting an open dirty form.
      for (const queryKey of [
        ["event", event.code],
        ["events"],
        ["invitation", event.code],
      ]) {
        await cache.invalidateQueries({ queryKey, refetchType: "none" });
      }
      if (!active.current) return;
      record(event.id);
      toast.success(value ? "Đã công khai sự kiện" : "Đã ẩn sự kiện");
    } catch (cause) {
      if (!active.current) return;
      const publishError = errorMessage(cause);
      record(event.id, { publishError });
      toast.error(publishError);
    } finally {
      locks.current.delete(event.id);
    }
  }

  async function duplicate(event: DashboardEvent) {
    if (!permitted(event) || !session) return false;
    locks.current.add(event.id);
    record(event.id, { duplicating: true });
    try {
      // Keep the same copy ID after an ambiguous response, including reloads.
      const key = `hsv:duplicate:${session.user.id}:${event.id}`;
      const id = sessionStorage.getItem(key) || crypto.randomUUID();
      sessionStorage.setItem(key, id);
      const { data, error } = await db().rpc("duplicate_event", {
        p_source_id: event.id,
        p_copy_id: id,
      });
      if (!active.current) return false;
      if (error) {
        if (error.code === "PGRST202")
          throw Error("Chức năng nhân bản chưa được bật trên máy chủ.");
        throw error;
      }
      const saved = data as ClubEvent | null;
      if (!saved || saved.id !== id || saved.duplicated_from_id !== event.id) {
        throw Error("Chưa xác nhận được bản sao. Bấm thử lại để kiểm tra.");
      }
      cache.setQueryData<ClubEvent[]>(["events", "admin"], (events) => [
        ...(events ?? []).filter((row) => row.id !== saved.id),
        saved,
      ]);
      sessionStorage.removeItem(key);
      record(event.id);
      void cache.invalidateQueries({ queryKey: ["events"] });
      toast.success(`Đã nhân bản: ${saved.code}`);
      return true;
    } catch (reason) {
      if (active.current) {
        const duplicateError = errorMessage(reason);
        record(event.id, { duplicateError });
        toast.error(duplicateError);
      }
      return false;
    } finally {
      locks.current.delete(event.id);
    }
  }

  function requestDelete(event: DashboardEvent) {
    if (permitted(event)) setDeleting(event);
  }
  async function confirmDelete() {
    if (!deleting || !permitted(deleting)) return;
    locks.current.add(deleting.id);
    setBusy(true);
    try {
      await deleteEvent(deleting.id);
      if (!active.current) return;
      cache.setQueryData<ClubEvent[]>(["events", "admin"], (items) =>
        items?.filter((item) => item.id !== deleting.id),
      );
      await cache.invalidateQueries({
        predicate: ({ queryKey }) => queryKey[0] !== "dashboard-cover",
      });
      if (!active.current) return;
      toast.success("Đã xóa sự kiện");
      setDeleting(null);
    } catch (error) {
      if (active.current) toast.error(errorMessage(error));
    } finally {
      locks.current.delete(deleting.id);
      if (active.current) setBusy(false);
    }
  }
  return (
    <Actions value={{ changes, publish, duplicate, requestDelete }}>
      {children}
      {canEdit && deleting && (
        <Confirm
          title="Xóa sự kiện?"
          busy={busy}
          onClose={() => setDeleting(null)}
          onConfirm={confirmDelete}
        >
          Sự kiện “<span className="event-title">{deleting.title}</span>” và
          thiệp liên quan sẽ bị xóa. Danh bạ khách mời được giữ lại.
        </Confirm>
      )}
    </Actions>
  );
}
