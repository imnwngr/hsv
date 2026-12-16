import { CalendarCheck, Check, ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useRef, type KeyboardEvent } from "react";
import { dayKey, eventOnDay, mondayFor, shiftDay } from "../../dates";
import type { PublicThemeProps } from "../../types";

const weekdayNames = [
  "Thứ Hai",
  "Thứ Ba",
  "Thứ Tư",
  "Thứ Năm",
  "Thứ Sáu",
  "Thứ Bảy",
  "Chủ nhật",
];

type WeekProps = Pick<
  PublicThemeProps,
  | "weekStart"
  | "setWeekStart"
  | "now"
  | "matchingEvents"
  | "calendarAnchor"
  | "selectedDay"
  | "setSelectedDay"
>;

export function WeekCalendar({
  weekStart,
  setWeekStart,
  now,
  matchingEvents,
  calendarAnchor,
  selectedDay,
  setSelectedDay,
}: WeekProps) {
  const today = dayKey(now);
  const thisWeek = mondayFor(today);
  const inCurrentWeek = thisWeek === weekStart;
  const dayGroup = useRef<HTMLDivElement>(null);
  const days = useMemo(
    () =>
      weekdayNames.map((name, index) => {
        const day = shiftDay(weekStart, index);
        const count = matchingEvents.reduce(
          (total, event) => total + Number(eventOnDay(event, day)),
          0,
        );
        const [year, month, date] = day.split("-");
        return {
          day,
          date,
          month,
          count,
          label: `${name}, ngày ${Number(date)} tháng ${Number(month)} năm ${year}, ${count} sự kiện`,
        };
      }),
    [weekStart, matchingEvents],
  );
  // Prioritize the filtered date when the week straddles a month or year.
  const [year, month] = (
    calendarAnchor || (inCurrentWeek ? today : days[3].day)
  ).split("-");
  const range = `${days[0].date}/${days[0].month} – ${days[6].date}/${days[6].month}`;
  function returnToToday() {
    setWeekStart(thisWeek);
    requestAnimationFrame(() =>
      dayGroup.current
        ?.querySelector<HTMLButtonElement>('[aria-current="date"]')
        ?.focus(),
    );
  }
  function moveFocus(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const target = {
      ArrowLeft: Math.max(0, index - 1),
      ArrowRight: Math.min(6, index + 1),
      Home: 0,
      End: 6,
    }[event.key];
    if (target === undefined) return;
    event.preventDefault();
    dayGroup.current?.querySelectorAll("button")[target].focus();
  }
  return (
    <>
      <div className="cal-hero">
        <div className="cal-hero-copy">
          <p aria-live="polite" aria-atomic="true">
            Tháng {Number(month)}, {year}
            <svg aria-hidden="true" viewBox="0 0 86 18" fill="none">
              <path
                d="M4 14 Q41 1 81 6"
                stroke="currentColor"
                strokeLinecap="round"
                strokeWidth="7"
              />
            </svg>
          </p>
          <h1>Lịch hoạt động sinh viên</h1>
        </div>
      </div>
      <div className="cal-week" role="group" aria-label="Lịch tuần">
        <button
          className="cal-pager"
          type="button"
          aria-label="Tuần trước"
          onClick={() => setWeekStart(shiftDay(weekStart, -7))}
        >
          <ChevronLeft aria-hidden="true" />
        </button>
        <div className="cal-week-caption">
          <span aria-live="polite">{range}</span>
          {!inCurrentWeek && (
            <button className="cal-today" type="button" onClick={returnToToday}>
              <CalendarCheck size={17} aria-hidden="true" />
              Hôm nay
            </button>
          )}
        </div>
        <div className="cal-days" ref={dayGroup}>
          {days.map(({ day, date, month: dayMonth, count, label }, index) => {
            const selected = selectedDay === day;
            return (
              <button
                key={day}
                className="cal-day"
                type="button"
                data-day={day}
                data-event-count={count}
                aria-pressed={selected}
                aria-current={today === day ? "date" : undefined}
                title={label}
                onClick={() => setSelectedDay(selected ? "" : day)}
                onKeyDown={(event) => moveFocus(event, index)}
              >
                <span>{index === 6 ? "CN" : `T${index + 2}`}</span>
                <strong>
                  {date}
                  {dayMonth !== month && <small>/{dayMonth}</small>}
                </strong>
                <span className="sr-only">, {label}</span>
                <span className="cal-indicator" aria-hidden="true">
                  {selected && <Check size={14} strokeWidth={3} />}
                  {count > 0 && <span />}
                </span>
              </button>
            );
          })}
        </div>
        <button
          className="cal-pager"
          type="button"
          aria-label="Tuần sau"
          onClick={() => setWeekStart(shiftDay(weekStart, 7))}
        >
          <ChevronRight aria-hidden="true" />
        </button>
      </div>
    </>
  );
}
