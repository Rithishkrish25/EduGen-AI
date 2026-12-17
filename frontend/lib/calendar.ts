/**
 * Pure calendar helpers for the student / staff calendar pages.
 *
 * No React, no API, no demo imports — safe to unit-test directly
 * (frontend/tests imports this file).
 *
 * Conventions:
 * - `month` arguments are 0-based, matching the JavaScript Date API
 *   (0 = January, 11 = December).
 * - Weeks start on Sunday (see WEEKDAY_LABELS).
 * - A "day key" is a local-time `YYYY-MM-DD` string (see dayKey), used to
 *   match events to grid cells without timezone drift.
 */

export type CalendarEventType = "assignment" | "online_class" | "quiz";

export interface CalendarEvent {
  id: string;
  type: CalendarEventType;
  title: string;
  subjectCode: string;
  subjectName: string;
  /** ISO timestamp the event starts (assignment deadline, class start, quiz start). */
  startAt: string;
  /** ISO timestamp the event ends, when known. */
  endAt: string | null;
  /** In-app route to open when the event is clicked ("" when not linkable). */
  href: string;
  status: string;
}

export interface CalendarDayCell {
  /** Local midnight of this cell's day. */
  date: Date;
  /** Local `YYYY-MM-DD` key for matching events (see groupEventsByDay). */
  key: string;
  /** Day of month, 1–31. */
  day: number;
  /** True when the day belongs to the requested month (false for padding days). */
  inMonth: boolean;
  /** True when the day is today (local time). */
  isToday: boolean;
}

export const WEEKDAY_LABELS = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const;

export const MONTH_LABELS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;

function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * Local `YYYY-MM-DD` key for a Date or ISO timestamp.
 * Returns "" for an invalid date so callers can skip it safely.
 */
export function dayKey(value: Date | string): string {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/**
 * Build the 6-week (42-cell) month grid for `year` / `month` (0-based),
 * Sunday-first, padded with the trailing days of the previous month and
 * the leading days of the next month so every week row is complete.
 *
 * buildMonthGrid(2026, 11) -> 42 CalendarDayCell entries covering
 * December 2026 plus padding days.
 */
export function buildMonthGrid(
  year: number,
  month: number,
  today: Date = new Date()
): CalendarDayCell[] {
  const firstOfMonth = new Date(year, month, 1);
  // Step back to the Sunday on or before the 1st.
  const gridStart = new Date(
    firstOfMonth.getFullYear(),
    firstOfMonth.getMonth(),
    1 - firstOfMonth.getDay()
  );
  const todayKey = dayKey(today);

  return Array.from({ length: 42 }, (_, index) => {
    const date = new Date(
      gridStart.getFullYear(),
      gridStart.getMonth(),
      gridStart.getDate() + index
    );
    const key = dayKey(date);
    return {
      date,
      key,
      day: date.getDate(),
      inMonth: date.getMonth() === firstOfMonth.getMonth(),
      isToday: key === todayKey,
    };
  });
}

/**
 * Group events by the local day they start on.
 * Returns a Map from day key (`YYYY-MM-DD`) to that day's events,
 * each day's list sorted like sortAgenda. Events with an invalid
 * startAt are skipped.
 */
export function groupEventsByDay(
  events: CalendarEvent[]
): Map<string, CalendarEvent[]> {
  const grouped = new Map<string, CalendarEvent[]>();
  for (const event of sortAgenda(events)) {
    const key = dayKey(event.startAt);
    if (!key) continue;
    const list = grouped.get(key);
    if (list) list.push(event);
    else grouped.set(key, [event]);
  }
  return grouped;
}

/**
 * Agenda order: earliest start first, then earliest end, then title.
 * Events with an invalid startAt sort last. Returns a new array;
 * the input is not mutated.
 */
export function sortAgenda(events: CalendarEvent[]): CalendarEvent[] {
  const time = (value: string | null): number => {
    if (!value) return Number.POSITIVE_INFINITY;
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
  };
  return [...events].sort((a, b) => {
    const byStart = time(a.startAt) - time(b.startAt);
    if (byStart !== 0) return byStart;
    const byEnd = time(a.endAt) - time(b.endAt);
    if (byEnd !== 0) return byEnd;
    return a.title.localeCompare(b.title);
  });
}

/** Shift a (year, 0-based month) pair by `delta` months, rolling the year. */
export function addMonths(
  year: number,
  month: number,
  delta: number
): { year: number; month: number } {
  const shifted = new Date(year, month + delta, 1);
  return { year: shifted.getFullYear(), month: shifted.getMonth() };
}

/** "December 2026" label for a (year, 0-based month) pair. */
export function monthLabel(year: number, month: number): string {
  const label = MONTH_LABELS[((month % 12) + 12) % 12];
  return `${label} ${year}`;
}
