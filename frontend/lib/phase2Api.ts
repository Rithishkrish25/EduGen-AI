import { API_BASE_URL, ApiError, downloadFile } from "./api";
import { FRIENDLY_SERVER_MESSAGE, demoResponse, getDemoUser } from "./demo";

/**
 * Phase-2 LMS API client: Attendance, Gradebook / Grades, Resources and
 * Discussions.
 *
 * Routes (backend + demo mock implement these exact paths):
 *   GET    /staff/attendance?subjectId&date
 *   POST   /staff/attendance { subjectId, date, records }
 *   GET    /student/attendance
 *   GET    /staff/gradebook?subjectId
 *   GET    /student/grades
 *   POST   /staff/resources            (multipart file OR JSON link)
 *   GET    /staff/resources?subjectId
 *   DELETE /staff/resources/:id
 *   GET    /staff/resources/:id/download
 *   GET    /student/resources?subjectId
 *   GET    /student/resources/:id/download
 *   GET    /{staff|student}/discussions?subjectId
 *   POST   /{staff|student}/discussions
 *   GET    /{staff|student}/discussions/:id        -> { thread, replies }
 *   POST   /{staff|student}/discussions/:id/replies
 *   PATCH  /staff/discussions/:id { isPinned, isLocked }
 *   DELETE /{staff|student}/discussions/:id
 *   DELETE /{staff|student}/discussions/:id/replies/:replyId
 *
 * Demo Mode: when a demo session is active every call is routed through
 * demoResponse() (same interception pattern as lib/classAssignmentApi.ts),
 * so the demo mock in lib/demo.ts serves these pages without a server.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type AttendanceStatus = "present" | "absent" | "late";

export interface SubjectRef {
  id: string;
  code: string;
  name: string;
}

export interface AttendanceRosterEntry {
  studentId: string;
  studentName: string;
  registerNumber: string | null;
  status: AttendanceStatus | null;
}

export interface AttendanceSummary {
  present: number;
  absent: number;
  late: number;
  total: number;
  unmarked: number;
}

export interface StaffAttendance {
  subject: SubjectRef;
  date: string;
  roster: AttendanceRosterEntry[];
  summary: AttendanceSummary;
}

export interface StudentAttendanceSubject {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  present: number;
  absent: number;
  late: number;
  total: number;
  percentage: number;
}

export interface StudentAttendanceHistoryEntry {
  date: string;
  subjectCode: string;
  subjectName: string;
  status: AttendanceStatus;
}

export interface StudentAttendance {
  subjects: StudentAttendanceSubject[];
  history: StudentAttendanceHistoryEntry[];
  overall: {
    present: number;
    absent: number;
    late: number;
    total: number;
    percentage: number;
  };
}

export interface GradebookColumn {
  id: string;
  type: string;
  title: string;
  maxMarks: number;
}

export interface GradebookRow {
  studentId: string;
  studentName: string;
  registerNumber: string | null;
  /** Column id -> marks, or null when not graded yet. */
  scores: Record<string, number | null>;
  total: number;
  maxTotal: number;
  percentage: number | null;
}

export interface StaffGradebook {
  subject: SubjectRef;
  columns: GradebookColumn[];
  rows: GradebookRow[];
  classAverage: number | null;
}

export interface StudentGradeItem {
  id: string;
  type: string;
  title: string;
  marks: number | null;
  maxMarks: number;
  gradedAt: string | null;
}

export interface StudentGradeSubject {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  items: StudentGradeItem[];
  total: number;
  maxTotal: number;
  percentage: number | null;
}

export interface StudentGrades {
  subjects: StudentGradeSubject[];
  overall: { percentage: number | null; gpa: number | null };
}

export type ResourceType = "pdf" | "ppt" | "image" | "link";

export interface ResourceItem {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  staffName: string;
  title: string;
  description: string;
  resourceType: ResourceType;
  url: string | null;
  fileName: string | null;
  fileSize: number | null;
  createdAt: string;
}

export interface CreateResourceInput {
  subjectId: string;
  title: string;
  description: string;
  /** Provide exactly one of file / url. */
  file?: File | null;
  url?: string;
}

export interface DiscussionThread {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  authorId: string;
  authorName: string;
  authorRole: "staff" | "student";
  title: string;
  body: string;
  isPinned: boolean;
  isLocked: boolean;
  replyCount: number;
  createdAt: string;
}

export interface DiscussionReply {
  id: string;
  threadId: string;
  authorId: string;
  authorName: string;
  authorRole: "staff" | "student";
  body: string;
  createdAt: string;
}

export type DiscussionRole = "staff" | "student";

// ─── Internal fetch helper (mirrors lib/classAssignmentApi.ts) ───────────────

async function req<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (getDemoUser()) {
    return demoResponse(path, options) as T;
  }

  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      credentials: "include",
      cache: "no-store",
      ...options,
      headers: isFormData
        ? { ...options.headers }
        : { "Content-Type": "application/json", ...options.headers },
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
// Accepts the contract envelopes plus harmless variants (snake_case fields,
// { items } lists, scores as map / aligned array / [{columnId, marks}]) so
// the pages never crash on a slightly different envelope.

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Raw)
    : {};
}

function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function num(value: unknown, fallback = 0): number {
  const n = typeof value === "string" ? Number(value) : (value as number);
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

function nullableNum(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = typeof value === "string" ? Number(value) : (value as number);
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string"
    ? value
    : typeof value === "number"
      ? String(value)
      : fallback;
}

function nullableStr(value: unknown): string | null {
  const text = str(value);
  return text ? text : null;
}

function normalizeSubjectRef(raw: unknown, fallbackId = ""): SubjectRef {
  const s = asRecord(raw);
  return {
    id: str(s.id ?? s.subjectId ?? s.subject_id, fallbackId),
    code: str(s.code ?? s.subjectCode ?? s.subject_code),
    name: str(s.name ?? s.subjectName ?? s.subject_name),
  };
}

function normalizeAttendanceStatus(value: unknown): AttendanceStatus | null {
  const raw = str(value).toLowerCase();
  if (raw === "present" || raw === "p") return "present";
  if (raw === "absent" || raw === "a") return "absent";
  if (raw === "late" || raw === "l") return "late";
  return null;
}

function attendancePercentage(
  present: number,
  late: number,
  total: number
): number {
  if (total <= 0) return 0;
  return Math.round(((present + late) / total) * 1000) / 10;
}

// ─── Attendance ───────────────────────────────────────────────────────────────

function normalizeRosterEntry(raw: unknown): AttendanceRosterEntry {
  const r = asRecord(raw);
  const student = asRecord(r.student);
  return {
    studentId: str(r.studentId ?? r.student_id ?? student.id ?? r.id),
    studentName: str(
      r.studentName ?? r.fullName ?? r.name ?? student.fullName ?? student.name,
      "Student"
    ),
    registerNumber: nullableStr(
      r.registerNumber ?? r.register_number ?? student.registerNumber
    ),
    status: normalizeAttendanceStatus(r.status),
  };
}

function summarizeRoster(roster: AttendanceRosterEntry[]): AttendanceSummary {
  return {
    present: roster.filter((r) => r.status === "present").length,
    absent: roster.filter((r) => r.status === "absent").length,
    late: roster.filter((r) => r.status === "late").length,
    total: roster.length,
    unmarked: roster.filter((r) => r.status === null).length,
  };
}

function normalizeStaffAttendance(
  data: unknown,
  subjectId: string,
  date: string
): StaffAttendance {
  const d = asRecord(data);
  const roster = asArray(d.roster ?? d.students ?? d.records).map(
    normalizeRosterEntry
  );
  const derived = summarizeRoster(roster);
  const s = asRecord(d.summary);
  return {
    subject: normalizeSubjectRef(d.subject, subjectId),
    date: str(d.date, date),
    roster,
    summary: {
      present: num(s.present, derived.present),
      absent: num(s.absent, derived.absent),
      late: num(s.late, derived.late),
      total: num(s.total, derived.total),
      unmarked: num(s.unmarked, derived.unmarked),
    },
  };
}

export async function getStaffAttendance(
  subjectId: string,
  date: string
): Promise<StaffAttendance> {
  const query = new URLSearchParams({ subjectId, date }).toString();
  const data = await req<Raw>(`/staff/attendance?${query}`);
  return normalizeStaffAttendance(data, subjectId, date);
}

export async function saveStaffAttendance(input: {
  subjectId: string;
  date: string;
  records: Array<{ studentId: string; status: AttendanceStatus }>;
}): Promise<StaffAttendance> {
  const data = await req<Raw>("/staff/attendance", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const normalized = normalizeStaffAttendance(data, input.subjectId, input.date);
  // Some backends reply with only a success message; keep the local truth.
  if (normalized.roster.length === 0) {
    const roster = input.records.map((record) => ({
      studentId: record.studentId,
      studentName: "",
      registerNumber: null,
      status: record.status,
    }));
    return {
      subject: normalized.subject,
      date: input.date,
      roster,
      summary: summarizeRoster(roster),
    };
  }
  return normalized;
}

export async function getStudentAttendance(): Promise<StudentAttendance> {
  const data = asRecord(await req<Raw>("/student/attendance"));
  const subjects: StudentAttendanceSubject[] = asArray(
    data.subjects ?? data.items
  ).map((raw) => {
    const s = asRecord(raw);
    const present = num(s.present);
    const absent = num(s.absent);
    const late = num(s.late);
    const total = num(s.total, present + absent + late);
    return {
      subjectId: str(s.subjectId ?? s.subject_id ?? s.id),
      subjectCode: str(s.subjectCode ?? s.subject_code ?? s.code),
      subjectName: str(s.subjectName ?? s.subject_name ?? s.name),
      present,
      absent,
      late,
      total,
      percentage:
        nullableNum(s.percentage) ??
        attendancePercentage(present, late, total),
    };
  });

  const history: StudentAttendanceHistoryEntry[] = asArray(data.history)
    .map((raw) => {
      const h = asRecord(raw);
      const status = normalizeAttendanceStatus(h.status);
      return status
        ? {
            date: str(h.date ?? h.createdAt ?? h.created_at),
            subjectCode: str(h.subjectCode ?? h.subject_code ?? h.code),
            subjectName: str(h.subjectName ?? h.subject_name ?? h.name),
            status,
          }
        : null;
    })
    .filter((entry): entry is StudentAttendanceHistoryEntry => entry !== null)
    .sort((a, b) => b.date.localeCompare(a.date));

  // Overall is always derived from the subject rows shown on the page,
  // so the headline can never disagree with the per-subject cards
  // (a server/demo overall that counts sessions the rows don't would
  // otherwise surface as e.g. "50 of 61" over cards summing to 49/60).
  const totals = subjects.reduce(
    (acc, s) => ({
      present: acc.present + s.present,
      absent: acc.absent + s.absent,
      late: acc.late + s.late,
      total: acc.total + s.total,
    }),
    { present: 0, absent: 0, late: 0, total: 0 }
  );
  const overall = {
    ...totals,
    percentage: attendancePercentage(totals.present, totals.late, totals.total),
  };

  return { subjects, history, overall };
}

// ─── Gradebook / Grades ───────────────────────────────────────────────────────

function normalizeScores(
  raw: unknown,
  columns: GradebookColumn[]
): Record<string, number | null> {
  const scores: Record<string, number | null> = {};
  for (const column of columns) scores[column.id] = null;

  if (Array.isArray(raw)) {
    raw.forEach((entry, index) => {
      if (entry && typeof entry === "object") {
        const e = asRecord(entry);
        const columnId = str(e.columnId ?? e.column_id ?? e.id);
        const marks = nullableNum(e.marks ?? e.score ?? e.value);
        if (columnId && columnId in scores) scores[columnId] = marks;
        else if (columns[index]) scores[columns[index].id] = marks;
      } else if (columns[index]) {
        scores[columns[index].id] = nullableNum(entry);
      }
    });
    return scores;
  }

  const map = asRecord(raw);
  for (const column of columns) {
    if (column.id in map) scores[column.id] = nullableNum(map[column.id]);
  }
  return scores;
}

export async function getStaffGradebook(
  subjectId: string
): Promise<StaffGradebook> {
  const query = new URLSearchParams({ subjectId }).toString();
  const data = asRecord(await req<Raw>(`/staff/gradebook?${query}`));

  const columns: GradebookColumn[] = asArray(data.columns).map((raw, index) => {
    const c = asRecord(raw);
    return {
      id: str(c.id, `column-${index}`),
      type: str(c.type, "assignment"),
      title: str(c.title ?? c.name, "Assessment"),
      maxMarks: num(c.maxMarks ?? c.max_marks),
    };
  });
  const maxTotal = columns.reduce((sum, c) => sum + c.maxMarks, 0);

  const rows: GradebookRow[] = asArray(data.rows ?? data.students).map(
    (raw) => {
      const r = asRecord(raw);
      const student = asRecord(r.student);
      const scores = normalizeScores(r.scores, columns);
      const graded = Object.values(scores).filter(
        (value): value is number => value !== null
      );
      const total = num(
        r.total,
        graded.reduce((sum, value) => sum + value, 0)
      );
      const rowMax = num(r.maxTotal ?? r.max_total, maxTotal);
      return {
        studentId: str(r.studentId ?? r.student_id ?? student.id ?? r.id),
        studentName: str(
          r.studentName ?? r.fullName ?? r.name ?? student.fullName ?? student.name,
          "Student"
        ),
        registerNumber: nullableStr(
          r.registerNumber ?? r.register_number ?? student.registerNumber
        ),
        scores,
        total,
        maxTotal: rowMax,
        percentage:
          nullableNum(r.percentage) ??
          (rowMax > 0 && graded.length > 0
            ? Math.round((total / rowMax) * 1000) / 10
            : null),
      };
    }
  );

  const percentages = rows
    .map((row) => row.percentage)
    .filter((value): value is number => value !== null);

  return {
    subject: normalizeSubjectRef(data.subject, subjectId),
    columns,
    rows,
    classAverage:
      nullableNum(data.classAverage ?? data.class_average) ??
      (percentages.length
        ? Math.round(
            (percentages.reduce((sum, value) => sum + value, 0) /
              percentages.length) *
              10
          ) / 10
        : null),
  };
}

export async function getStudentGrades(): Promise<StudentGrades> {
  const data = asRecord(await req<Raw>("/student/grades"));

  const subjects: StudentGradeSubject[] = asArray(
    data.subjects ?? data.items
  ).map((raw) => {
    const s = asRecord(raw);
    const items: StudentGradeItem[] = asArray(s.items ?? s.grades).map(
      (itemRaw, index) => {
        const item = asRecord(itemRaw);
        return {
          id: str(item.id, `item-${index}`),
          type: str(item.type, "assignment"),
          title: str(item.title ?? item.name, "Assessment"),
          marks: nullableNum(item.marks ?? item.score),
          maxMarks: num(item.maxMarks ?? item.max_marks),
          gradedAt: nullableStr(item.gradedAt ?? item.graded_at),
        };
      }
    );
    const gradedItems = items.filter((item) => item.marks !== null);
    const total = num(
      s.total,
      gradedItems.reduce((sum, item) => sum + (item.marks ?? 0), 0)
    );
    const maxTotal = num(
      s.maxTotal ?? s.max_total,
      items.reduce((sum, item) => sum + item.maxMarks, 0)
    );
    return {
      subjectId: str(s.subjectId ?? s.subject_id ?? s.id),
      subjectCode: str(s.subjectCode ?? s.subject_code ?? s.code),
      subjectName: str(s.subjectName ?? s.subject_name ?? s.name),
      items,
      total,
      maxTotal,
      percentage:
        nullableNum(s.percentage) ??
        (maxTotal > 0 && gradedItems.length > 0
          ? Math.round((total / maxTotal) * 1000) / 10
          : null),
    };
  });

  const o = asRecord(data.overall);
  const subjectPercentages = subjects
    .map((s) => s.percentage)
    .filter((value): value is number => value !== null);
  const overallPercentage =
    nullableNum(
      typeof data.overall === "number" ? data.overall : o.percentage
    ) ??
    (subjectPercentages.length
      ? Math.round(
          (subjectPercentages.reduce((sum, value) => sum + value, 0) /
            subjectPercentages.length) *
            10
        ) / 10
      : null);

  return {
    subjects,
    overall: {
      percentage: overallPercentage,
      gpa:
        nullableNum(o.gpa ?? o.GPA) ??
        (overallPercentage !== null
          ? Math.round((overallPercentage / 10) * 100) / 100
          : null),
    },
  };
}

// ─── Resources ────────────────────────────────────────────────────────────────

function normalizeResourceType(value: unknown, url: string | null): ResourceType {
  const raw = str(value).toLowerCase();
  if (raw === "pdf" || raw === "ppt" || raw === "image" || raw === "link")
    return raw;
  if (raw.includes("powerpoint") || raw.includes("presentation")) return "ppt";
  if (raw.startsWith("image")) return "image";
  if (url) return "link";
  return "pdf";
}

function normalizeResource(raw: unknown): ResourceItem {
  const r = asRecord(raw);
  const subject = asRecord(r.subject);
  const url = nullableStr(r.url ?? r.link);
  return {
    id: str(r.id),
    subjectId: str(r.subjectId ?? r.subject_id ?? subject.id),
    subjectCode: str(
      r.subjectCode ?? r.subject_code ?? subject.subject_code ?? subject.code
    ),
    subjectName: str(
      r.subjectName ?? r.subject_name ?? subject.subject_name ?? subject.name
    ),
    staffName: str(r.staffName ?? r.staff_name ?? r.authorName, "Faculty"),
    title: str(r.title, "Resource"),
    description: str(r.description),
    resourceType: normalizeResourceType(
      r.resourceType ?? r.resource_type ?? r.type,
      url
    ),
    url,
    fileName: nullableStr(r.fileName ?? r.file_name),
    fileSize: nullableNum(r.fileSize ?? r.file_size),
    createdAt: str(r.createdAt ?? r.created_at),
  };
}

function normalizeResourceList(data: unknown): ResourceItem[] {
  const d = asRecord(data);
  return asArray(d.resources ?? d.items ?? d.data)
    .map(normalizeResource)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

function resourceQuery(subjectId?: string): string {
  return subjectId
    ? `?${new URLSearchParams({ subjectId }).toString()}`
    : "";
}

export async function listStaffResources(
  subjectId?: string
): Promise<ResourceItem[]> {
  return normalizeResourceList(
    await req<Raw>(`/staff/resources${resourceQuery(subjectId)}`)
  );
}

export async function listStudentResources(
  subjectId?: string
): Promise<ResourceItem[]> {
  return normalizeResourceList(
    await req<Raw>(`/student/resources${resourceQuery(subjectId)}`)
  );
}

export async function createStaffResource(
  input: CreateResourceInput
): Promise<ResourceItem> {
  let data: Raw;
  if (input.file) {
    const formData = new FormData();
    formData.append("subjectId", input.subjectId);
    formData.append("title", input.title);
    formData.append("description", input.description);
    formData.append("file", input.file);
    data = await req<Raw>("/staff/resources", {
      method: "POST",
      body: formData,
    });
  } else {
    data = await req<Raw>("/staff/resources", {
      method: "POST",
      body: JSON.stringify({
        subjectId: input.subjectId,
        title: input.title,
        description: input.description,
        url: input.url ?? "",
        resourceType: "link",
      }),
    });
  }
  return normalizeResource(asRecord(data).resource ?? data);
}

export async function deleteStaffResource(id: string): Promise<void> {
  await req(`/staff/resources/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

/**
 * Open a link resource in a new tab, or download a file resource through
 * the role's download route (demo mode yields a labelled sample file via
 * lib/api.ts downloadFile).
 */
export async function openResource(
  role: DiscussionRole,
  resource: ResourceItem
): Promise<void> {
  if (resource.resourceType === "link" && resource.url) {
    window.open(resource.url, "_blank", "noopener,noreferrer");
    return;
  }
  const fileName =
    resource.fileName ??
    `${resource.title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "resource"}.${
      resource.resourceType === "ppt"
        ? "pptx"
        : resource.resourceType === "image"
          ? "png"
          : "pdf"
    }`;
  await downloadFile(
    `/${role}/resources/${encodeURIComponent(resource.id)}/download`,
    fileName
  );
}

// ─── Discussions ──────────────────────────────────────────────────────────────

function normalizeAuthorRole(value: unknown): "staff" | "student" {
  return str(value).toLowerCase() === "staff" ? "staff" : "student";
}

function normalizeThread(raw: unknown): DiscussionThread {
  const t = asRecord(raw);
  const subject = asRecord(t.subject);
  const author = asRecord(t.author);
  return {
    id: str(t.id),
    subjectId: str(t.subjectId ?? t.subject_id ?? subject.id),
    subjectCode: str(
      t.subjectCode ?? t.subject_code ?? subject.subject_code ?? subject.code
    ),
    subjectName: str(
      t.subjectName ?? t.subject_name ?? subject.subject_name ?? subject.name
    ),
    authorId: str(t.authorId ?? t.author_id ?? author.id),
    authorName: str(
      t.authorName ?? t.author_name ?? author.fullName ?? author.name,
      "Unknown"
    ),
    authorRole: normalizeAuthorRole(
      t.authorRole ?? t.author_role ?? author.role
    ),
    title: str(t.title, "Discussion"),
    body: str(t.body ?? t.message),
    isPinned: Boolean(t.isPinned ?? t.is_pinned ?? t.pinned),
    isLocked: Boolean(t.isLocked ?? t.is_locked ?? t.locked),
    replyCount: num(t.replyCount ?? t.reply_count ?? t.repliesCount),
    createdAt: str(t.createdAt ?? t.created_at),
  };
}

function normalizeReply(raw: unknown, threadId: string): DiscussionReply {
  const r = asRecord(raw);
  const author = asRecord(r.author);
  return {
    id: str(r.id),
    threadId: str(r.threadId ?? r.thread_id ?? r.discussionId, threadId),
    authorId: str(r.authorId ?? r.author_id ?? author.id),
    authorName: str(
      r.authorName ?? r.author_name ?? author.fullName ?? author.name,
      "Unknown"
    ),
    authorRole: normalizeAuthorRole(
      r.authorRole ?? r.author_role ?? author.role
    ),
    body: str(r.body ?? r.message ?? r.text),
    createdAt: str(r.createdAt ?? r.created_at),
  };
}

/** Pinned threads first, then newest first. Returns a new array. */
export function sortThreads(threads: DiscussionThread[]): DiscussionThread[] {
  return [...threads].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    return b.createdAt.localeCompare(a.createdAt);
  });
}

export async function listDiscussions(
  role: DiscussionRole,
  subjectId?: string
): Promise<DiscussionThread[]> {
  const data = asRecord(
    await req<Raw>(`/${role}/discussions${resourceQuery(subjectId)}`)
  );
  return sortThreads(
    asArray(data.threads ?? data.discussions ?? data.items ?? data.data).map(
      normalizeThread
    )
  );
}

export async function createDiscussion(
  role: DiscussionRole,
  input: { subjectId: string; title: string; body: string }
): Promise<DiscussionThread> {
  const data = await req<Raw>(`/${role}/discussions`, {
    method: "POST",
    body: JSON.stringify(input),
  });
  return normalizeThread(asRecord(data).thread ?? asRecord(data).discussion ?? data);
}

export async function getDiscussion(
  role: DiscussionRole,
  id: string
): Promise<{ thread: DiscussionThread; replies: DiscussionReply[] }> {
  const data = asRecord(
    await req<Raw>(`/${role}/discussions/${encodeURIComponent(id)}`)
  );
  const thread = normalizeThread(data.thread ?? data.discussion ?? data);
  const replies = asArray(data.replies ?? data.items)
    .map((raw) => normalizeReply(raw, id))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return { thread, replies };
}

export async function replyToDiscussion(
  role: DiscussionRole,
  id: string,
  body: string
): Promise<DiscussionReply | null> {
  const data = asRecord(
    await req<Raw>(`/${role}/discussions/${encodeURIComponent(id)}/replies`, {
      method: "POST",
      body: JSON.stringify({ body }),
    })
  );
  const reply = data.reply ?? data;
  return reply && typeof reply === "object" && asRecord(reply).id
    ? normalizeReply(reply, id)
    : null;
}

export async function updateStaffDiscussion(
  id: string,
  patch: { isPinned?: boolean; isLocked?: boolean }
): Promise<DiscussionThread> {
  const data = await req<Raw>(`/staff/discussions/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
  return normalizeThread(asRecord(data).thread ?? asRecord(data).discussion ?? data);
}

export async function deleteDiscussion(
  role: DiscussionRole,
  id: string
): Promise<void> {
  await req(`/${role}/discussions/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function deleteDiscussionReply(
  role: DiscussionRole,
  threadId: string,
  replyId: string
): Promise<void> {
  await req(
    `/${role}/discussions/${encodeURIComponent(threadId)}/replies/${encodeURIComponent(replyId)}`,
    { method: "DELETE" }
  );
}

// ─── Shared presentation helpers ──────────────────────────────────────────────

export const RESOURCE_TYPE_LABELS: Record<ResourceType, string> = {
  pdf: "PDF",
  ppt: "Presentation",
  image: "Image",
  link: "Link",
};

export const MAX_RESOURCE_BYTES = 20 * 1024 * 1024;

/** Classify a picked resource file; null when it is not PDF / PPT / image. */
export function classifyResourceFile(file: File): ResourceType | null {
  const name = file.name.toLowerCase();
  const type = file.type.toLowerCase();
  if (type === "application/pdf" || name.endsWith(".pdf")) return "pdf";
  if (
    type.includes("powerpoint") ||
    type.includes("presentationml") ||
    name.endsWith(".ppt") ||
    name.endsWith(".pptx")
  )
    return "ppt";
  if (
    type === "image/jpeg" ||
    type === "image/png" ||
    type === "image/webp" ||
    /\.(jpe?g|png|webp)$/.test(name)
  )
    return "image";
  return null;
}
