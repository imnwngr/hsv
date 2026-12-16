import { ArrowRight, ArrowUpRight, CalendarDays, MapPin } from "lucide-react";
import { Link } from "react-router-dom";
import {
  eventPath,
  eventStatus,
  slug,
  statusLabels,
} from "../../../../lib/domain";
import type { ClubEvent } from "../../../../types/domain";
import { eventWhen, eventWhere } from "../../dates";
import { EventMedia } from "../../EventMedia";
import type { PublicThemeProps } from "../../types";
import { WeekCalendar } from "./WeekCalendar";
import campus from "./campus.svg";
import fair from "./fair.svg";
import lanterns from "./lanterns.svg";
import "./calendar.css";

function cover(event: ClubEvent) {
  const title = slug(event.title);
  if (
    event.event_type === "congratulation" ||
    /trung-thu|trang-ram|dem-hoi|long-den/.test(title)
  )
    return lanterns;
  if (/hoi-cho|cau-lac-bo|ngay-hoi|le-hoi|gian-hang/.test(title)) return fair;
  return campus;
}

function EventCard({
  event,
  now,
  featured = false,
}: {
  event: ClubEvent;
  now: number;
  featured?: boolean;
}) {
  const status = eventStatus(event, now);
  const when = eventWhen(event);
  const where = eventWhere(event);
  const Arrow = featured ? ArrowUpRight : ArrowRight;
  return (
    <article
      className={`event-row ${featured ? "cal-feature" : "cal-item"}`}
      data-event-id={event.id}
    >
      <EventMedia
        event={event}
        className="cal-cover"
        fallback={
          <img
            src={cover(event)}
            loading={featured ? "eager" : "lazy"}
            alt=""
            decoding="async"
          />
        }
      />
      <div className="cal-copy">
        <strong className="cal-status" data-status={status}>
          {statusLabels[status]}
        </strong>
        <h3 className="event-title">{event.title}</h3>
        <div className="cal-meta">
          {when !== statusLabels[status] && (
            <span>
              <CalendarDays size={19} aria-hidden="true" />
              <span>{when}</span>
            </span>
          )}
          {where && (
            <span>
              <MapPin size={19} aria-hidden="true" />
              <span>{where}</span>
            </span>
          )}
        </div>
      </div>
      <Link
        className="cal-more"
        to={eventPath(event.code, event.event_type)}
        aria-label={`Xem chi tiết ${event.title}`}
      >
        {featured && "Xem chi tiết"}
        <Arrow size={22} aria-hidden="true" />
      </Link>
    </article>
  );
}

function EventResults({
  events,
  now,
  selectedDay,
}: Pick<PublicThemeProps, "events" | "now" | "selectedDay">) {
  const [featured, ...others] = events;
  if (!featured) return null;
  const next = others.slice(0, 2);
  const later = others.slice(2);
  const upcoming = next.every(
    (event) => eventStatus(event, now) === "upcoming",
  );
  return (
    <>
      <div className="cal-highlights">
        <EventCard event={featured} now={now} featured />
        {next.length > 0 && (
          <section className="cal-next">
            <h2>
              <CalendarDays aria-hidden="true" />
              {upcoming
                ? "Sắp tới"
                : selectedDay
                  ? "Cùng ngày"
                  : "Sự kiện khác"}
            </h2>
            {next.map((event) => (
              <EventCard key={event.id} event={event} now={now} />
            ))}
          </section>
        )}
      </div>
      {later.length > 0 && (
        <div className="cal-rest">
          {later.map((event) => (
            <EventCard key={event.id} event={event} now={now} />
          ))}
        </div>
      )}
    </>
  );
}

export default function CalendarTheme({
  events,
  now,
  search,
  filters,
  feedback,
  loadMore,
  selectedDay,
  ...week
}: PublicThemeProps) {
  return (
    <>
      <WeekCalendar {...week} now={now} selectedDay={selectedDay} />
      <section className="cal-list" aria-label="Sự kiện">
        <h2 id="events-title" tabIndex={-1} className="sr-only">
          Sự kiện
        </h2>
        <div className="cal-tools">
          {search}
          {filters}
        </div>
        {feedback ?? (
          <EventResults events={events} now={now} selectedDay={selectedDay} />
        )}
        {loadMore}
      </section>
    </>
  );
}
