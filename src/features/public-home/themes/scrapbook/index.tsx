import { ArrowRight, Clock3, MapPin } from "lucide-react";
import { Link } from "react-router-dom";
import {
  eventListDate,
  eventPath,
  eventStatus,
  slug,
  statusLabels,
} from "../../../../lib/domain";
import type { ClubEvent } from "../../../../types/domain";
import { dayKey, eventWhere } from "../../dates";
import type { PublicThemeProps } from "../../types";
import bicycles from "./assets/bicycles.svg";
import friends from "./assets/friends.svg";
import postmark from "./assets/postmark.svg";
import { TicketArt } from "./TicketArt";
import "./fonts.css";
import "./scrapbook.css";

function YearbookHero() {
  return (
    <section className="sb-hero" aria-labelledby="sb-headline">
      <div className="sb-page">
        <div className="sb-caption">
          <h1 id="sb-headline">
            <span>Chuyện</span> <span>sân trường</span>
          </h1>
          <p>Cùng nhau tạo nên dấu ấn.</p>
        </div>
        <div className="sb-collage" aria-hidden="true">
          <div className="sb-scrap" />
          <div className="sb-notepaper" />
          <div className="sb-print sb-print-bikes">
            <img src={bicycles} width="480" height="370" alt="" />
          </div>
          <div className="sb-print sb-print-friends">
            <img src={friends} width="480" height="340" alt="" />
          </div>
          <svg
            className="sb-stars"
            fill="none"
            viewBox="0 0 880 420"
            stroke="currentColor"
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
          >
            <path d="M471 14l6 17 20-6-16 13 8 18-17-11-18 15 7-19-16-3 20-5zM465 49l-3 6m19-16 6 12" />
            <path d="M852 161l7 21 25-6-19 17 8 21-22-13-22 22 9-30-19-3 25-7zM878 155l13-15m-7 23 16-8" />
          </svg>
          <img
            className="sb-stamp"
            src={postmark}
            width="244"
            height="160"
            alt=""
          />
        </div>
      </div>
    </section>
  );
}

const ticketTime = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

function Ticket({ event, now }: { event: ClubEvent; now: number }) {
  const status = eventStatus(event, now);
  const greeting = status === "congratulation";
  const date = status === "unscheduled" ? "" : eventListDate(event);
  const timestamp = Date.parse(date);
  const localDate = dayKey(timestamp);
  const [year, month, day] = localDate.split("-");
  const dated = Boolean(localDate);
  const end = Date.parse(event.ends_at || "");
  const endDate = dayKey(end);
  const spansDays = !greeting && end > timestamp && endDate !== localDate;
  const venue = eventWhere(event);

  return (
    <article className="sb-ticket" data-event-id={event.id}>
      <Link className="sb-tearoff" to={eventPath(event.code, event.event_type)}>
        <span className="sr-only">Xem chi tiết:</span>
        <div className="sb-day">
          {dated ? (
            <time dateTime={date}>
              {greeting && <small>Ngày tạo</small>}
              <span>
                {day}/{month}/<wbr />
                {year}
              </span>
            </time>
          ) : (
            <span>{statusLabels[status]}</span>
          )}
        </div>
        <div className="sb-description">
          <h3 className="event-title">{event.title}</h3>
          <div className="sb-meta">
            {venue && (
              <span>
                <MapPin aria-hidden="true" />
                {venue}
              </span>
            )}
            {dated && !greeting && (
              <time dateTime={date}>
                <Clock3 aria-hidden="true" />
                {ticketTime.format(timestamp)}
              </time>
            )}
            {spansDays && event.ends_at && (
              <time dateTime={event.ends_at}>
                đến {endDate.split("-").reverse().join("/")} ·{" "}
                {ticketTime.format(end)}
              </time>
            )}
            {dated && <span className="sb-status">{statusLabels[status]}</span>}
          </div>
        </div>
        <TicketArt title={slug(event.title)} greeting={greeting} />
        <div className="sb-stub" aria-hidden="true">
          <span className="sb-barcode" />
          <span className="sb-arrow">
            <ArrowRight />
          </span>
        </div>
      </Link>
    </article>
  );
}

export default function Scrapbook({
  events,
  now,
  search,
  filters,
  feedback,
  loadMore,
}: PublicThemeProps) {
  return (
    <>
      <YearbookHero />
      <section className="sb-events" aria-labelledby="events-title">
        <h2 id="events-title" tabIndex={-1} className="sr-only">
          Sự kiện
        </h2>
        <div className="sb-tools">
          {search}
          {filters}
        </div>
        {feedback ?? (
          <div className="sb-tickets">
            {events.map((event) => (
              <Ticket key={event.id} event={event} now={now} />
            ))}
          </div>
        )}
        {loadMore}
      </section>
    </>
  );
}
