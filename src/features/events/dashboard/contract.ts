import type { DashboardEvent } from "../staffEvents";

export type ViewMode = "grid" | "split" | "list";

export interface DashboardViewProps {
  events: DashboardEvent[];
  selectedId: string;
  onSelect: (id: string) => void;
}
