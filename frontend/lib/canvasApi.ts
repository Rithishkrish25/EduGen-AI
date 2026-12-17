import { API_BASE_URL, ApiError } from "./api";
import type { CalendarEvent, CalendarEventType } from "./calendar";
import { FRIENDLY_SERVER_MESSAGE, demoResponse, getDemoUser } from "./demo";

/**
 * Canvas bundle API client: Announcements + Calendar.
 * (Assignment comments and bulk download live in lib/classAssignmentApi.ts.)
 *
 * Routes (backend + demo mock implement these exact paths):
 *   POST   /staff/announcements
 *   GET    /staff/announcements
 *   PATCH  /staff/announcements/:id
 *   DELETE /staff/announcements/:id
 *   GET    /student/announcements
 *   POST   /student/announcements/:id/read
 *   GET    /student/calendar   -> { events: CalendarEvent[] }
 *   GET    /staff/calendar     -> { events: CalendarEvent[] }
 *
 * Demo Mode: when a demo session is active every call is routed through
 * demoResponse() (same interception pattern as lib/classAssignmentApi.ts),
 * so the demo mock in lib/demo.ts serves these pages without a server.
 */

export type { CalendarEvent, CalendarEventType } from "./calendar";

// ─── Types ────────────────────────────────────────────────────────────────────

export type AnnouncementStatus = "draft" | "published";

export interface Announcement {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  staffId: string;
  staffName: string;
  title: string;
  message: string;
  isPinned: boolean;
  status: AnnouncementStatus;
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Student view: whether this student has read it. Staff view: false. */
  isRead: boolean;
}

export interface CreateAnnouncementInput {
  subjectId: string;
  title: string;
  message: string;
  isPinned: boolean;
  status: AnnouncementStatus;
}

export type UpdateAnnouncementInput = Partial<
  Omit<CreateAnnouncementInput, "subjectId">
>;

// ─── Internal fetch helper (mirrors lib/classAssignmentApi.ts) ───────────────

async function req<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (getDemoUser()) {
    return demoResponse(path, options) as T;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      credentials: "include",
      cache: "no-store",
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
  } catch {
    throw new ApiError(FRIENDLY_SERVER_MESSAGE, 0);
  }

  const data = await response.json().catch(() => null);

  if (!response.ok) {
    const rawMessage =
      data && typeof data.message === "string" ? data.message : "";
    throw new ApiError(
      response.status >= 500 || /internal server error/i.test(rawMessage)
        ? FRIENDLY_SERVER_MESSAGE
        : rawMessage || "Something went wrong. Please try again.",
      response.status
    );
  }

  return data as T;
}

// ─── Tolerant response normalisation ─────────────────────────────────────────
// Accepts the contract envelope ({ announcements } / { announcement } /
// { events }) and harmless variants ({ items }, snake_case fields) so the
// pages never crash on a slightly different envelope.

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === "object" ? (value as Raw) : {};
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function nullableStr(value: unknown): string | null {
  return typeof value === "string" && value ? value : null;
}

function normalizeAnnouncement(raw: unknown): Announcement {
  const a = asRecord(raw);
  const subject = asRecord(a.subject);
  return {
    id: str(a.id),
    subjectId: str(a.subjectId ?? a.subject_id ?? subject.id),
    subjectCode: str(
      a.subjectCode ?? a.subject_code ?? subject.subject_code ?? subject.code
    ),
    subjectName: str(
      a.subjectName ?? a.subject_name ?? subject.subject_name ?? subject.name
    ),
    staffId: str(a.staffId ?? a.staff_id),
    staffName: str(a.staffName ?? a.staff_name ?? a.authorName, "Faculty"),
    title: str(a.title, "Announcement"),
    message: str(a.message ?? a.body),
    isPinned: Boolean(a.isPinned ?? a.is_pinned ?? a.pinned),
    status: str(a.status, "published") === "draft" ? "draft" : "published",
    publishedAt: nullableStr(a.publishedAt ?? a.published_at),
    createdAt: str(a.createdAt ?? a.created_at),
    updatedAt: str(a.updatedAt ?? a.updated_at),
    isRead: Boolean(a.isRead ?? a.is_read ?? a.read),
  };
}

function normalizeAnnouncementList(data: unknown): Announcement[] {
  const d = asRecord(data);
  const list = (d.announcements ?? d.items ?? d.data ?? []) as unknown;
  return Array.isArray(list) ? list.map(normalizeAnnouncement) : [];
}

/**
 * Display order for announcements: pinned first, then newest first
 * (publishedAt, falling back to createdAt). Returns a new array.
 */
export function sortAnnouncements(
  announcements: Announcement[]
): Announcement[] {
  const time = (a: Announcement): number => {
    const parsed = new Date(a.publishedAt ?? a.createdAt).getTime();
    return Number.isNaN(parsed) ? 0 : parsed;
  };
  return [...announcements].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return time(b) - time(a);
  });
}

function normalizeEventType(value: unknown): CalendarEventType {
  const raw = str(value).toLowerCase().replace(/[\s-]+/g, "_");
  if (raw === "online_class" || raw === "class" || raw === "live_class")
    return "online_class";
  if (raw === "quiz") return "quiz";
  return "assignment";
}

function normalizeCalendarEvent(raw: unknown): CalendarEvent {
  const e = asRecord(raw);
  const subject = asRecord(e.subject);
  return {
    id: str(e.id),
    type: normalizeEventType(e.type ?? e.kind),
    title: str(e.title, "Untitled event"),
    subjectCode: str(
      e.subjectCode ?? e.subject_code ?? subject.subject_code ?? subject.code
    ),
    subjectName: str(
      e.subjectName ?? e.subject_name ?? subject.subject_name ?? subject.name
    ),
    startAt: str(
      e.startAt ?? e.start_at ?? e.startsAt ?? e.deadline ?? e.dueAt ?? e.date
    ),
    endAt: nullableStr(e.endAt ?? e.end_at ?? e.endsAt),
    href: str(e.href ?? e.url ?? e.link),
    status: str(e.status),
  };
}

function normalizeEventList(data: unknown): CalendarEvent[] {
  const d = asRecord(data);
  const list = (d.events ?? d.items ?? d.data ?? []) as unknown;
  return Array.isArray(list) ? list.map(normalizeCalendarEvent) : [];
}

// ─── Staff announcements ──────────────────────────────────────────────────────

export async function listStaffAnnouncements(): Promise<{
  success: boolean;
  announcements: Announcement[];
}> {
  const data = await req<Raw>("/staff/announcements");
  return {
    success: true,
    announcements: sortAnnouncements(normalizeAnnouncementList(data)),
  };
}

export async function createStaffAnnouncement(
  input: CreateAnnouncementInput
): Promise<{ success: boolean; announcement: Announcement }> {
  const data = await req<Raw>("/staff/announcements", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return {
    success: true,
    announcement: normalizeAnnouncement(asRecord(data).announcement ?? data),
  };
}

export async function updateStaffAnnouncement(
  id: string,
  patch: UpdateAnnouncementInput
): Promise<{ success: boolean; announcement: Announcement }> {
  const data = await req<Raw>(
    `/staff/announcements/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(patch) }
  );
  return {
    success: true,
    announcement: normalizeAnnouncement(asRecord(data).announcement ?? data),
  };
}

export async function deleteStaffAnnouncement(
  id: string
): Promise<{ success: boolean; message?: string }> {
  return req(`/staff/announcements/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

// ─── Student announcements ────────────────────────────────────────────────────

export async function listStudentAnnouncements(): Promise<{
  success: boolean;
  announcements: Announcement[];
}> {
  const data = await req<Raw>("/student/announcements");
  return {
    success: true,
    announcements: sortAnnouncements(normalizeAnnouncementList(data)),
  };
}

export async function markAnnouncementRead(
  id: string
): Promise<{ success: boolean }> {
  return req(`/student/announcements/${encodeURIComponent(id)}/read`, {
    method: "POST",
  });
}

// ─── Calendar ─────────────────────────────────────────────────────────────────

export async function getStudentCalendar(): Promise<{
  success: boolean;
  events: CalendarEvent[];
}> {
  const data = await req<Raw>("/student/calendar");
  return { success: true, events: normalizeEventList(data) };
}

export async function getStaffCalendar(): Promise<{
  success: boolean;
  events: CalendarEvent[];
}> {
  const data = await req<Raw>("/staff/calendar");
  return { success: true, events: normalizeEventList(data) };
}
