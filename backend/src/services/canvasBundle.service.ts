import AdmZip from "adm-zip";
import { pool } from "../config/database";
import { UserRole } from "../types";
import {
  AnnouncementStatus,
  CalendarEvent,
  CalendarRange,
  MAX_ANNOUNCEMENT_MESSAGE_LENGTH,
  MAX_ANNOUNCEMENT_TITLE_LENGTH,
  ReminderWindowHours,
  buildManifestCsv,
  buildSubmissionZipEntryName,
  dedupeZipEntryNames,
  isAnnouncementStatus,
  markPossibleDuplicates,
  normalizeCommentBody,
  onlineClassWindow,
  reminderWindowFor,
  sanitizeZipSegment,
  sortCalendarEvents,
} from "../utils/canvasBundle";
import { NotFoundError, ValidationError } from "../utils/errors";
import { isUuid } from "../utils/validation";
import { ensureStaffOrAdminSubjectAccess } from "./academicContent.service";
import {
  StudentProfile,
  eligibleStudentIds,
  getStudentClassAssignment,
  listStaffClassAssignments,
  listStudentClassAssignments,
  loadStaffAssignment,
  loadStudentProfile,
} from "./classAssignment.service";
import { notifyUser, notifyUsers } from "./notifications.service";
import { readStoredFile } from "./storage.service";
import { getSubjectRawById } from "./subject.service";

/**
 * Canvas bundle (database/024_announcements_comments.sql):
 * announcements, assignment comment threads, bulk submission ZIP,
 * calendar aggregate and deadline reminders.
 *
 * Eligibility / ownership mirror classAssignment.service: students
 * match a subject by department + semester (no enrollment table);
 * staff only touch their own announcements and assignments (admins
 * may access any assignment, as on the other /api/staff routers;
 * announcements stay strictly own-only per the API contract).
 * Non-owners / ineligible students get a 404, never a 403 leak.
 */

export type { AnnouncementStatus, CalendarEvent, CalendarRange };
export { reminderWindowFor };

async function safeNotify(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    console.error("[canvas-bundle] notification failed:", error);
  }
}

function toIso(value: Date | string): string {
  return new Date(value).toISOString();
}

/**
 * Subject-eligibility WHERE fragment for a student profile, with the
 * subjects/departments/semesters/academic_years tables joined under
 * the aliases sub/d/sem/ay. Appends bind values to `values`.
 */
function subjectEligibilityWhere(
  profile: StudentProfile,
  values: unknown[]
): string {
  values.push(profile.semester);
  const semesterParam = `$${values.length}`;
  let departmentCondition: string;
  if (profile.departmentId) {
    values.push(profile.departmentId);
    departmentCondition = `sub.department_id = $${values.length}`;
  } else {
    values.push((profile.department as string).trim());
    departmentCondition = `LOWER(d.name) = LOWER($${values.length})`;
  }
  return `sub.is_active = TRUE AND d.is_active = TRUE
    AND sem.is_active = TRUE AND ay.is_current = TRUE
    AND sem.semester_number = ${semesterParam}
    AND ${departmentCondition}`;
}

const SUBJECT_ELIGIBILITY_JOINS = `JOIN departments d ON d.id = sub.department_id
  JOIN semesters sem ON sem.id = sub.semester_id
  JOIN academic_years ay ON ay.id = sem.academic_year_id`;

/* ------------------------------------------------------------------ */
/* Announcements                                                       */
/* ------------------------------------------------------------------ */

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
  isRead: boolean;
}

interface AnnouncementRow {
  id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  staff_id: string;
  staff_name: string;
  title: string;
  message: string;
  is_pinned: boolean;
  status: AnnouncementStatus;
  published_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
  is_read: boolean;
}

const ANNOUNCEMENT_COLUMNS = `a.id, a.subject_id, sub.subject_code,
  sub.subject_name, a.staff_id, u.full_name AS staff_name, a.title,
  a.message, a.is_pinned, a.status, a.published_at, a.created_at,
  a.updated_at, (r.id IS NOT NULL) AS is_read`;

const ANNOUNCEMENT_FROM = `FROM announcements a
  JOIN subjects sub ON sub.id = a.subject_id
  JOIN users u ON u.id = a.staff_id
  LEFT JOIN announcement_reads r
    ON r.announcement_id = a.id AND r.user_id = $1`;

function toAnnouncement(row: AnnouncementRow): Announcement {
  return {
    id: row.id,
    subjectId: row.subject_id,
    subjectCode: row.subject_code,
    subjectName: row.subject_name,
    staffId: row.staff_id,
    staffName: row.staff_name,
    title: row.title,
    message: row.message,
    isPinned: row.is_pinned,
    status: row.status,
    publishedAt: row.published_at ? toIso(row.published_at) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
    isRead: row.is_read,
  };
}

interface ValidatedAnnouncementInput {
  title?: string;
  message?: string;
  isPinned?: boolean;
  status?: AnnouncementStatus;
}

function validateAnnouncementInput(
  body: Record<string, unknown>,
  partial: boolean
): ValidatedAnnouncementInput {
  const input: ValidatedAnnouncementInput = {};
  const has = (key: string) => body[key] !== undefined;

  if (!partial || has("title")) {
    if (typeof body.title !== "string" || !body.title.trim()) {
      throw new ValidationError("title is required");
    }
    if (body.title.trim().length > MAX_ANNOUNCEMENT_TITLE_LENGTH) {
      throw new ValidationError(
        `title must be ${MAX_ANNOUNCEMENT_TITLE_LENGTH} characters or less`
      );
    }
    input.title = body.title.trim();
  }

  if (!partial || has("message")) {
    if (typeof body.message !== "string" || !body.message.trim()) {
      throw new ValidationError("message is required");
    }
    if (body.message.trim().length > MAX_ANNOUNCEMENT_MESSAGE_LENGTH) {
      throw new ValidationError(
        `message must be ${MAX_ANNOUNCEMENT_MESSAGE_LENGTH} characters or less`
      );
    }
    input.message = body.message.trim();
  }

  if (has("isPinned")) {
    if (typeof body.isPinned !== "boolean") {
      throw new ValidationError("isPinned must be a boolean");
    }
    input.isPinned = body.isPinned;
  } else if (!partial) {
    input.isPinned = false;
  }

  if (has("status")) {
    if (!isAnnouncementStatus(body.status)) {
      throw new ValidationError("status must be draft or published");
    }
    input.status = body.status;
  } else if (!partial) {
    input.status = "draft";
  }

  return input;
}

async function notifyAnnouncementPublished(
  announcement: Announcement
): Promise<void> {
  await safeNotify(async () => {
    const studentIds = await eligibleStudentIds(announcement.subjectId);
    await notifyUsers(studentIds, {
      type: "general",
      title: `Announcement: ${announcement.title}`,
      body: `${announcement.subjectCode} - ${announcement.subjectName}`,
      link: "/student/announcements",
    });
  });
}

/** Own announcement only (admins included). Non-owners get a 404. */
async function loadOwnAnnouncement(
  announcementId: string,
  userId: string
): Promise<Announcement> {
  const result = await pool.query<AnnouncementRow>(
    `SELECT ${ANNOUNCEMENT_COLUMNS} ${ANNOUNCEMENT_FROM}
     WHERE a.id = $2 AND a.staff_id = $1`,
    [userId, announcementId]
  );
  if (!result.rows[0]) {
    throw new NotFoundError("Announcement not found");
  }
  return toAnnouncement(result.rows[0]);
}

export async function createAnnouncement(
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<Announcement> {
  if (!isUuid(body.subjectId)) {
    throw new ValidationError("Invalid subjectId");
  }
  const subject = await getSubjectRawById(body.subjectId);
  if (!subject) {
    throw new NotFoundError("Subject not found");
  }
  // Staff may only announce to a subject they are assigned to.
  await ensureStaffOrAdminSubjectAccess(role, userId, body.subjectId);

  const input = validateAnnouncementInput(body, false);
  const result = await pool.query<{ id: string }>(
    `INSERT INTO announcements
       (subject_id, staff_id, title, message, is_pinned, status, published_at)
     VALUES ($1, $2, $3, $4, $5, $6,
             CASE WHEN $6 = 'published' THEN NOW() ELSE NULL END)
     RETURNING id`,
    [
      body.subjectId,
      userId,
      input.title,
      input.message,
      input.isPinned,
      input.status,
    ]
  );

  const created = await loadOwnAnnouncement(result.rows[0].id, userId);
  if (created.status === "published") {
    await notifyAnnouncementPublished(created);
  }
  return created;
}

export async function listStaffAnnouncements(
  userId: string
): Promise<Announcement[]> {
  const result = await pool.query<AnnouncementRow>(
    `SELECT ${ANNOUNCEMENT_COLUMNS} ${ANNOUNCEMENT_FROM}
     WHERE a.staff_id = $1
     ORDER BY a.is_pinned DESC,
              COALESCE(a.published_at, a.created_at) DESC,
              a.created_at DESC`,
    [userId]
  );
  return result.rows.map(toAnnouncement);
}

export async function updateAnnouncement(
  announcementId: string,
  userId: string,
  body: Record<string, unknown>
): Promise<Announcement> {
  const existing = await loadOwnAnnouncement(announcementId, userId);
  const input = validateAnnouncementInput(body, true);

  const columnMap: Array<[keyof ValidatedAnnouncementInput, string]> = [
    ["title", "title"],
    ["message", "message"],
    ["isPinned", "is_pinned"],
    ["status", "status"],
  ];
  const sets: string[] = [];
  const values: unknown[] = [];
  for (const [key, column] of columnMap) {
    if (input[key] !== undefined) {
      values.push(input[key]);
      sets.push(`${column} = $${values.length}`);
    }
  }

  const publishing =
    input.status === "published" && existing.status !== "published";
  if (publishing) {
    sets.push("published_at = NOW()");
  }

  if (sets.length > 0) {
    values.push(announcementId, userId);
    await pool.query(
      `UPDATE announcements
       SET ${sets.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length - 1} AND staff_id = $${values.length}`,
      values
    );
  }

  const updated = await loadOwnAnnouncement(announcementId, userId);
  if (publishing) {
    await notifyAnnouncementPublished(updated);
  }
  return updated;
}

export async function deleteAnnouncement(
  announcementId: string,
  userId: string
): Promise<void> {
  await loadOwnAnnouncement(announcementId, userId);
  await pool.query(
    `DELETE FROM announcements WHERE id = $1 AND staff_id = $2`,
    [announcementId, userId]
  );
}

export async function listStudentAnnouncements(
  studentId: string
): Promise<Announcement[]> {
  const profile = await loadStudentProfile(studentId);
  if (!profile) return [];

  const values: unknown[] = [studentId];
  const eligibility = subjectEligibilityWhere(profile, values);
  const result = await pool.query<AnnouncementRow>(
    `SELECT ${ANNOUNCEMENT_COLUMNS} ${ANNOUNCEMENT_FROM}
     ${SUBJECT_ELIGIBILITY_JOINS}
     WHERE a.status = 'published' AND ${eligibility}
     ORDER BY a.is_pinned DESC,
              COALESCE(a.published_at, a.created_at) DESC,
              a.created_at DESC`,
    values
  );
  return result.rows.map(toAnnouncement);
}

export async function markAnnouncementRead(
  announcementId: string,
  studentId: string
): Promise<Announcement> {
  const profile = await loadStudentProfile(studentId);
  if (!profile) {
    throw new NotFoundError("Announcement not found");
  }
  const values: unknown[] = [studentId, announcementId];
  const eligibility = subjectEligibilityWhere(profile, values);
  const result = await pool.query<AnnouncementRow>(
    `SELECT ${ANNOUNCEMENT_COLUMNS} ${ANNOUNCEMENT_FROM}
     ${SUBJECT_ELIGIBILITY_JOINS}
     WHERE a.id = $2 AND a.status = 'published' AND ${eligibility}`,
    values
  );
  if (!result.rows[0]) {
    throw new NotFoundError("Announcement not found");
  }

  // Idempotent: re-marking an already-read announcement is a no-op.
  await pool.query(
    `INSERT INTO announcement_reads (announcement_id, user_id)
     VALUES ($1, $2)
     ON CONFLICT (announcement_id, user_id) DO NOTHING`,
    [announcementId, studentId]
  );
  return { ...toAnnouncement(result.rows[0]), isRead: true };
}

/* ------------------------------------------------------------------ */
/* Assignment comments                                                 */
/* ------------------------------------------------------------------ */

export interface AssignmentComment {
  id: string;
  assignmentId: string;
  studentId: string;
  authorId: string;
  authorRole: UserRole;
  authorName: string;
  body: string;
  createdAt: string;
}

interface CommentRow {
  id: string;
  assignment_id: string;
  student_id: string;
  author_id: string;
  author_role: UserRole;
  author_name: string;
  body: string;
  created_at: Date | string;
}

const COMMENT_COLUMNS = `c.id, c.assignment_id, c.student_id, c.author_id,
  c.author_role, u.full_name AS author_name, c.body, c.created_at`;

function toComment(row: CommentRow): AssignmentComment {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    studentId: row.student_id,
    authorId: row.author_id,
    authorRole: row.author_role,
    authorName: row.author_name,
    body: row.body,
    createdAt: toIso(row.created_at),
  };
}

async function listCommentThread(
  assignmentId: string,
  studentId: string
): Promise<AssignmentComment[]> {
  const result = await pool.query<CommentRow>(
    `SELECT ${COMMENT_COLUMNS}
     FROM class_assignment_comments c
     JOIN users u ON u.id = c.author_id
     WHERE c.assignment_id = $1 AND c.student_id = $2
     ORDER BY c.created_at ASC, c.id ASC`,
    [assignmentId, studentId]
  );
  return result.rows.map(toComment);
}

async function insertComment(input: {
  assignmentId: string;
  studentId: string;
  authorId: string;
  authorRole: UserRole;
  body: string;
}): Promise<AssignmentComment> {
  const result = await pool.query<CommentRow>(
    `WITH inserted AS (
       INSERT INTO class_assignment_comments
         (assignment_id, student_id, author_id, author_role, body)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING *
     )
     SELECT ${COMMENT_COLUMNS}
     FROM inserted c
     JOIN users u ON u.id = c.author_id`,
    [
      input.assignmentId,
      input.studentId,
      input.authorId,
      input.authorRole,
      input.body,
    ]
  );
  return toComment(result.rows[0]);
}

function validatedCommentBody(body: Record<string, unknown>): string {
  const normalized = normalizeCommentBody(body.body);
  if (!normalized) {
    throw new ValidationError("body must be 1-2000 characters");
  }
  return normalized;
}

export async function listStudentAssignmentComments(
  assignmentId: string,
  studentId: string
): Promise<AssignmentComment[]> {
  // Proves published + eligible; a student only ever sees own thread.
  await getStudentClassAssignment(assignmentId, studentId);
  return listCommentThread(assignmentId, studentId);
}

export async function createStudentAssignmentComment(
  assignmentId: string,
  studentId: string,
  body: Record<string, unknown>
): Promise<AssignmentComment> {
  const text = validatedCommentBody(body);
  const { assignment } = await getStudentClassAssignment(
    assignmentId,
    studentId
  );
  const comment = await insertComment({
    assignmentId,
    studentId,
    authorId: studentId,
    authorRole: "student",
    body: text,
  });
  await safeNotify(() =>
    notifyUser(assignment.staffId, {
      type: "general",
      title: `New comment on ${assignment.title}`,
      body: `${comment.authorName}: ${text.slice(0, 200)}`,
      link: `/staff/class-assignments/${assignment.id}`,
    })
  );
  return comment;
}

/**
 * The thread's student must belong to the assignment: eligible for
 * the subject, or already submitted / commented (e.g. semester moved
 * after submitting). Anything else is a 404.
 */
async function assertThreadStudent(
  assignmentId: string,
  subjectId: string,
  studentId: string
): Promise<void> {
  const result = await pool.query<{ id: string }>(
    `SELECT u.id
     FROM users u
     JOIN subjects sub ON sub.id = $2
     JOIN departments d ON d.id = sub.department_id
     JOIN semesters sem ON sem.id = sub.semester_id
     WHERE u.id = $1 AND u.role = 'student'
       AND (
         (u.is_active = TRUE
          AND u.semester = sem.semester_number
          AND (u.department_id = sub.department_id
               OR (u.department_id IS NULL
                   AND LOWER(u.department) = LOWER(d.name))))
         OR EXISTS (SELECT 1 FROM class_assignment_submissions s
                    WHERE s.assignment_id = $3 AND s.student_id = u.id)
         OR EXISTS (SELECT 1 FROM class_assignment_comments c
                    WHERE c.assignment_id = $3 AND c.student_id = u.id)
       )`,
    [studentId, subjectId, assignmentId]
  );
  if (!result.rows[0]) {
    throw new NotFoundError("Student not found");
  }
}

export async function listStaffAssignmentComments(
  assignmentId: string,
  studentId: string,
  userId: string,
  role: UserRole
): Promise<AssignmentComment[]> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);
  await assertThreadStudent(assignmentId, assignment.subjectId, studentId);
  return listCommentThread(assignmentId, studentId);
}

export async function createStaffAssignmentComment(
  assignmentId: string,
  studentId: string,
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<AssignmentComment> {
  const text = validatedCommentBody(body);
  const assignment = await loadStaffAssignment(assignmentId, userId, role);
  await assertThreadStudent(assignmentId, assignment.subjectId, studentId);
  const comment = await insertComment({
    assignmentId,
    studentId,
    authorId: userId,
    authorRole: role,
    body: text,
  });
  await safeNotify(() =>
    notifyUser(studentId, {
      type: "general",
      title: `New comment on ${assignment.title}`,
      body: `${comment.authorName}: ${text.slice(0, 200)}`,
      link: `/student/assignments/${assignment.id}`,
    })
  );
  return comment;
}

/* ------------------------------------------------------------------ */
/* Bulk download (ZIP of all submissions + _manifest.csv)             */
/* ------------------------------------------------------------------ */

export interface SubmissionsZip {
  buffer: Buffer;
  fileName: string;
  totalSubmissions: number;
  includedFiles: number;
}

export async function buildSubmissionsZip(
  assignmentId: string,
  userId: string,
  role: UserRole
): Promise<SubmissionsZip> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);

  const result = await pool.query<{
    student_id: string;
    full_name: string;
    register_number: string | null;
    email: string;
    file_name: string;
    stored_file_name: string;
    file_size: string;
    file_hash: string | null;
    submitted_at: Date | string;
    is_late: boolean;
    status: string;
    marks: string | null;
  }>(
    `SELECT s.student_id, u.full_name, u.register_number, u.email,
       s.file_name, s.stored_file_name, s.file_size, s.file_hash,
       s.submitted_at, s.is_late, s.status, s.marks
     FROM class_assignment_submissions s
     JOIN users u ON u.id = s.student_id
     WHERE s.assignment_id = $1
     ORDER BY u.register_number ASC NULLS LAST, u.full_name ASC`,
    [assignmentId]
  );
  if (result.rows.length === 0) {
    throw new NotFoundError("No submissions to download yet");
  }

  const flagged = markPossibleDuplicates(
    result.rows.map((row) => ({
      row,
      studentId: row.student_id,
      fileName: row.file_name,
      fileSize: Number(row.file_size),
      fileHash: row.file_hash,
    }))
  );
  const entryNames = dedupeZipEntryNames(
    flagged.map(({ row }) =>
      buildSubmissionZipEntryName({
        registerNumber: row.register_number,
        studentName: row.full_name,
        fileName: row.file_name,
      })
    )
  );

  const zip = new AdmZip();
  const manifestRows = [];
  let includedFiles = 0;
  for (let index = 0; index < flagged.length; index += 1) {
    const { row, possibleDuplicate } = flagged[index];
    let includedInZip = false;
    try {
      const body = await readStoredFile(row.stored_file_name);
      zip.addFile(entryNames[index], body);
      includedInZip = true;
      includedFiles += 1;
    } catch (error) {
      // Keep going: the manifest records the missing file honestly
      // instead of failing the whole download for one bad object.
      console.error(
        `[canvas-bundle] submission file missing from storage (${row.stored_file_name}):`,
        error
      );
    }
    manifestRows.push({
      zipEntryName: entryNames[index],
      registerNumber: row.register_number,
      studentName: row.full_name,
      email: row.email,
      fileName: row.file_name,
      fileSize: Number(row.file_size),
      submittedAt: toIso(row.submitted_at),
      isLate: row.is_late,
      status: row.status,
      marks: row.marks === null ? null : Number(row.marks),
      possibleDuplicate,
      includedInZip,
    });
  }
  zip.addFile("_manifest.csv", Buffer.from(buildManifestCsv(manifestRows)));

  return {
    buffer: zip.toBuffer(),
    fileName: `${sanitizeZipSegment(
      `${assignment.subjectCode}_${assignment.title}`,
      100
    )}_submissions.zip`,
    totalSubmissions: result.rows.length,
    includedFiles,
  };
}

/* ------------------------------------------------------------------ */
/* Calendar aggregate                                                  */
/* ------------------------------------------------------------------ */

function inRange(iso: string, range: CalendarRange): boolean {
  const time = new Date(iso).getTime();
  return time >= range.from.getTime() && time <= range.to.getTime();
}

interface OnlineClassCalendarRow {
  id: string;
  title: string;
  subject_code: string;
  subject_name: string;
  class_date: string;
  start_time: string;
  duration_minutes: number;
  status: string;
}

function onlineClassEvents(
  rows: OnlineClassCalendarRow[],
  range: CalendarRange,
  href: string
): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    const window = onlineClassWindow(
      row.class_date,
      row.start_time,
      row.duration_minutes
    );
    if (!window || !inRange(window.startAt, range)) continue;
    events.push({
      id: row.id,
      type: "online_class",
      title: row.title,
      subjectCode: row.subject_code,
      subjectName: row.subject_name,
      startAt: window.startAt,
      endAt: window.endAt,
      href,
      status: row.status,
    });
  }
  return events;
}

interface QuizCalendarRow {
  id: string;
  title: string | null;
  subject_code: string;
  subject_name: string;
  status: string;
  start_at: Date | string | null;
  end_at: Date | string | null;
  published_at: Date | string | null;
  created_at: Date | string;
}

const QUIZ_CALENDAR_COLUMNS = `q.id, q.title, sub.subject_code,
  sub.subject_name, q.status, q.start_at, q.end_at, q.published_at,
  q.created_at`;

function quizEvents(
  rows: QuizCalendarRow[],
  range: CalendarRange,
  hrefPrefix: string
): CalendarEvent[] {
  const events: CalendarEvent[] = [];
  for (const row of rows) {
    // A quiz with no window still belongs on the calendar at its
    // publish (or creation) time.
    const start = row.start_at ?? row.end_at ?? row.published_at ?? row.created_at;
    const startAt = toIso(start);
    if (!inRange(startAt, range)) continue;
    events.push({
      id: row.id,
      type: "quiz",
      title: row.title?.trim() || `${row.subject_code} Quiz`,
      subjectCode: row.subject_code,
      subjectName: row.subject_name,
      startAt,
      endAt: row.end_at ? toIso(row.end_at) : null,
      href: `${hrefPrefix}/${row.id}`,
      status: row.status,
    });
  }
  return events;
}

export async function getStudentCalendar(
  studentId: string,
  range: CalendarRange
): Promise<CalendarEvent[]> {
  const profile = await loadStudentProfile(studentId);
  if (!profile) return [];

  const assignments = await listStudentClassAssignments(studentId);
  const events: CalendarEvent[] = assignments
    .filter((assignment) => inRange(assignment.deadline, range))
    .map((assignment) => ({
      id: assignment.id,
      type: "assignment" as const,
      title: assignment.title,
      subjectCode: assignment.subjectCode,
      subjectName: assignment.subjectName,
      startAt: assignment.deadline,
      endAt: assignment.deadline,
      href: `/student/assignments/${assignment.id}`,
      status: assignment.derivedStatus,
    }));

  // Widen the SQL date bounds by a day; exact range filtering happens
  // in JS on the combined IST instant.
  const fromDate = new Date(range.from.getTime() - 24 * 60 * 60 * 1000);
  const toDate = new Date(range.to.getTime() + 24 * 60 * 60 * 1000);

  const classValues: unknown[] = [fromDate.toISOString(), toDate.toISOString()];
  const classEligibility = subjectEligibilityWhere(profile, classValues);
  const classes = await pool.query<OnlineClassCalendarRow>(
    `SELECT oc.id, oc.title, sub.subject_code, sub.subject_name,
       oc.class_date::text AS class_date, oc.start_time::text AS start_time,
       oc.duration_minutes, oc.status
     FROM online_classes oc
     JOIN subjects sub ON sub.id = oc.subject_id
     ${SUBJECT_ELIGIBILITY_JOINS}
     WHERE oc.status <> 'cancelled'
       AND oc.class_date BETWEEN $1::date AND $2::date
       AND ${classEligibility}`,
    classValues
  );
  events.push(
    ...onlineClassEvents(classes.rows, range, "/student/online-classes")
  );

  const quizValues: unknown[] = [range.from.toISOString(), range.to.toISOString()];
  const quizEligibility = subjectEligibilityWhere(profile, quizValues);
  const quizzes = await pool.query<QuizCalendarRow>(
    `SELECT ${QUIZ_CALENDAR_COLUMNS}
     FROM quizzes q
     JOIN subjects sub ON sub.id = q.subject_id
     ${SUBJECT_ELIGIBILITY_JOINS}
     WHERE q.status IN ('published', 'closed')
       AND COALESCE(q.start_at, q.end_at, q.published_at, q.created_at)
           BETWEEN $1::timestamp AND $2::timestamp
       AND ${quizEligibility}`,
    quizValues
  );
  events.push(...quizEvents(quizzes.rows, range, "/student/quizzes"));

  return sortCalendarEvents(events);
}

export async function getStaffCalendar(
  userId: string,
  role: UserRole,
  range: CalendarRange
): Promise<CalendarEvent[]> {
  const assignments = await listStaffClassAssignments(userId, role);
  const events: CalendarEvent[] = assignments
    .filter((assignment) => inRange(assignment.deadline, range))
    .map((assignment) => ({
      id: assignment.id,
      type: "assignment" as const,
      title: assignment.title,
      subjectCode: assignment.subjectCode,
      subjectName: assignment.subjectName,
      startAt: assignment.deadline,
      endAt: assignment.deadline,
      href: `/staff/class-assignments/${assignment.id}`,
      status: assignment.status,
    }));

  const fromDate = new Date(range.from.getTime() - 24 * 60 * 60 * 1000);
  const toDate = new Date(range.to.getTime() + 24 * 60 * 60 * 1000);
  const classes = await pool.query<OnlineClassCalendarRow>(
    `SELECT oc.id, oc.title, sub.subject_code, sub.subject_name,
       oc.class_date::text AS class_date, oc.start_time::text AS start_time,
       oc.duration_minutes, oc.status
     FROM online_classes oc
     JOIN subjects sub ON sub.id = oc.subject_id
     WHERE ($3::boolean = TRUE OR oc.staff_id = $4)
       AND oc.class_date BETWEEN $1::date AND $2::date`,
    [fromDate.toISOString(), toDate.toISOString(), role === "admin", userId]
  );
  events.push(
    ...onlineClassEvents(classes.rows, range, "/staff/online-classes")
  );

  const quizzes = await pool.query<QuizCalendarRow>(
    `SELECT ${QUIZ_CALENDAR_COLUMNS}
     FROM quizzes q
     JOIN subjects sub ON sub.id = q.subject_id
     WHERE ($3::boolean = TRUE OR q.created_by = $4)
       AND COALESCE(q.start_at, q.end_at, q.published_at, q.created_at)
           BETWEEN $1::timestamp AND $2::timestamp`,
    [range.from.toISOString(), range.to.toISOString(), role === "admin", userId]
  );
  events.push(...quizEvents(quizzes.rows, range, "/staff/quizzes"));

  return sortCalendarEvents(events);
}

/* ------------------------------------------------------------------ */
/* Deadline reminders                                                  */
/* ------------------------------------------------------------------ */

export interface DeadlineReminderRunResult {
  assignmentsChecked: number;
  /** Reminder rows newly recorded this run. */
  remindersRecorded: number;
  /** Notifications actually created this run. */
  sent: number;
  /** Eligible not-submitted students already reminded for the window. */
  skippedAlreadySent: number;
  byWindow: Record<string, number>;
}

/**
 * Send deadline reminders for published assignments due within 24h.
 *
 * Window rule (reminderWindowFor): >2h and <=24h remaining gets the
 * 24h reminder; >0 and <=2h gets the 2h reminder. Only eligible
 * students who have not submitted are notified. Idempotent via
 * class_assignment_reminders UNIQUE (assignment_id, student_id,
 * window_hours) — safe to run repeatedly / concurrently.
 *
 * Cron usage: there is no in-process scheduler (serverless deploy),
 * so call this from an external scheduler, e.g. every 15-30 minutes:
 *   - HTTP: POST /api/staff/class-assignments/reminders/run with a
 *     staff/admin session (see canvasBundle.routes.ts), or
 *   - in code: `await sendDueDeadlineReminders()` from a cron job /
 *     Vercel Cron route / worker process.
 * Running it more often than the window is harmless (dedupe above);
 * running it less often than every 2h can skip the 2h window.
 */
export async function sendDueDeadlineReminders(
  now: Date = new Date()
): Promise<DeadlineReminderRunResult> {
  const horizon = new Date(now.getTime() + 24 * 60 * 60 * 1000);
  const result = await pool.query<{
    id: string;
    subject_id: string;
    title: string;
    subject_code: string;
    subject_name: string;
    deadline: Date | string;
  }>(
    `SELECT ca.id, ca.subject_id, ca.title, sub.subject_code,
       sub.subject_name, ca.deadline
     FROM class_assignments ca
     JOIN subjects sub ON sub.id = ca.subject_id
     WHERE ca.status = 'published'
       AND ca.deadline > $1 AND ca.deadline <= $2
     ORDER BY ca.deadline ASC`,
    [now.toISOString(), horizon.toISOString()]
  );

  const run: DeadlineReminderRunResult = {
    assignmentsChecked: result.rows.length,
    remindersRecorded: 0,
    sent: 0,
    skippedAlreadySent: 0,
    byWindow: { "24": 0, "2": 0 },
  };

  for (const assignment of result.rows) {
    const windowHours: ReminderWindowHours | null = reminderWindowFor(
      assignment.deadline,
      now
    );
    if (!windowHours) continue;

    const [eligibleIds, submitted] = await Promise.all([
      eligibleStudentIds(assignment.subject_id),
      pool.query<{ student_id: string }>(
        `SELECT student_id FROM class_assignment_submissions
         WHERE assignment_id = $1`,
        [assignment.id]
      ),
    ]);
    const submittedIds = new Set(submitted.rows.map((row) => row.student_id));
    const targets = eligibleIds.filter((id) => !submittedIds.has(id));

    const newlyRecorded: string[] = [];
    for (const studentId of targets) {
      const inserted = await pool.query<{ id: string }>(
        `INSERT INTO class_assignment_reminders
           (assignment_id, student_id, window_hours)
         VALUES ($1, $2, $3)
         ON CONFLICT (assignment_id, student_id, window_hours) DO NOTHING
         RETURNING id`,
        [assignment.id, studentId, windowHours]
      );
      if (inserted.rows[0]) {
        newlyRecorded.push(studentId);
      } else {
        run.skippedAlreadySent += 1;
      }
    }

    if (newlyRecorded.length > 0) {
      run.remindersRecorded += newlyRecorded.length;
      run.byWindow[String(windowHours)] += newlyRecorded.length;
      // notifyUsers never throws; count what it actually created.
      const notified = await notifyUsers(newlyRecorded, {
        type: "general",
        title: `Assignment due in ${windowHours} hours: ${assignment.title}`,
        body: `${assignment.subject_code} - ${assignment.subject_name}. Due ${toIso(assignment.deadline)}.`,
        link: `/student/assignments/${assignment.id}`,
      }).catch(() => 0);
      run.sent += notified;
    }
  }

  return run;
}
