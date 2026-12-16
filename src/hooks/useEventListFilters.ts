import { useSearchParams } from "react-router-dom";

// The list URL keeps its filters when a visitor returns from an event.
export function useEventListFilters({ includeDay = false } = {}) {
  const [params, setParams] = useSearchParams();
  function set(key: string, value: string) {
    setParams(
      (current) => {
        const next = new URLSearchParams(current);
        if (includeDay && (key === "month" || key === "year"))
          next.delete("day");
        if (value) next.set(key, value);
        else next.delete(key);
        return next;
      },
      // The URL drives a controlled input; deferred navigation can drop fast keystrokes.
      { replace: true, preventScrollReset: true, flushSync: true },
    );
  }
  return {
    day: includeDay ? (params.get("day") ?? "") : "",
    setDay: (value: string) => set("day", value),
    search: params.get("q") ?? "",
    month: params.get("month") ?? "",
    year: params.get("year") ?? "",
    view: params.get("view") ?? "",
    setSearch: (value: string) => set("q", value),
    setMonth: (value: string) => set("month", value),
    setYear: (value: string) => set("year", value),
    setView: (value: string) => set("view", value),
    clearFilters: () =>
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          for (const key of ["q", "month", "year", "view"]) next.delete(key);
          if (includeDay) next.delete("day");
          return next;
        },
        { replace: true, preventScrollReset: true, flushSync: true },
      ),
  };
}
