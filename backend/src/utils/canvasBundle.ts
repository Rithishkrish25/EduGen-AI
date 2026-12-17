import { createHash } from "crypto";

/**
 * Pure helpers for the Canvas bundle (announcements, assignment
 * comments, bulk-download ZIP, duplicate detection, calendar
 * aggregate, deadline reminders).
 *
 * No DB / env / filesystem access here so these can be unit-tested
 * directly (backend/tests/canvasBundle.test.ts).
 */

/* ------------------------------------------------------------------ */
/* Announcements                                                       */
/* ------------------------------------------------------------------ */

export type AnnouncementStatus = "draft" | "published";

export function isAnnouncementStatus(
  value: unknown
): value is AnnouncementStatus {
  return value === "draft" || value === "published";
}

export const MAX_ANNOUNCEMENT_TITLE_LENGTH = 255;
export const MAX_ANNOUNCEMENT_MESSAGE_LENGTH = 10000;

/* ------------------------------------------------------------------ */
/* Comments                                                            */
/* ------------------------------------------------------------------ */

export const MAX_COMMENT_BODY_LENGTH = 2000;

/** Trimmed comment body, or null when empty / over the limit. */
export function normalizeCommentBody(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const body = value.trim();
  if (body.length < 1 || body.length > MAX_COMMENT_BODY_LENGTH) return null;
  return body;
}

/* ------------------------------------------------------------------ */
/* Duplicate detection                                                 */
/* ------------------------------------------------------------------ */

/** SHA-256 hex digest of a file buffer (stored as file_hash). */
export function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

export function isSha256Hex(value: unknown): value is string {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value);
}

export interface DuplicateCandidate {
  studentId: string;
  fileName: string;
  fileSize: number;
  fileHash: string | null;
}

/**
 * True when two DIFFERENT students' submissions for the same
 * assignment look identical:
 * - both hashes present: duplicate iff the hashes are equal (equal
 *   name+size with different hashes is proven-different content);
 * - either hash missing (rows submitted before migration 024):
 *   fall back to same file_name + file_size.
 */
export function submissionsLookIdentical(
  a: DuplicateCandidate,
  b: DuplicateCandidate
): boolean {
  if (a.studentId === b.studentId) return false;
  if (a.fileHash && b.fileHash) return a.fileHash === b.fileHash;
  return a.fileName === b.fileName && a.fileSize === b.fileSize;
}

/**
 * Flag every entry that has at least one look-identical counterpart
 * from another student. Returns a new array; input is not mutated.
 */
export function markPossibleDuplicates<T extends DuplicateCandidate>(
  entries: T[]
): Array<T & { possibleDuplicate: boolean }> {
  return entries.map((entry, index) => ({
    ...entry,
    possibleDuplicate: entries.some(
      (other, otherIndex) =>
        otherIndex !== index && submissionsLookIdentical(entry, other)
    ),
  }));
}

/* ------------------------------------------------------------------ */
/* Bulk-download ZIP naming + manifest                                 */
/* ------------------------------------------------------------------ */

/**
 * Make one path segment safe for a ZIP entry name: strip directory
 * separators / traversal, control chars and other unsafe characters,
 * collapse whitespace, cap the length. Never returns "" (falls back
 * to "file") and never returns "." / "..".
 */
export function sanitizeZipSegment(value: string, maxLength = 80): string {
  const cleaned = value
    .replace(/[\\/:*?"<>|]/g, "_")
    .replace(/[\u0000-\u001f\u007f]/g, "_")
    .replace(/\s+/g, " ")
    .replace(/^\.+/, "")
    .trim()
    .slice(0, maxLength)
    .trim();
  return cleaned && cleaned !== "." && cleaned !== ".." ? cleaned : "file";
}

/**
 * ZIP entry name for one submission:
 *   "<registerNumber>_<studentName>_<originalFileName>"
 * (register number omitted when unknown). The original extension is
 * preserved. Uniqueness within the archive is the caller's job (see
 * dedupeZipEntryNames) because two students can share a name.
 */
export function buildSubmissionZipEntryName(input: {
  registerNumber: string | null;
  studentName: string;
  fileName: string;
}): string {
  const parts: string[] = [];
  if (input.registerNumber && input.registerNumber.trim()) {
    parts.push(sanitizeZipSegment(input.registerNumber.trim(), 40));
  }
  parts.push(sanitizeZipSegment(input.studentName, 60));
  parts.push(sanitizeZipSegment(input.fileName, 120));
  return parts.join("_");
}

/** Append " (2)", " (3)", ... before the extension on collisions. */
export function dedupeZipEntryNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((name) => {
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    if (count === 1) return name;
    const dot = name.lastIndexOf(".");
    if (dot > 0) {
      return `${name.slice(0, dot)} (${count})${name.slice(dot)}`;
    }
    return `${name} (${count})`;
  });
}

/** One CSV field, quoted when it contains a comma/quote/newline. */
export function csvField(value: string | number | boolean | null): string {
  if (value === null) return "";
  const text = String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export interface ManifestRow {
  zipEntryName: string;
  registerNumber: string | null;
  studentName: string;
  email: string;
  fileName: string;
  fileSize: number;
  submittedAt: string;
  isLate: boolean;
  status: string;
  marks: number | null;
  possibleDuplicate: boolean;
  /** False when the stored file could not be read (row kept, file skipped). */
  includedInZip: boolean;
}

/** _manifest.csv content for the bulk-download ZIP. */
export function buildManifestCsv(rows: ManifestRow[]): string {
  const header = [
    "zip_entry_name",
    "register_number",
    "student_name",
    "email",
    "file_name",
    "file_size_bytes",
    "submitted_at",
    "is_late",
    "status",
    "marks",
    "possible_duplicate",
    "included_in_zip",
  ].join(",");
  const lines = rows.map((row) =>
    [
      csvField(row.zipEntryName),
      csvField(row.registerNumber),
      csvField(row.studentName),
      csvField(row.email),
      csvField(row.fileName),
      csvField(row.fileSize),
      csvField(row.submittedAt),
      csvField(row.isLate),
      csvField(row.status),
      csvField(row.marks),
      csvField(row.possibleDuplicate),
      csvField(row.includedInZip),
    ].join(",")
  );
  return [header, ...lines].join("\r\n") + "\r\n";
}

/* ------------------------------------------------------------------ */
/* Calendar                                                            */
/* ------------------------------------------------------------------ */

export type CalendarEventType = "assignment" | "online_class" | "quiz";

export interface CalendarEvent {
  id: string;
  type: CalendarEventType;
  title: string;
  subjectCode: string;
  subjectName: string;
  startAt: string;
  endAt: string | null;
  href: string;
  status: string;
}

export interface CalendarRange {
  from: Date;
  to: Date;
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const MAX_CALENDAR_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

function parseRangeBound(
  value: string | undefined,
  endOfDay: boolean
): Date | null {
  if (!value || !value.trim()) return null;
  const trimmed = value.trim();
  if (DATE_ONLY.test(trimmed)) {
    const parsed = new Date(`${trimmed}T00:00:00.000Z`);
    if (Number.isNaN(parsed.getTime())) return null;
    // A date-only `to` means "through that day" (inclusive).
    return endOfDay
      ? new Date(parsed.getTime() + 24 * 60 * 60 * 1000 - 1)
      : parsed;
  }
  const parsed = new Date(trimmed);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Resolve the ?from=&to= calendar range. Defaults to the current
 * month plus/minus one month (UTC month boundaries). Returns null
 * when a supplied bound is unparseable, from > to, or the range is
 * wider than a year (caller turns that into a 400).
 */
export function parseCalendarRange(
  fromParam: string | undefined,
  toParam: string | undefined,
  now: Date = new Date()
): CalendarRange | null {
  const defaultFrom = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)
  );
  const defaultTo = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 1) - 1
  );
  const from = fromParam ? parseRangeBound(fromParam, false) : defaultFrom;
  const to = toParam ? parseRangeBound(toParam, true) : defaultTo;
  if (!from || !to) return null;
  if (from.getTime() > to.getTime()) return null;
  if (to.getTime() - from.getTime() > MAX_CALENDAR_RANGE_MS) return null;
  return { from, to };
}

/** Agenda order: earliest start, then earliest end, then title. */
export function sortCalendarEvents(events: CalendarEvent[]): CalendarEvent[] {
  const time = (value: string | null): number => {
    if (!value) return Number.POSITIVE_INFINITY;
    const parsed = new Date(value).getTime();
    return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
  };
  const compare = (x: number, y: number): number =>
    x === y ? 0 : x < y ? -1 : 1;
  return [...events].sort((a, b) => {
    const byStart = compare(time(a.startAt), time(b.startAt));
    if (byStart !== 0) return byStart;
    const byEnd = compare(time(a.endAt), time(b.endAt));
    if (byEnd !== 0) return byEnd;
    return a.title.localeCompare(b.title);
  });
}

/**
 * online_classes stores class_date (DATE) + start_time (TIME) with no
 * timezone. Classes are scheduled in campus local time (IST,
 * UTC+05:30), so combine them at that offset and return ISO instants.
 * Accepts the text forms ("2026-12-20", "10:00:00") the service
 * selects via ::text casts.
 */
export function onlineClassWindow(
  classDate: string,
  startTime: string,
  durationMinutes: number
): { startAt: string; endAt: string } | null {
  const datePart = classDate.slice(0, 10);
  const timePart = startTime.slice(0, 8).padEnd(8, ":00");
  if (!DATE_ONLY.test(datePart) || !/^\d{2}:\d{2}:\d{2}$/.test(timePart)) {
    return null;
  }
  const start = new Date(`${datePart}T${timePart}+05:30`);
  if (Number.isNaN(start.getTime())) return null;
  const duration =
    Number.isFinite(durationMinutes) && durationMinutes > 0
      ? durationMinutes
      : 0;
  return {
    startAt: start.toISOString(),
    endAt: new Date(start.getTime() + duration * 60 * 1000).toISOString(),
  };
}

/* ------------------------------------------------------------------ */
/* Deadline reminders                                                  */
/* ------------------------------------------------------------------ */

export type ReminderWindowHours = 24 | 2;

const HOUR_MS = 60 * 60 * 1000;

/**
 * Which reminder (if any) is due for a deadline at `now`:
 * - more than 2h and at most 24h remaining -> 24
 * - more than 0 and at most 2h remaining   -> 2
 * - already past, or more than 24h away    -> null
 */
export function reminderWindowFor(
  deadline: Date | string,
  now: Date | string
): ReminderWindowHours | null {
  const remainingMs =
    new Date(deadline).getTime() - new Date(now).getTime();
  if (!Number.isFinite(remainingMs) || remainingMs <= 0) return null;
  if (remainingMs <= 2 * HOUR_MS) return 2;
  if (remainingMs <= 24 * HOUR_MS) return 24;
  return null;
}
