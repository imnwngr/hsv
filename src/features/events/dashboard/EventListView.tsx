import { eventListDate, formatDate, toLocalInput } from "../../../lib/domain";
import type { DashboardEvent } from "../staffEvents";
import type { DashboardViewProps } from "./contract";
import {
  EventControls,
  EventCover,
  EventLabels,
  EventPublicationBadge,
  EventTitle,
} from "./EventParts";
import "./event-rows.css";

function RowCalendar({ event }: { event: DashboardEvent }) {
  const date = eventListDate(event);
  if (!date) return <span className="event-row-date">Chưa có lịch</span>;
  const [dayPart, hours] = toLocalInput(date).split("T");
  const [year, month, day] = dayPart.split("-");
  const created = event.event_type === "congratulation" || !event.starts_at;
  return (
    <time className="event-row-date" dateTime={date}>
      <span className="sr-only">
        {created ? "Ngày tạo: " : ""}
        {formatDate(date)}
      </span>
      <span aria-hidden="true">
        <strong>{day}</strong>
        <span className="event-month-prefix">Thg </span>
        {month}, {year}
        <span className="event-row-time">{created ? "Ngày tạo" : hours}</span>
      </span>
    </time>
  );
}

export function EventListView({ events, selectedId }: DashboardViewProps) {
  return (
    <div className="admin-list event-rows">
      {events.map((event) => (
        <article
          className="admin-event event-line"
          key={event.id}
          data-event-code={event.code}
          aria-label={event.title}
          aria-current={selectedId === event.id ? "true" : undefined}
        >
          <RowCalendar event={event} />
          <EventCover event={event} className="event-line-cover" />
          <div className="event-line-body">
            <EventTitle event={event} />
            <EventLabels event={event} />
            <p className="event-code">{event.code}</p>
          </div>
          <EventPublicationBadge event={event} />
          <EventControls event={event} />
        </article>
      ))}
    </div>
  );
}
