import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { JSONContent } from "@tiptap/react";
import {
  ArrowLeft,
  CalendarDays,
  Copy,
  Globe,
  MapPin,
  PartyPopper,
  ScanLine,
} from "lucide-react";
import { eventListDate } from "../../../lib/domain";
import { validQuoteDocument } from "../../../lib/quoteDocument";
import type { DashboardEvent } from "../staffEvents";
import type { DashboardViewProps } from "./contract";
import {
  EventControls,
  EventCover,
  EventLabels,
  EventPublicationBadge,
  EventPublicationControl,
  EventTitle,
} from "./EventParts";
import "./event-split.css";

const mobile = "(max-width: 55rem)";
const date = new Intl.DateTimeFormat("vi-VN", {
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
  timeZone: "Asia/Ho_Chi_Minh",
});
const clock = new Intl.DateTimeFormat("vi-VN", {
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
  timeZone: "Asia/Ho_Chi_Minh",
});

function Schedule({
  event,
  compact = false,
}: {
  event: DashboardEvent;
  compact?: boolean;
}) {
  const start = eventListDate(event);
  if (!start) return <>Chưa có lịch</>;
  const day = date.format(new Date(start));
  if (event.event_type === "congratulation" || !event.starts_at)
    return (
      <>
        {compact && "Ngày tạo: "}
        <time dateTime={start}>{day}</time>
      </>
    );
  const end = event.ends_at;
  const endDay = end && date.format(new Date(end));
  return (
    <>
      <time dateTime={start}>
        {day}
        {!compact && ` · ${clock.format(new Date(start))}`}
      </time>
      {!compact && end && (
        <>
          {" "}
          –{" "}
          <time dateTime={end}>
            {endDay !== day && `${endDay} · `}
            {clock.format(new Date(end))}
          </time>
        </>
      )}
    </>
  );
}

// Dashboard summaries use administrative typography, not rich invitation
// colors or heading levels. React renders the result as text, never HTML.
function blockText(node: JSONContent): string {
  if (node.type === "text") return node.text ?? "";
  if (node.type === "hardBreak") return "\n";
  const inline = node.type === "paragraph" || node.type === "heading";
  return (node.content ?? []).map(blockText).join(inline ? "" : "\n");
}

function EventDetails({ event }: { event: DashboardEvent }) {
  const staff = "staff_state" in event;
  const dated = event.event_type !== "congratulation" && !!event.starts_at;
  const location =
    !staff &&
    event.event_type !== "congratulation" &&
    (event.venue_name || event.address);
  const rich = !staff && event.description_rich;
  const description =
    !staff &&
    ((rich && validQuoteDocument(rich)
      ? blockText(rich as JSONContent).trim()
      : "") ||
      event.description);

  return (
    <>
      <div className="split-head">
        <div className="split-heading">
          <EventTitle event={event} />
          <div className="split-badges">
            <EventPublicationBadge event={event} />
            <EventLabels event={event} />
          </div>
        </div>
        <EventControls key={event.id} event={event} variant="detail" />
      </div>
      <EventCover event={event} className="split-hero" />
      <dl className="split-facts">
        <div>
          <dt>
            <CalendarDays size={18} aria-hidden="true" />
            {dated || staff ? "Ngày diễn ra" : "Ngày tạo"}
          </dt>
          <dd>
            <Schedule event={event} />
          </dd>
        </div>
        {location && (
          <div>
            <dt>
              <MapPin size={18} aria-hidden="true" />
              Địa điểm
            </dt>
            <dd>
              {location}
              {event.venue_name &&
                event.address &&
                event.address !== event.venue_name && (
                  <span>{event.address}</span>
                )}
            </dd>
          </div>
        )}
        <div>
          <dt>
            <Globe size={18} aria-hidden="true" />
            Công khai
          </dt>
          <dd>
            <EventPublicationControl event={event} />
          </dd>
        </div>
      </dl>
      {description && (
        <div className="split-description">
          <h3>Nội dung sự kiện</h3>
          <p>{description}</p>
        </div>
      )}
    </>
  );
}

type Pane = "both" | "list" | "detail";

export function EventSplitView({
  events,
  selectedId,
  onSelect,
}: DashboardViewProps) {
  const [pane, setPane] = useState<Pane>(() =>
    window.matchMedia?.(mobile).matches ? "list" : "both",
  );
  const selected = events.find((event) => event.id === selectedId) ?? events[0];
  const returnY = useRef<number | null>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const detail = useRef<HTMLElement>(null);
  const back = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const size = window.matchMedia?.(mobile);
    if (!size) return;
    function resize() {
      returnY.current = null;
      setPane(size.matches ? "list" : "both");
    }
    size.addEventListener("change", resize);
    return () => size.removeEventListener("change", resize);
  }, []);

  useLayoutEffect(() => {
    if (pane === "detail") {
      back.current?.focus({ preventScroll: true });
      detail.current?.scrollIntoView?.({ block: "start", behavior: "instant" });
    } else if (pane === "list" && returnY.current !== null) {
      selectedButton.current?.focus({ preventScroll: true });
      window.scrollTo({ top: returnY.current, behavior: "instant" });
      returnY.current = null;
    }
  }, [pane]);

  function choose(id: string) {
    onSelect(id);
    if (pane === "list") {
      returnY.current = window.scrollY;
      setPane("detail");
    } else if (detail.current) {
      // A sticky list remains actionable while reading a long description.
      const panel = detail.current;
      if (
        panel.getBoundingClientRect().top <
        parseFloat(getComputedStyle(panel).scrollMarginTop)
      )
        panel.scrollIntoView?.({ block: "start", behavior: "instant" });
    }
  }

  if (!selected) return null;
  return (
    <div className="event-split" data-pane={pane}>
      {pane !== "detail" && (
        <div
          className="admin-list split-list"
          role="group"
          aria-label="Danh sách sự kiện"
        >
          {events.map((event) => {
            const current = event.id === selected.id;
            const Icon =
              event.event_type === "congratulation"
                ? PartyPopper
                : event.duplicated_from_id
                  ? Copy
                  : "staff_state" in event
                    ? ScanLine
                    : CalendarDays;
            return (
              <article
                key={event.id}
                className="admin-event split-row"
                data-event-code={event.code}
                data-selected={current}
                aria-label={event.title}
              >
                <span className="split-icon" data-tint={event.code.length % 3}>
                  <Icon size={21} aria-hidden="true" />
                </span>
                <div className="split-summary">
                  <h2>
                    <button
                      ref={current ? selectedButton : null}
                      type="button"
                      className="split-select"
                      aria-label={`Xem chi tiết ${event.title}`}
                      aria-pressed={current}
                      aria-describedby={`split-date-${event.id} split-code-${event.id}`}
                      onClick={() => choose(event.id)}
                    >
                      <span>{event.title}</span>
                    </button>
                  </h2>
                  <p className="split-date" id={`split-date-${event.id}`}>
                    <CalendarDays size={14} aria-hidden="true" />
                    <span>
                      <Schedule event={event} compact />
                    </span>
                  </p>
                  <p className="event-code" id={`split-code-${event.id}`}>
                    {event.code}
                  </p>
                </div>
                <EventControls event={event} variant="compact" />
              </article>
            );
          })}
        </div>
      )}
      {pane !== "list" && (
        <section
          className="split-detail"
          ref={detail}
          aria-label="Chi tiết sự kiện"
        >
          {pane === "detail" && (
            <button
              ref={back}
              type="button"
              className="secondary split-back"
              onClick={() => setPane("list")}
            >
              <ArrowLeft size={18} aria-hidden="true" /> Quay lại danh sách
            </button>
          )}
          <EventDetails event={selected} />
        </section>
      )}
    </div>
  );
}
