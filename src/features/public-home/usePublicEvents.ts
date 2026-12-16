import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useClock } from "../../hooks/useClock";
import { useEventListFilters } from "../../hooks/useEventListFilters";
import {
  eventListDate,
  eventStatus,
  eventYear,
  filterEvents,
  orderEvents,
} from "../../lib/domain";
import { listEvents } from "../events/api";
import { dayKey, eventOnDay, mondayFor, validDay } from "./dates";
import type { ClubEvent } from "../../types/domain";

const pageSize = 10;

function statusMatches(event: ClubEvent, now: number, view: string) {
  const status = eventStatus(event, now);
  // Preserve existing public links where "upcoming" includes live events.
  if (view === "upcoming") return status === "upcoming" || status === "ongoing";
  if (view === "future") return status === "upcoming";
  return !view || status === view;
}

function firstDay(today: string, month: string, year: string) {
  const yyyy = year || today.slice(0, 4);
  const mm = month ? month.padStart(2, "0") : today.slice(5, 7);
  const first = yyyy + "-" + mm + "-01";
  return validDay(first) && first.slice(0, 7) !== today.slice(0, 7)
    ? first
    : today;
}

export function usePublicEvents() {
  const query = useQuery({
    queryKey: ["events", "public"],
    queryFn: () => listEvents(),
  });
  const filters = useEventListFilters({ includeDay: true });
  const { search, month, year, view, day } = filters;
  const [limit, setLimit] = useState(pageSize);
  const now = useClock();
  const selectedDay = validDay(day) ? day : "";
  const [week, setWeek] = useState("");
  const today = dayKey(now);
  // Keep the banner on the filtered month when its first week begins
  // in the previous month. Manual navigation then uses the visible week.
  const calendarAnchor =
    selectedDay || (week ? "" : firstDay(today, month, year));
  const weekStart = calendarAnchor ? mondayFor(calendarAnchor) : week;
  const published = useMemo(
    () => (query.data ?? []).filter((event) => event.status === "published"),
    [query.data],
  );
  const years = useMemo(
    () =>
      [
        ...new Set(
          published
            .map(eventListDate)
            .filter((date) => Number.isFinite(Date.parse(date)))
            .map(eventYear),
        ),
      ]
        .sort()
        .reverse(),
    [published],
  );
  const matchingEvents = useMemo(
    () =>
      orderEvents(filterEvents(published, month, year, search), now).filter(
        (event) => statusMatches(event, now, view),
      ),
    [published, month, year, search, now, view],
  );
  const filtered = useMemo(
    () =>
      selectedDay
        ? matchingEvents.filter((event) => eventOnDay(event, selectedDay))
        : matchingEvents,
    [matchingEvents, selectedDay],
  );

  function change(set: (value: string) => void, value: string) {
    setLimit(pageSize);
    set(value);
  }
  function clearFilters() {
    setWeek("");
    setLimit(pageSize);
    filters.clearFilters();
  }
  return {
    now,
    calendarAnchor,
    weekStart,
    setWeekStart(start: string) {
      if (!validDay(start)) return;
      setWeek(start);
      if (selectedDay) change(filters.setDay, "");
    },
    selectedDay,
    setSelectedDay(value: string) {
      setWeek(weekStart);
      change(filters.setDay, value);
    },
    search,
    setSearch: (value: string) => change(filters.setSearch, value),
    view,
    setView: (value: string) => change(filters.setView, value),
    month,
    year,
    years,
    setMonth(value: string) {
      setWeek("");
      change(filters.setMonth, value);
    },
    setYear(value: string) {
      setWeek("");
      change(filters.setYear, value);
    },
    clearFilters,
    hasFilters: Boolean(search || month || year || view || selectedDay),
    matchingEvents,
    events: filtered.slice(0, limit),
    total: filtered.length,
    hasMore: filtered.length > limit,
    loadMore: () => setLimit((old) => old + pageSize),
    pending: query.isPending,
    error: query.error,
    retry: () => void query.refetch(),
  };
}

export type PublicEvents = ReturnType<typeof usePublicEvents>;
