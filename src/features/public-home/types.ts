import type { ReactNode } from "react";
import type { ClubEvent } from "../../types/domain";

export type PublicTheme = "calendar" | "scrapbook" | "clay";

// Each view is presentation only. Controls and filtered data live above the
// lazy boundary so changing views cannot reset the query or the visitor's work.
export interface PublicThemeProps {
  events: ClubEvent[];
  matchingEvents: ClubEvent[];
  now: number;
  search: ReactNode;
  filters: ReactNode;
  feedback: ReactNode;
  loadMore: ReactNode;
  selectedDay: string;
  setSelectedDay: (day: string) => void;
  calendarAnchor: string;
  weekStart: string;
  setWeekStart: (day: string) => void;
}
