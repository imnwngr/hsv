import type { DashboardViewProps } from "./contract";
import {
  EventControls,
  EventCover,
  EventDate,
  EventLabels,
  EventTitle,
} from "./EventParts";
import "./event-grid.css";

export function EventGridView({ events, selectedId }: DashboardViewProps) {
  return (
    <div className="admin-list event-grid">
      {events.map((event) => (
        <article
          className="admin-event event-grid-card"
          key={event.id}
          data-event-code={event.code}
          aria-label={event.title}
          aria-current={selectedId === event.id ? "true" : undefined}
        >
          <EventCover event={event} className="event-grid-cover" />
          <div className="event-grid-body">
            <EventTitle event={event} />
            <EventDate event={event} />
            <div className="event-grid-metadata">
              <EventLabels event={event} />
              <p className="event-code">{event.code}</p>
            </div>
          </div>
          <footer className="event-grid-footer">
            <EventControls event={event} />
          </footer>
        </article>
      ))}
    </div>
  );
}
