import { ArrowRight, Calendar, MapPin } from "lucide-react";
import { Link } from "react-router-dom";
import {
  eventPath,
  eventStatus,
  slug,
  statusLabels,
} from "../../../../lib/domain";
import type { ClubEvent } from "../../../../types/domain";
import { eventWhen, eventWhere } from "../../dates";
import type { PublicThemeProps } from "../../types";

import megaphone from "../../assets/clay/megaphone.webp";
import star from "../../assets/clay/star.webp";
import plane from "../../assets/clay/plane.webp";
import ticket from "../../assets/clay/ticket.webp";
import spiral from "../../assets/clay/spiral.webp";
import cap from "../../assets/clay/cap.webp";
import tent from "../../assets/clay/tent.webp";
import lantern from "../../assets/clay/lantern.webp";
import books from "../../assets/clay/books.webp";
import trophy from "../../assets/clay/trophy.webp";
import gift from "../../assets/clay/gift.webp";
import "./clay.css";

function illustrationFor(event: ClubEvent) {
  if (event.event_type === "congratulation") return gift;
  const name = slug(event.title);
  if (/trung-thu|trang-ram|long-den|dem-trang|le-hoi-den/.test(name))
    return lantern;
  if (/tan-sinh-vien|tot-nghiep|khai-giang|hoc-bong|tuyen-sinh/.test(name))
    return cap;
  if (
    /giai-dau|cuoc-thi|hoi-thi|thi-dau|the-thao|bong-da|bong-chuyen|cau-long|khen-thuong/.test(
      name,
    )
  )
    return trophy;
  if (/sach|hoi-thao|hoc-thuat|tap-huan|toa-dam|workshop|thu-vien/.test(name))
    return books;
  if (/cau-lac-bo|clb|hoi-trai|ngay-hoi|le-hoi|giao-luu/.test(name))
    return tent;
  if (
    /thien-nguyen|tinh-nguyen|tang-qua|trao-qua|sinh-nhat|giang-sinh/.test(name)
  )
    return gift;
  // An unclassified event keeps its illustration when the list is filtered.
  const choices = [cap, tent, books, trophy];
  return choices[
    Array.from(event.code).reduce((sum, char) => sum + char.charCodeAt(0), 0) %
      choices.length
  ];
}

function ClayArtwork() {
  return (
    <div className="clay-artwork" aria-hidden="true">
      <img className="clay-star" alt="" src={star} />
      <img
        className="clay-megaphone"
        alt=""
        src={megaphone}
        fetchPriority="high"
      />
      <img className="clay-plane" alt="" src={plane} />
      <svg className="clay-trail" viewBox="0 0 158 100" fill="none">
        <path
          d="M5 93C65 82 117 47 102 19C88 -7 41 11 51 44C59 69 121 63 152 22"
          stroke="currentColor"
          strokeLinecap="round"
          strokeDasharray="10 15"
          strokeWidth="6"
        />
      </svg>
      <img className="clay-ticket" alt="" src={ticket} />
      <svg className="clay-accent" viewBox="0 0 62 65" fill="none">
        <path
          d="M9 26L17 7M27 40L45 24M38 57L55 53"
          stroke="currentColor"
          strokeWidth="12"
          strokeLinecap="round"
        />
      </svg>
      <img className="clay-spiral" alt="" src={spiral} />
    </div>
  );
}

function ClayCard({
  event,
  now,
  index,
}: {
  event: ClubEvent;
  now: number;
  index: number;
}) {
  const status = eventStatus(event, now);
  const venue = eventWhere(event);
  return (
    <article className="event-row clay-card" data-event-id={event.id}>
      <Link
        className="clay-card-link"
        to={eventPath(event.code, event.event_type)}
      >
        <span className="sr-only">Xem chi tiết</span>
        <div className="clay-figure">
          <img
            src={illustrationFor(event)}
            alt=""
            loading={index < 3 ? "eager" : "lazy"}
            decoding="async"
          />
        </div>
        <div className="clay-details">
          <h3 className="event-title">{event.title}</h3>
          <div className="clay-card-body">
            <div className="clay-meta">
              {status !== "unscheduled" && (
                <span
                  className={status === "upcoming" ? "sr-only" : "clay-status"}
                >
                  {statusLabels[status]}
                </span>
              )}
              <p>
                <Calendar aria-hidden="true" />
                <span>{eventWhen(event)}</span>
              </p>
              {venue && (
                <p>
                  <MapPin aria-hidden="true" />
                  <span>{venue}</span>
                </p>
              )}
            </div>
            <span className="clay-arrow" aria-hidden="true">
              <ArrowRight />
            </span>
          </div>
        </div>
      </Link>
    </article>
  );
}

export default function ClayHome({
  events,
  now,
  search,
  filters,
  feedback,
  loadMore,
}: PublicThemeProps) {
  return (
    <div className="clay-home">
      <div className="clay-hero">
        <ClayArtwork />
        <h1>Hôm nay có gì?</h1>
        <p>Khám phá sự kiện tại CTUT.</p>
        <div className="clay-search">{search}</div>
      </div>
      <section className="clay-listing" aria-labelledby="events-title">
        <h2 id="events-title" className="sr-only" tabIndex={-1}>
          Sự kiện
        </h2>
        {filters}
        {feedback || (
          <div className="clay-grid">
            {events.map((event, index) => (
              <ClayCard key={event.id} event={event} index={index} now={now} />
            ))}
          </div>
        )}
        {loadMore}
      </section>
    </div>
  );
}
