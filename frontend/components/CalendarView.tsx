"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  EmptyState,
  Notice,
  PageHeading,
  secondaryBtnClass,
} from "@/components/ClassAssignmentUI";
import { ApiError } from "@/lib/api";
import {
  CalendarEvent,
  CalendarEventType,
  WEEKDAY_LABELS,
  addMonths,
  buildMonthGrid,
  dayKey,
  groupEventsByDay,
  monthLabel,
  sortAgenda,
} from "@/lib/calendar";
import { formatDate, formatDateTime } from "@/lib/format";

/**
 * Colour coding, kept inside the ivory / navy / gold palette:
 * assignment = gold accent, online class = deep teal-navy, quiz = muted violet.
 */
export const EVENT_TYPE_META: Record<
  CalendarEventType,
  { label: string; chip: string; dot: string }
> = {
  assignment: {
    label: "Assignment deadline",
    chip: "border-accent/50 bg-accent/15 text-accent-hover hover:bg-accent/25",
    dot: "bg-accent",
  },
  online_class: {
    label: "Online class",
    chip: "border-[#0f766e]/40 bg-[#0f766e]/10 text-[#0b5a53] hover:bg-[#0f766e]/20",
    dot: "bg-[#0f766e]",
  },
  quiz: {
    label: "Quiz",
    chip: "border-[#7c5cbf]/40 bg-[#7c5cbf]/10 text-[#5b3fa8] hover:bg-[#7c5cbf]/20",
    dot: "bg-[#7c5cbf]",
  },
};

const EVENT_TYPES: CalendarEventType[] = ["assignment", "online_class", "quiz"];
const MAX_CHIPS_PER_DAY = 3;

function eventTimeLabel(event: CalendarEvent): string {
  const start = new Date(event.startAt);
  if (Number.isNaN(start.getTime())) return "";
  const time = start.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
  });
  if (event.endAt) {
    const end = new Date(event.endAt);
    if (!Number.isNaN(end.getTime()) && dayKey(end) === dayKey(start)) {
      return `${time} – ${end.toLocaleTimeString("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
      })}`;
    }
  }
  return time;
}

function EventChip({ event }: { event: CalendarEvent }) {
  const meta = EVENT_TYPE_META[event.type];
  const classes = `block truncate rounded border px-1.5 py-0.5 text-[11px] font-medium leading-tight ${meta.chip}`;
  const title = `${meta.label}: ${event.title}${
    event.subjectCode ? ` (${event.subjectCode})` : ""
  } · ${formatDateTime(event.startAt)}`;
  if (!event.href) {
    return (
      <span className={classes} title={title}>
        {event.title}
      </span>
    );
  }
  return (
    <Link href={event.href} className={classes} title={title}>
      {event.title}
    </Link>
  );
}

/**
 * Month calendar + agenda shared by /student/calendar and /staff/calendar.
 * The caller supplies the loader (student or staff endpoint).
 */
export default function CalendarView({
  eyebrow,
  description,
  load,
}: {
  eyebrow: string;
  description: string;
  load: () => Promise<CalendarEvent[]>;
}) {
  const today = useMemo(() => new Date(), []);
  const [cursor, setCursor] = useState({
    year: today.getFullYear(),
    month: today.getMonth(),
  });
  const [events, setEvents] = useState<CalendarEvent[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    load()
      .then((list) => {
        if (active) setEvents(list);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load your calendar. Please try again."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // Load once on mount; the loader identity is stable per page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const cells = useMemo(
    () => buildMonthGrid(cursor.year, cursor.month, today),
    [cursor, today]
  );
  const byDay = useMemo(() => groupEventsByDay(events), [events]);

  // Agenda: events inside the visible month first-class; if the month is
  // empty, fall back to everything upcoming so the list is never blank
  // while future deadlines exist.
  const agenda = useMemo(() => {
    const sorted = sortAgenda(events);
    const monthPrefix = `${cursor.year}-${String(cursor.month + 1).padStart(2, "0")}-`;
    const inMonth = sorted.filter((event) =>
      dayKey(event.startAt).startsWith(monthPrefix)
    );
    if (inMonth.length > 0) return { events: inMonth, scope: "month" as const };
    const upcoming = sorted.filter(
      (event) => new Date(event.startAt).getTime() >= today.getTime()
    );
    return { events: upcoming, scope: "upcoming" as const };
  }, [events, cursor, today]);

  const isCurrentMonth =
    cursor.year === today.getFullYear() && cursor.month === today.getMonth();

  return (
    <>
      <PageHeading
        eyebrow={eyebrow}
        title="Calendar"
        description={description}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-label="Previous month"
              onClick={() =>
                setCursor((current) => addMonths(current.year, current.month, -1))
              }
              className={secondaryBtnClass}
            >
              ← Prev
            </button>
            <button
              type="button"
              onClick={() =>
                setCursor({ year: today.getFullYear(), month: today.getMonth() })
              }
              disabled={isCurrentMonth}
              className={secondaryBtnClass}
            >
              Today
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() =>
                setCursor((current) => addMonths(current.year, current.month, 1))
              }
              className={secondaryBtnClass}
            >
              Next →
            </button>
          </div>
        }
      />

      {error && <Notice kind="error">{error}</Notice>}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-bold tracking-tight text-foreground">
          {monthLabel(cursor.year, cursor.month)}
        </h3>
        <ul className="flex flex-wrap items-center gap-x-4 gap-y-1" aria-label="Legend">
          {EVENT_TYPES.map((type) => (
            <li
              key={type}
              className="flex items-center gap-1.5 text-xs font-medium text-muted"
            >
              <span
                aria-hidden="true"
                className={`h-2.5 w-2.5 rounded-full ${EVENT_TYPE_META[type].dot}`}
              />
              {EVENT_TYPE_META[type].label}
            </li>
          ))}
        </ul>
      </div>

      {loading ? (
        <p className="text-sm text-muted">Loading calendar…</p>
      ) : (
        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[1.7fr_1fr]">
          {/* Month grid */}
          <section
            aria-label={`Calendar for ${monthLabel(cursor.year, cursor.month)}`}
            className="overflow-hidden rounded-lg border border-border bg-background"
          >
            <div className="grid grid-cols-7 border-b border-border bg-surface-muted">
              {WEEKDAY_LABELS.map((label) => (
                <div
                  key={label}
                  className="px-2 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-muted"
                >
                  <span className="sm:hidden">{label[0]}</span>
                  <span className="hidden sm:inline">{label}</span>
                </div>
              ))}
            </div>
            <div className="grid grid-cols-7">
              {cells.map((cell, index) => {
                const dayEvents = byDay.get(cell.key) ?? [];
                const visible = dayEvents.slice(0, MAX_CHIPS_PER_DAY);
                const extra = dayEvents.length - visible.length;
                return (
                  <div
                    key={cell.key}
                    className={`min-h-20 border-border p-1.5 sm:min-h-24 sm:p-2 ${
                      index % 7 !== 6 ? "border-r" : ""
                    } ${index < 35 ? "border-b" : ""} ${
                      cell.inMonth ? "" : "bg-surface-muted/50"
                    } ${cell.isToday ? "bg-accent/5" : ""}`}
                  >
                    <p
                      className={`mb-1 flex h-6 w-6 items-center justify-center rounded-full text-xs font-semibold ${
                        cell.isToday
                          ? "bg-primary text-primary-foreground"
                          : cell.inMonth
                            ? "text-foreground"
                            : "text-muted/60"
                      }`}
                      aria-label={cell.isToday ? `Today, ${formatDate(cell.key)}` : undefined}
                    >
                      {cell.day}
                    </p>
                    {/* Chips on wider screens, dots on phones */}
                    <div className="hidden space-y-1 sm:block">
                      {visible.map((event) => (
                        <EventChip key={event.id} event={event} />
                      ))}
                      {extra > 0 && (
                        <p className="px-1 text-[11px] font-medium text-muted">
                          +{extra} more
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1 px-0.5 sm:hidden" aria-hidden="true">
                      {dayEvents.slice(0, 4).map((event) => (
                        <span
                          key={event.id}
                          className={`h-1.5 w-1.5 rounded-full ${EVENT_TYPE_META[event.type].dot}`}
                        />
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>

          {/* Agenda */}
          <section
            aria-label="Agenda"
            className="h-fit rounded-lg border border-border bg-background p-5"
          >
            <span className="section-label">
              {agenda.scope === "month" ? "This Month" : "Coming Up"}
            </span>
            {agenda.events.length === 0 ? (
              <p className="mt-3 text-sm text-muted">
                Nothing scheduled. Assignment deadlines, online classes and
                quizzes will appear here.
              </p>
            ) : (
              <ul className="mt-3 divide-y divide-border">
                {agenda.events.map((event) => {
                  const meta = EVENT_TYPE_META[event.type];
                  const body = (
                    <>
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full ${meta.dot}`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold text-foreground">
                          {event.title}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {meta.label}
                          {event.subjectCode
                            ? ` · ${event.subjectCode}${event.subjectName ? ` ${event.subjectName}` : ""}`
                            : ""}
                        </span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {formatDate(event.startAt)}
                          {eventTimeLabel(event)
                            ? ` · ${eventTimeLabel(event)}`
                            : ""}
                          {event.status ? ` · ${event.status}` : ""}
                        </span>
                      </span>
                    </>
                  );
                  return (
                    <li key={event.id}>
                      {event.href ? (
                        <Link
                          href={event.href}
                          className="flex gap-3 rounded-md px-2 py-3 hover:bg-primary/5"
                        >
                          {body}
                        </Link>
                      ) : (
                        <div className="flex gap-3 px-2 py-3">{body}</div>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </section>
        </div>
      )}

      {!loading && !error && events.length === 0 && (
        <div className="mt-6">
          <EmptyState
            title="No calendar events yet"
            description="When assignments are published, online classes are scheduled, or quizzes are announced, they will show up on this calendar."
          />
        </div>
      )}
    </>
  );
}
