import { useEffect, useState } from "react";
import { useAuth } from "../../admin/Auth";
import type { DashboardEvent } from "../staffEvents";
import type { ViewMode } from "./contract";

export function readViewMode(key: string): ViewMode {
  try {
    const value = localStorage.getItem(key);
    if (value === "split" || value === "list") return value;
  } catch {
    // Browsers can block storage even if a session is already running.
  }
  return "grid";
}

export function useDashboardView(events: DashboardEvent[]) {
  // AdminScope remounts the dashboard when the user or role changes.
  const { session } = useAuth();
  const key = `hsv.admin.viewMode:${session?.user.id}`;
  const [mode, setMode] = useState(() => readViewMode(key));
  function changeMode(value: ViewMode) {
    setMode(value);
    try {
      if (session) localStorage.setItem(key, value);
    } catch {
      // Keep the in-memory choice even when storage is unavailable.
    }
  }

  // Anchor selection to identity, falling back to the next row (last if
  // necessary) when the previous selection disappears from the result.
  const [selection, setSelection] = useState({ id: "", index: 0 });
  const found = events.findIndex((event) => event.id === selection.id);
  const index =
    found >= 0 ? found : Math.min(selection.index, events.length - 1);
  const selectedId =
    mode === "split" || selection.id ? (events[index]?.id ?? "") : "";
  useEffect(() => {
    if (
      selectedId &&
      (selectedId !== selection.id || index !== selection.index)
    ) {
      setSelection({ id: selectedId, index });
    }
  }, [selectedId, selection, index]);

  function selectEvent(id: string) {
    const index = events.findIndex((event) => event.id === id);
    if (index !== -1) setSelection({ id, index });
  }
  return { mode, changeMode, selectedId, selectEvent };
}
