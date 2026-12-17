import { API_BASE_URL, ApiError, downloadFile } from "./api";
import { FRIENDLY_SERVER_MESSAGE, demoResponse, getDemoUser } from "./demo";

/**
 * Canvas-style Class Assignments API client.
 *
 * Routes (backend + demo mock implement these exact paths):
 *   GET    /staff/class-assignments
 *   POST   /staff/class-assignments
 *   GET    /staff/class-assignments/:id            -> { assignment, roster, summary }
 *   PATCH  /staff/class-assignments/:id
 *   DELETE /staff/class-assignments/:id
 *   PATCH  /staff/class-assignments/:id/submissions/:submissionId/grade
 *   GET    /staff/class-assignments/:id/submissions/:submissionId/download
 *   GET    /student/class-assignments
 *   GET    /student/class-assignments/:id          -> { assignment } (assignment.mySubmission)
 *   POST   /student/class-assignments/:id/submit   (multipart, field "file")
 *   GET    /student/class-assignments/:id/download
 *   GET    /student/class-assignments/:id/comments
 *   POST   /student/class-assignments/:id/comments
 *   GET    /staff/class-assignments/:id/students/:studentId/comments
 *   POST   /staff/class-assignments/:id/students/:studentId/comments
 *   GET    /staff/class-assignments/:id/submissions/download-all  (zip)
 *
 * Roster entries also carry commentCount and possibleDuplicate;
 * mySubmission may carry possibleDuplicate.
 *
 * Demo Mode: when a demo session is active every call is routed through
 * demoResponse() (same interception pattern as lib/api.ts / lib/assignmentApi.ts),
 * so the demo mock in lib/demo.ts serves these pages without a server.
 */

// ─── Types ────────────────────────────────────────────────────────────────────

export type AllowedFileType = "pdf" | "ppt" | "image";
export type ClassAssignmentStatus = "draft" | "published" | "closed";
export type SubmissionStatus = "submitted" | "graded" | "returned";

/** One grading-rubric criterion; points across the rubric sum to maxMarks. */
export interface RubricCriterion {
  criterion: string;
  points: number;
}

/** Marks awarded for one rubric criterion when grading a submission. */
export interface RubricScore {
  criterion: string;
  score: number;
  /** Maximum points for the criterion, when the API echoes it back. */
  points?: number;
}

export function sumRubricPoints(rubric: RubricCriterion[] | null | undefined): number {
  return (rubric ?? []).reduce((sum, entry) => sum + (entry.points || 0), 0);
}

export interface ClassAssignmentSubmission {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  submittedAt: string;
  isLate: boolean;
  status: SubmissionStatus;
  marks: number | null;
  feedback: string | null;
  /** True when this file looks identical to another student's submission. */
  possibleDuplicate?: boolean;
  /** Per-criterion marks, when the assignment has a rubric and is graded. */
  rubricScores?: RubricScore[] | null;
}

export interface AssignmentComment {
  id: string;
  assignmentId: string;
  studentId: string;
  authorId: string;
  authorRole: "staff" | "student";
  authorName: string;
  body: string;
  createdAt: string;
}

export interface ClassAssignment {
  id: string;
  staffId: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  title: string;
  instructions: string;
  deadline: string;
  maxMarks: number;
  allowedTypes: AllowedFileType[];
  allowLate: boolean;
  status: ClassAssignmentStatus;
  createdAt: string;
  updatedAt: string;
  submittedCount?: number;
  totalStudents?: number;
  /** Optional grading rubric; criterion points sum to maxMarks. */
  rubric?: RubricCriterion[] | null;
  mySubmission?: ClassAssignmentSubmission | null;
  derivedStatus?: string;
}

export interface ClassAssignmentRosterEntry {
  studentId: string;
  studentName: string;
  registerNumber: string | null;
  submission: ClassAssignmentSubmission | null;
  /** Number of comments in this student's thread for the assignment. */
  commentCount: number;
  /** True when this student's file looks identical to another submission. */
  possibleDuplicate: boolean;
}

export interface ClassAssignmentSummary {
  totalStudents: number;
  submittedCount: number;
  notSubmittedCount: number;
  gradedCount: number;
  lateCount: number;
  averageMarks: number | null;
}

export interface CreateClassAssignmentInput {
  subjectId: string;
  title: string;
  instructions: string;
  deadline: string;
  maxMarks: number;
  allowedTypes: AllowedFileType[];
  allowLate: boolean;
  status: "draft" | "published";
  /** Optional grading rubric; criterion points must sum to maxMarks. */
  rubric?: RubricCriterion[];
}

export type UpdateClassAssignmentInput = Partial<
  Omit<CreateClassAssignmentInput, "subjectId" | "status"> & {
    status: ClassAssignmentStatus;
  }
>;

// ─── Internal fetch helper (mirrors lib/api.ts request pattern) ──────────────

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
// Accepts the contract envelope ({ assignments } / { assignment, roster,
// summary }) and harmless variants ({ items }, top-level submission) so the
// pages never crash on a slightly different envelope.

type Raw = Record<string, unknown>;

function asRecord(value: unknown): Raw {
  return value && typeof value === "object" ? (value as Raw) : {};
}

function num(value: unknown, fallback = 0): number {
  const n = typeof value === "string" ? Number(value) : (value as number);
  return typeof n === "number" && Number.isFinite(n) ? n : fallback;
}

function str(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function normalizeRubric(raw: unknown): RubricCriterion[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const rubric = raw
    .map((entry) => {
      const e = asRecord(entry);
      return {
        criterion: str(e.criterion ?? e.title ?? e.name),
        points: num(e.points ?? e.maxPoints ?? e.max_points ?? e.marks),
      };
    })
    .filter((entry) => entry.criterion);
  return rubric.length ? rubric : null;
}

function normalizeRubricScores(raw: unknown): RubricScore[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const scores = raw
    .map((entry) => {
      const e = asRecord(entry);
      const awarded = e.score ?? e.marks ?? e.awarded ?? e.points;
      return {
        criterion: str(e.criterion ?? e.title ?? e.name),
        score: num(awarded),
        points:
          e.score !== undefined || e.marks !== undefined
            ? num(e.points ?? e.maxPoints ?? e.max_points) || undefined
            : undefined,
      };
    })
    .filter((entry) => entry.criterion);
  return scores.length ? scores : null;
}

function normalizeSubmission(raw: unknown): ClassAssignmentSubmission | null {
  if (!raw || typeof raw !== "object") return null;
  const s = asRecord(raw);
  if (!s.id && !s.fileName && !s.file_name) return null;
  return {
    id: str(s.id),
    fileName: str(s.fileName ?? s.file_name, "submission"),
    mimeType: str(s.mimeType ?? s.mime_type),
    fileSize: num(s.fileSize ?? s.file_size),
    submittedAt: str(s.submittedAt ?? s.submitted_at),
    isLate: Boolean(s.isLate ?? s.is_late),
    status: (str(s.status, "submitted") as SubmissionStatus) || "submitted",
    marks:
      s.marks === null || s.marks === undefined ? null : num(s.marks),
    feedback:
      typeof s.feedback === "string" && s.feedback ? s.feedback : null,
    possibleDuplicate: Boolean(
      s.possibleDuplicate ?? s.possible_duplicate ?? s.isPossibleDuplicate
    ),
    rubricScores: normalizeRubricScores(s.rubricScores ?? s.rubric_scores),
  };
}

function normalizeComment(raw: unknown): AssignmentComment {
  const c = asRecord(raw);
  const author = asRecord(c.author);
  return {
    id: str(c.id),
    assignmentId: str(c.assignmentId ?? c.assignment_id),
    studentId: str(c.studentId ?? c.student_id),
    authorId: str(c.authorId ?? c.author_id ?? author.id),
    authorRole:
      str(c.authorRole ?? c.author_role ?? author.role) === "staff"
        ? "staff"
        : "student",
    authorName: str(
      c.authorName ?? c.author_name ?? author.fullName ?? author.name,
      "Unknown"
    ),
    body: str(c.body ?? c.message ?? c.text),
    createdAt: str(c.createdAt ?? c.created_at),
  };
}

function normalizeCommentList(data: unknown): AssignmentComment[] {
  const d = asRecord(data);
  const list = (d.comments ?? d.items ?? d.data ?? []) as unknown;
  const comments = Array.isArray(list) ? list.map(normalizeComment) : [];
  // Oldest first, like a conversation thread.
  return comments.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

function normalizeAssignment(raw: unknown): ClassAssignment {
  const a = asRecord(raw);
  const allowed = Array.isArray(a.allowedTypes ?? a.allowed_types)
    ? ((a.allowedTypes ?? a.allowed_types) as unknown[]).filter(
        (t): t is AllowedFileType =>
          t === "pdf" || t === "ppt" || t === "image"
      )
    : [];
  return {
    id: str(a.id),
    staffId: str(a.staffId ?? a.staff_id),
    subjectId: str(a.subjectId ?? a.subject_id),
    subjectCode: str(a.subjectCode ?? a.subject_code),
    subjectName: str(a.subjectName ?? a.subject_name),
    title: str(a.title, "Untitled assignment"),
    instructions: str(a.instructions),
    deadline: str(a.deadline),
    maxMarks: num(a.maxMarks ?? a.max_marks),
    allowedTypes: allowed.length ? allowed : ["pdf"],
    allowLate: Boolean(a.allowLate ?? a.allow_late),
    status:
      (str(a.status, "draft") as ClassAssignmentStatus) || "draft",
    createdAt: str(a.createdAt ?? a.created_at),
    updatedAt: str(a.updatedAt ?? a.updated_at),
    submittedCount:
      a.submittedCount === undefined && a.submitted_count === undefined
        ? undefined
        : num(a.submittedCount ?? a.submitted_count),
    totalStudents:
      a.totalStudents === undefined && a.total_students === undefined
        ? undefined
        : num(a.totalStudents ?? a.total_students),
    mySubmission: normalizeSubmission(a.mySubmission ?? a.my_submission),
    derivedStatus:
      typeof a.derivedStatus === "string" ? a.derivedStatus : undefined,
    rubric: normalizeRubric(a.rubric),
  };
}

function normalizeList(data: unknown): ClassAssignment[] {
  const d = asRecord(data);
  const list = (d.assignments ?? d.items ?? d.data ?? []) as unknown;
  return Array.isArray(list) ? list.map(normalizeAssignment) : [];
}

function normalizeRosterEntry(raw: unknown): ClassAssignmentRosterEntry {
  const r = asRecord(raw);
  const student = asRecord(r.student);
  // Submission may be nested ({ submission }) or flattened onto the row.
  const nested = normalizeSubmission(r.submission);
  const flat =
    !nested && (r.submissionId || r.fileName || r.submittedAt)
      ? normalizeSubmission({
          id: r.submissionId ?? r.id,
          fileName: r.fileName,
          mimeType: r.mimeType,
          fileSize: r.fileSize,
          submittedAt: r.submittedAt,
          isLate: r.isLate,
          status: r.submissionStatus ?? r.status,
          marks: r.marks,
          feedback: r.feedback,
          possibleDuplicate: r.possibleDuplicate ?? r.possible_duplicate,
          rubricScores: r.rubricScores ?? r.rubric_scores,
        })
      : null;
  const submission = nested ?? flat;
  return {
    studentId: str(r.studentId ?? r.student_id ?? student.id ?? r.id),
    studentName: str(
      r.studentName ?? r.fullName ?? r.name ?? student.fullName ?? student.name,
      "Student"
    ),
    registerNumber:
      (r.registerNumber ?? r.register_number ?? student.registerNumber) != null
        ? String(r.registerNumber ?? r.register_number ?? student.registerNumber)
        : null,
    submission,
    commentCount: num(r.commentCount ?? r.comment_count ?? r.commentsCount),
    possibleDuplicate: Boolean(
      r.possibleDuplicate ??
        r.possible_duplicate ??
        submission?.possibleDuplicate
    ),
  };
}

function normalizeSummary(
  raw: unknown,
  roster: ClassAssignmentRosterEntry[]
): ClassAssignmentSummary {
  const s = asRecord(raw);
  const submitted = roster.filter((r) => r.submission);
  const graded = submitted.filter(
    (r) => r.submission && r.submission.marks !== null
  );
  const total = num(s.totalStudents ?? s.total_students, roster.length);
  const submittedCount = num(
    s.submittedCount ?? s.submitted_count,
    submitted.length
  );
  return {
    totalStudents: total,
    submittedCount,
    notSubmittedCount: num(
      s.notSubmittedCount ?? s.not_submitted_count ?? s.missingCount,
      Math.max(total - submittedCount, 0)
    ),
    gradedCount: num(s.gradedCount ?? s.graded_count, graded.length),
    lateCount: num(
      s.lateCount ?? s.late_count,
      submitted.filter((r) => r.submission?.isLate).length
    ),
    averageMarks:
      s.averageMarks === null || s.averageMarks === undefined
        ? graded.length
          ? Math.round(
              (graded.reduce((sum, r) => sum + (r.submission?.marks ?? 0), 0) /
                graded.length) *
                10
            ) / 10
          : null
        : num(s.averageMarks),
  };
}

// ─── Staff ────────────────────────────────────────────────────────────────────

export async function listStaffClassAssignments(): Promise<{
  success: boolean;
  assignments: ClassAssignment[];
}> {
  const data = await req<Raw>("/staff/class-assignments");
  return { success: true, assignments: normalizeList(data) };
}

export async function createStaffClassAssignment(
  input: CreateClassAssignmentInput
): Promise<{ success: boolean; assignment: ClassAssignment }> {
  const data = await req<Raw>("/staff/class-assignments", {
    method: "POST",
    body: JSON.stringify(input),
  });
  return {
    success: true,
    assignment: normalizeAssignment(asRecord(data).assignment ?? data),
  };
}

export async function getStaffClassAssignment(id: string): Promise<{
  success: boolean;
  assignment: ClassAssignment;
  roster: ClassAssignmentRosterEntry[];
  summary: ClassAssignmentSummary;
}> {
  const data = asRecord(
    await req<Raw>(`/staff/class-assignments/${encodeURIComponent(id)}`)
  );
  const rosterRaw = (data.roster ?? data.students ?? []) as unknown;
  const roster = Array.isArray(rosterRaw)
    ? rosterRaw.map(normalizeRosterEntry)
    : [];
  return {
    success: true,
    assignment: normalizeAssignment(data.assignment ?? data),
    roster,
    summary: normalizeSummary(data.summary, roster),
  };
}

export async function updateStaffClassAssignment(
  id: string,
  patch: UpdateClassAssignmentInput
): Promise<{ success: boolean; assignment: ClassAssignment }> {
  const data = await req<Raw>(
    `/staff/class-assignments/${encodeURIComponent(id)}`,
    { method: "PATCH", body: JSON.stringify(patch) }
  );
  return {
    success: true,
    assignment: normalizeAssignment(asRecord(data).assignment ?? data),
  };
}

export async function deleteStaffClassAssignment(
  id: string
): Promise<{ success: boolean; message?: string }> {
  return req(`/staff/class-assignments/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export async function gradeSubmission(
  assignmentId: string,
  submissionId: string,
  input: { marks: number; feedback?: string; rubricScores?: RubricScore[] }
): Promise<{ success: boolean; submission: ClassAssignmentSubmission | null }> {
  const data = asRecord(
    await req<Raw>(
      `/staff/class-assignments/${encodeURIComponent(assignmentId)}/submissions/${encodeURIComponent(submissionId)}/grade`,
      { method: "PATCH", body: JSON.stringify(input) }
    )
  );
  return {
    success: true,
    submission: normalizeSubmission(data.submission ?? data),
  };
}

export async function downloadSubmissionFile(
  assignmentId: string,
  submissionId: string,
  fileName: string
): Promise<void> {
  return downloadFile(
    `/staff/class-assignments/${encodeURIComponent(assignmentId)}/submissions/${encodeURIComponent(submissionId)}/download`,
    fileName
  );
}

// ─── Student ──────────────────────────────────────────────────────────────────

export async function listStudentClassAssignments(): Promise<{
  success: boolean;
  assignments: ClassAssignment[];
}> {
  const data = await req<Raw>("/student/class-assignments");
  return { success: true, assignments: normalizeList(data) };
}

export async function getStudentClassAssignment(id: string): Promise<{
  success: boolean;
  assignment: ClassAssignment;
}> {
  const data = asRecord(
    await req<Raw>(`/student/class-assignments/${encodeURIComponent(id)}`)
  );
  const assignment = normalizeAssignment(data.assignment ?? data);
  if (!assignment.mySubmission) {
    assignment.mySubmission = normalizeSubmission(
      data.mySubmission ?? data.submission
    );
  }
  return { success: true, assignment };
}

export async function submitClassAssignment(
  id: string,
  file: File
): Promise<{ success: boolean; submission: ClassAssignmentSubmission | null }> {
  const formData = new FormData();
  formData.append("file", file);
  const data = asRecord(
    await req<Raw>(
      `/student/class-assignments/${encodeURIComponent(id)}/submit`,
      { method: "POST", body: formData }
    )
  );
  return {
    success: true,
    submission: normalizeSubmission(
      data.submission ?? data.mySubmission ?? data
    ),
  };
}

export async function downloadMySubmission(
  id: string,
  fileName: string
): Promise<void> {
  return downloadFile(
    `/student/class-assignments/${encodeURIComponent(id)}/download`,
    fileName
  );
}

// ─── Comments (student ↔ faculty thread per assignment) ──────────────────────

export async function listStudentAssignmentComments(
  assignmentId: string
): Promise<{ success: boolean; comments: AssignmentComment[] }> {
  const data = await req<Raw>(
    `/student/class-assignments/${encodeURIComponent(assignmentId)}/comments`
  );
  return { success: true, comments: normalizeCommentList(data) };
}

export async function postStudentAssignmentComment(
  assignmentId: string,
  body: string
): Promise<{ success: boolean; comment: AssignmentComment | null }> {
  const data = asRecord(
    await req<Raw>(
      `/student/class-assignments/${encodeURIComponent(assignmentId)}/comments`,
      { method: "POST", body: JSON.stringify({ body }) }
    )
  );
  const comment = data.comment ?? data;
  return {
    success: true,
    comment:
      comment && typeof comment === "object" && asRecord(comment).id
        ? normalizeComment(comment)
        : null,
  };
}

export async function listStaffAssignmentComments(
  assignmentId: string,
  studentId: string
): Promise<{ success: boolean; comments: AssignmentComment[] }> {
  const data = await req<Raw>(
    `/staff/class-assignments/${encodeURIComponent(assignmentId)}/students/${encodeURIComponent(studentId)}/comments`
  );
  return { success: true, comments: normalizeCommentList(data) };
}

export async function postStaffAssignmentComment(
  assignmentId: string,
  studentId: string,
  body: string
): Promise<{ success: boolean; comment: AssignmentComment | null }> {
  const data = asRecord(
    await req<Raw>(
      `/staff/class-assignments/${encodeURIComponent(assignmentId)}/students/${encodeURIComponent(studentId)}/comments`,
      { method: "POST", body: JSON.stringify({ body }) }
    )
  );
  const comment = data.comment ?? data;
  return {
    success: true,
    comment:
      comment && typeof comment === "object" && asRecord(comment).id
        ? normalizeComment(comment)
        : null,
  };
}

// ─── Bulk download (all submissions as one zip) ───────────────────────────────

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

/**
 * Download every submission for an assignment as a single zip.
 *
 * Real mode: GET .../submissions/download-all returns the zip; the file
 * name comes from Content-Disposition when present, else `fallbackName`.
 *
 * Demo mode: there is no server zip, so demoResponse(path) is expected to
 * return a clearly labelled text manifest shaped like
 *   { filename: string, content: string }
 * (the aliases { fileName, downloadText } / { filename, text } and a bare
 * string are also accepted). That text is downloaded as a .txt file. If the
 * demo mock returns nothing usable, a generic labelled manifest is
 * generated here so the button still does something honest in Demo Mode.
 */
export async function downloadAllSubmissions(
  assignmentId: string,
  fallbackName = "submissions.zip"
): Promise<void> {
  const path = `/staff/class-assignments/${encodeURIComponent(assignmentId)}/submissions/download-all`;

  if (getDemoUser()) {
    const result: unknown = demoResponse(path, { method: "GET" });
    const record = asRecord(result);
    const content =
      typeof result === "string"
        ? result
        : str(record.content ?? record.downloadText ?? record.text);
    const filename = str(record.filename ?? record.fileName);
    const manifest =
      content ||
      "EduGen AI — Demo Mode\n\n" +
        "This is a sample submission manifest generated in Demo Mode. " +
        "Connect the live backend to download all submissions as a zip file.\n";
    const downloadName = filename
      ? filename.replace(/\.zip$/i, "") + (filename.endsWith(".txt") ? "" : "-demo.txt")
      : fallbackName.replace(/\.zip$/i, "") + "-demo.txt";
    triggerBlobDownload(
      new Blob([manifest], { type: "text/plain;charset=utf-8" }),
      downloadName
    );
    return;
  }

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      credentials: "include",
      cache: "no-store",
    });
  } catch {
    throw new ApiError(FRIENDLY_SERVER_MESSAGE, 0);
  }

  if (!response.ok) {
    const data = await response.json().catch(() => null);
    const rawMessage =
      data && typeof data.message === "string" ? data.message : "";
    throw new ApiError(
      response.status >= 500 || /internal server error/i.test(rawMessage)
        ? FRIENDLY_SERVER_MESSAGE
        : rawMessage || "Failed to download submissions. Please try again.",
      response.status
    );
  }

  const disposition = response.headers.get("Content-Disposition") ?? "";
  const dispositionName =
    /filename\*?=(?:UTF-8'')?"?([^";]+)"?/i.exec(disposition)?.[1] ?? "";
  let filename = fallbackName;
  if (dispositionName) {
    try {
      filename = decodeURIComponent(dispositionName);
    } catch {
      filename = dispositionName;
    }
  }

  triggerBlobDownload(await response.blob(), filename);
}

// ─── Shared presentation helpers ──────────────────────────────────────────────

export const MAX_SUBMISSION_BYTES = 20 * 1024 * 1024;

export const ALLOWED_TYPE_LABELS: Record<AllowedFileType, string> = {
  pdf: "PDF",
  ppt: "PowerPoint (PPT / PPTX)",
  image: "Image (JPG / PNG / WebP)",
};

export const ALLOWED_TYPE_SHORT: Record<AllowedFileType, string> = {
  pdf: "PDF",
  ppt: "PPT",
  image: "Image",
};

export function acceptAttribute(types: AllowedFileType[]): string {
  const parts: string[] = [];
  if (types.includes("pdf")) parts.push(".pdf,application/pdf");
  if (types.includes("ppt"))
    parts.push(
      ".ppt,.pptx,application/vnd.ms-powerpoint,application/vnd.openxmlformats-officedocument.presentationml.presentation"
    );
  if (types.includes("image")) parts.push("image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp");
  return parts.join(",");
}

/** Classify a picked file; returns null when it matches no known category. */
export function classifyFile(file: File): AllowedFileType | null {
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

/**
 * Human countdown: "Due in 2 days", "Due today", "Overdue by 3 hours", …
 *
 * This is the single helper behind every DeadlinePill (student/staff list,
 * detail and dashboard widgets). Day counts use local calendar days rather
 * than ceil/floor of the raw millisecond gap, so the same deadline always
 * reads identically on the list and the detail page regardless of the exact
 * minute each page rendered (e.g. 16 Dec → 23 Dec is always "Due in 7 days",
 * 14 Dec → 16 Dec is always "Overdue by 2 days").
 */
export function deadlineLabel(deadline: string, now = new Date()): string {
  const due = new Date(deadline);
  if (Number.isNaN(due.getTime())) return "";
  const diffMs = due.getTime() - now.getTime();
  const absMinutes = Math.round(Math.abs(diffMs) / 60000);
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const calendarDays = Math.round(
    (startOfDay(due) - startOfDay(now)) / 86400000
  );
  const sameDay = calendarDays === 0;

  if (diffMs >= 0) {
    if (absMinutes < 60)
      return absMinutes <= 1 ? "Due in 1 minute" : `Due in ${absMinutes} minutes`;
    if (absMinutes < 24 * 60) {
      const hours = Math.round(absMinutes / 60);
      const hourLabel = hours <= 1 ? "in about 1 hour" : `in ${hours} hours`;
      return sameDay ? `Due today · ${hourLabel}` : `Due ${hourLabel}`;
    }
    return calendarDays === 1 ? "Due tomorrow" : `Due in ${calendarDays} days`;
  }

  if (absMinutes < 60)
    return absMinutes <= 1 ? "Overdue by 1 minute" : `Overdue by ${absMinutes} minutes`;
  if (absMinutes < 24 * 60) {
    const hours = Math.round(absMinutes / 60);
    return hours <= 1 ? "Overdue by about 1 hour" : `Overdue by ${hours} hours`;
  }
  const days = Math.abs(calendarDays);
  return days === 1 ? "Overdue by 1 day" : `Overdue by ${days} days`;
}

export function isPastDeadline(deadline: string, now = new Date()): boolean {
  const due = new Date(deadline);
  return !Number.isNaN(due.getTime()) && due.getTime() < now.getTime();
}

export type StudentAssignmentState =
  | "graded"
  | "submitted"
  | "late"
  | "missing"
  | "todo"
  | "closed";

export function studentAssignmentState(
  assignment: ClassAssignment,
  now = new Date()
): StudentAssignmentState {
  const sub = assignment.mySubmission;
  if (sub) {
    if (sub.marks !== null || sub.status === "graded" || sub.status === "returned")
      return "graded";
    return sub.isLate ? "late" : "submitted";
  }
  if (assignment.status === "closed") return "closed";
  return isPastDeadline(assignment.deadline, now) ? "missing" : "todo";
}

/** Convert an ISO deadline to a datetime-local input value (local time). */
export function toDateTimeLocalValue(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
