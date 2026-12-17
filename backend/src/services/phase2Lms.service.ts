import { pool } from "../config/database";
import { UserRole } from "../types";
import { NotFoundError, ValidationError } from "../utils/errors";
import { isUuid } from "../utils/validation";
import {
  AttendanceStatus,
  ResourceType,
  attendancePercentage,
  classAveragePercentage,
  gradeTotals,
  gpaFromPercentage,
  isValidDateOnlyString,
  summarizeAttendance,
  validateAttendanceRecords,
  validateResourceFile,
  validateResourceLink,
} from "../utils/phase2Lms";
import {
  StudentProfile,
  loadStudentProfile,
} from "./classAssignment.service";
import { deleteStoredFileByKey } from "./storage.service";

/**
 * Phase-2 LMS (database/025_phase2_lms.sql): attendance, gradebook,
 * subject resources and discussion boards.
 *
 * Eligibility / ownership mirror classAssignment.service +
 * canvasBundle.service: students match a subject by department +
 * semester (no enrollment table); staff must be actively assigned to
 * the subject (admins may access any subject, as on the other
 * /api/staff routers). Non-owners / ineligible students get a 404,
 * never a 403 leak.
 */

export type {
  AttendanceStatus,
  ResourceType,
} from "../utils/phase2Lms";

function toIso(value: Date | string): string {
  return new Date(value).toISOString();
}

/* ------------------------------------------------------------------ */
/* Subject access                                                      */
/* ------------------------------------------------------------------ */

export interface SubjectRef {
  id: string;
  code: string;
  name: string;
}

interface SubjectRefRow {
  id: string;
  subject_code: string;
  subject_name: string;
}

function toSubjectRef(row: SubjectRefRow): SubjectRef {
  return { id: row.id, code: row.subject_code, name: row.subject_name };
}

/** Own (actively assigned) subject, or any for admin. Else 404. */
async function loadOwnSubject(
  userId: string,
  role: UserRole,
  subjectId: unknown
): Promise<SubjectRef> {
  if (!isUuid(subjectId)) {
    throw new ValidationError("Invalid subjectId");
  }
  const result = await pool.query<SubjectRefRow & { assigned: boolean }>(
    `SELECT sub.id, sub.subject_code, sub.subject_name,
       EXISTS (SELECT 1 FROM staff_subject_assignments ssa
                WHERE ssa.subject_id = sub.id AND ssa.staff_id = $2
                  AND ssa.is_active = TRUE) AS assigned
     FROM subjects sub WHERE sub.id = $1`,
    [subjectId, userId]
  );
  const row = result.rows[0];
  if (!row || (role !== "admin" && !row.assigned)) {
    throw new NotFoundError("Subject not found");
  }
  return toSubjectRef(row);
}

/**
 * WHERE fragment limiting `sub` to subjects the staff member is
 * actively assigned to (all subjects for admin). Appends bind values.
 */
function ownSubjectWhere(
  userId: string,
  role: UserRole,
  values: unknown[]
): string {
  if (role === "admin") return "TRUE";
  values.push(userId);
  return `EXISTS (SELECT 1 FROM staff_subject_assignments ssa
            WHERE ssa.subject_id = sub.id AND ssa.staff_id = $${values.length}
              AND ssa.is_active = TRUE)`;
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

/** Eligible subject for a student, else 404. */
async function assertStudentSubject(
  studentId: string,
  subjectId: unknown
): Promise<SubjectRef> {
  if (!isUuid(subjectId)) {
    throw new ValidationError("Invalid subjectId");
  }
  const profile = await loadStudentProfile(studentId);
  if (!profile) {
    throw new NotFoundError("Subject not found");
  }
  const values: unknown[] = [subjectId];
  const eligibility = subjectEligibilityWhere(profile, values);
  const result = await pool.query<SubjectRefRow>(
    `SELECT sub.id, sub.subject_code, sub.subject_name
     FROM subjects sub ${SUBJECT_ELIGIBILITY_JOINS}
     WHERE sub.id = $1 AND ${eligibility}`,
    values
  );
  if (!result.rows[0]) {
    throw new NotFoundError("Subject not found");
  }
  return toSubjectRef(result.rows[0]);
}

async function listEligibleSubjects(
  studentId: string
): Promise<SubjectRef[]> {
  const profile = await loadStudentProfile(studentId);
  if (!profile) return [];
  const values: unknown[] = [];
  const eligibility = subjectEligibilityWhere(profile, values);
  const result = await pool.query<SubjectRefRow>(
    `SELECT sub.id, sub.subject_code, sub.subject_name
     FROM subjects sub ${SUBJECT_ELIGIBILITY_JOINS}
     WHERE ${eligibility}
     ORDER BY sub.subject_code ASC`,
    values
  );
  return result.rows.map(toSubjectRef);
}

interface RosterStudent {
  studentId: string;
  studentName: string;
  registerNumber: string | null;
}

/**
 * Eligible roster for a subject: active students whose semester and
 * department match the subject (same model as class assignments).
 */
async function eligibleRoster(subjectId: string): Promise<RosterStudent[]> {
  const result = await pool.query<{
    id: string;
    full_name: string;
    register_number: string | null;
  }>(
    `SELECT u.id, u.full_name, u.register_number
     FROM users u
     JOIN subjects sub ON sub.id = $1
     JOIN departments d ON d.id = sub.department_id
     JOIN semesters sem ON sem.id = sub.semester_id
     WHERE u.role = 'student' AND u.is_active = TRUE
       AND u.semester = sem.semester_number
       AND (u.department_id = sub.department_id
            OR (u.department_id IS NULL
                AND LOWER(u.department) = LOWER(d.name)))
     ORDER BY u.full_name ASC`,
    [subjectId]
  );
  return result.rows.map((row) => ({
    studentId: row.id,
    studentName: row.full_name,
    registerNumber: row.register_number,
  }));
}

/* ------------------------------------------------------------------ */
/* Attendance                                                          */
/* ------------------------------------------------------------------ */

/** Today in Asia/Kolkata as YYYY-MM-DD (the college timezone). */
function todayInIndia(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function resolveAttendanceDate(value: unknown): string {
  if (value === undefined || value === null || value === "") {
    return todayInIndia();
  }
  if (!isValidDateOnlyString(value)) {
    throw new ValidationError("date must be a valid YYYY-MM-DD date");
  }
  return value;
}

export interface StaffAttendance {
  subject: SubjectRef;
  date: string;
  roster: Array<RosterStudent & { status: AttendanceStatus | null }>;
  summary: {
    present: number;
    absent: number;
    late: number;
    total: number;
    marked: number;
  };
}

export async function getStaffAttendance(
  userId: string,
  role: UserRole,
  subjectId: unknown,
  dateValue: unknown
): Promise<StaffAttendance> {
  const subject = await loadOwnSubject(userId, role, subjectId);
  const date = resolveAttendanceDate(dateValue);

  const [roster, marked] = await Promise.all([
    eligibleRoster(subject.id),
    pool.query<{ student_id: string; status: AttendanceStatus }>(
      `SELECT student_id, status FROM attendance_records
       WHERE subject_id = $1 AND date = $2::date`,
      [subject.id, date]
    ),
  ]);
  const statusByStudent = new Map(
    marked.rows.map((row) => [row.student_id, row.status])
  );
  const entries = roster.map((student) => ({
    ...student,
    status: statusByStudent.get(student.studentId) ?? null,
  }));
  return {
    subject,
    date,
    roster: entries,
    summary: summarizeAttendance(entries.map((entry) => entry.status)),
  };
}

export async function markStaffAttendance(
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<StaffAttendance> {
  const subject = await loadOwnSubject(userId, role, body.subjectId);
  const date = resolveAttendanceDate(body.date);
  const check = validateAttendanceRecords(body.records);
  if (!check.ok) {
    throw new ValidationError(check.error as string);
  }

  const roster = await eligibleRoster(subject.id);
  const eligible = new Set(roster.map((student) => student.studentId));
  const ineligible = check.records.filter(
    (record) => !eligible.has(record.studentId)
  );
  if (ineligible.length > 0) {
    throw new ValidationError(
      "records contains a student who is not eligible for this subject"
    );
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const record of check.records) {
      await client.query(
        `INSERT INTO attendance_records
           (subject_id, student_id, marked_by, date, status)
         VALUES ($1, $2, $3, $4::date, $5)
         ON CONFLICT (subject_id, student_id, date) DO UPDATE SET
           status = EXCLUDED.status,
           marked_by = EXCLUDED.marked_by,
           updated_at = NOW()`,
        [subject.id, record.studentId, userId, date, record.status]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  return getStaffAttendance(userId, role, subject.id, date);
}

export interface StudentAttendance {
  subjects: Array<{
    subjectId: string;
    subjectCode: string;
    subjectName: string;
    present: number;
    absent: number;
    late: number;
    total: number;
    percentage: number;
  }>;
  history: Array<{
    date: string;
    subjectCode: string;
    subjectName: string;
    status: AttendanceStatus;
  }>;
  overall: { percentage: number; total: number };
}

export async function getStudentAttendance(
  studentId: string
): Promise<StudentAttendance> {
  const profile = await loadStudentProfile(studentId);
  if (!profile) {
    return { subjects: [], history: [], overall: { percentage: 0, total: 0 } };
  }

  const values: unknown[] = [studentId];
  const eligibility = subjectEligibilityWhere(profile, values);
  const subjectsResult = await pool.query<{
    id: string;
    subject_code: string;
    subject_name: string;
    present: number;
    absent: number;
    late: number;
    total: number;
  }>(
    `SELECT sub.id, sub.subject_code, sub.subject_name,
       COUNT(ar.id) FILTER (WHERE ar.status = 'present')::int AS present,
       COUNT(ar.id) FILTER (WHERE ar.status = 'absent')::int AS absent,
       COUNT(ar.id) FILTER (WHERE ar.status = 'late')::int AS late,
       COUNT(ar.id)::int AS total
     FROM subjects sub ${SUBJECT_ELIGIBILITY_JOINS}
     LEFT JOIN attendance_records ar
       ON ar.subject_id = sub.id AND ar.student_id = $1
     WHERE ${eligibility}
     GROUP BY sub.id, sub.subject_code, sub.subject_name
     ORDER BY sub.subject_code ASC`,
    values
  );

  const subjects = subjectsResult.rows.map((row) => ({
    subjectId: row.id,
    subjectCode: row.subject_code,
    subjectName: row.subject_name,
    present: row.present,
    absent: row.absent,
    late: row.late,
    total: row.total,
    percentage: attendancePercentage(row),
  }));

  // History covers every mark recorded for this student (even if a
  // subject is no longer eligible after a semester change), newest
  // first, capped at the latest 500 entries.
  const historyResult = await pool.query<{
    date: string;
    subject_code: string;
    subject_name: string;
    status: AttendanceStatus;
  }>(
    `SELECT ar.date::text AS date, sub.subject_code, sub.subject_name,
            ar.status
     FROM attendance_records ar
     JOIN subjects sub ON sub.id = ar.subject_id
     WHERE ar.student_id = $1
     ORDER BY ar.date DESC, sub.subject_code ASC
     LIMIT 500`,
    [studentId]
  );

  const overallCounts = subjects.reduce(
    (acc, subject) => ({
      present: acc.present + subject.present,
      late: acc.late + subject.late,
      total: acc.total + subject.total,
    }),
    { present: 0, late: 0, total: 0 }
  );

  return {
    subjects,
    history: historyResult.rows.map((row) => ({
      date: row.date,
      subjectCode: row.subject_code,
      subjectName: row.subject_name,
      status: row.status,
    })),
    overall: {
      percentage: attendancePercentage(overallCounts),
      total: overallCounts.total,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Gradebook                                                           */
/* ------------------------------------------------------------------ */

/**
 * Grade sources:
 * - class assignments: published assignments for the subject;
 *   a score exists once a submission is graded/returned with marks.
 * - quizzes: staff-authored (created_by set), published/closed
 *   quizzes for the subject; score = best submitted attempt's score
 *   (correct-answer count), maxMarks = that attempt's
 *   total_questions. Student self-generated quizzes never count.
 * Totals count graded items only (ungraded columns/items are
 * excluded from total/maxTotal/percentage).
 */

export interface GradebookColumn {
  id: string;
  type: "assignment" | "quiz";
  title: string;
  maxMarks: number;
}

export interface StaffGradebook {
  subject: SubjectRef;
  columns: GradebookColumn[];
  rows: Array<
    RosterStudent & {
      scores: Record<string, number | null>;
      total: number;
      maxTotal: number;
      percentage: number;
    }
  >;
  classAverage: number;
}

interface ScoreRow {
  column_id: string;
  student_id: string;
  marks: string;
}

async function gradebookColumns(
  subjectId: string
): Promise<GradebookColumn[]> {
  const [assignments, quizzes] = await Promise.all([
    pool.query<{ id: string; title: string; max_marks: string }>(
      `SELECT id, title, max_marks FROM class_assignments
       WHERE subject_id = $1 AND status = 'published'
       ORDER BY deadline ASC, created_at ASC`,
      [subjectId]
    ),
    pool.query<{ id: string; title: string | null; question_count: number }>(
      `SELECT id, title, question_count FROM quizzes
       WHERE subject_id = $1 AND created_by IS NOT NULL
         AND status IN ('published', 'closed')
       ORDER BY COALESCE(start_at, created_at) ASC, created_at ASC`,
      [subjectId]
    ),
  ]);
  return [
    ...assignments.rows.map((row) => ({
      id: row.id,
      type: "assignment" as const,
      title: row.title,
      maxMarks: Number(row.max_marks),
    })),
    ...quizzes.rows.map((row) => ({
      id: row.id,
      type: "quiz" as const,
      title: row.title?.trim() || "Quiz",
      maxMarks: row.question_count,
    })),
  ];
}

async function gradebookScores(subjectId: string): Promise<ScoreRow[]> {
  const [assignments, quizzes] = await Promise.all([
    pool.query<ScoreRow>(
      `SELECT ca.id AS column_id, s.student_id, s.marks::text AS marks
       FROM class_assignment_submissions s
       JOIN class_assignments ca ON ca.id = s.assignment_id
       WHERE ca.subject_id = $1 AND ca.status = 'published'
         AND s.status IN ('graded', 'returned') AND s.marks IS NOT NULL`,
      [subjectId]
    ),
    pool.query<ScoreRow>(
      `SELECT column_id, student_id, marks::text AS marks FROM (
         SELECT DISTINCT ON (qa.quiz_id, qa.student_id)
           qa.quiz_id AS column_id, qa.student_id, qa.score AS marks
         FROM quiz_attempts qa
         JOIN quizzes q ON q.id = qa.quiz_id
         WHERE q.subject_id = $1 AND q.created_by IS NOT NULL
           AND q.status IN ('published', 'closed')
           AND qa.submitted_at IS NOT NULL AND qa.score IS NOT NULL
         ORDER BY qa.quiz_id, qa.student_id, qa.score DESC,
                  qa.submitted_at DESC
       ) best`,
      [subjectId]
    ),
  ]);
  return [...assignments.rows, ...quizzes.rows];
}

export async function getStaffGradebook(
  userId: string,
  role: UserRole,
  subjectId: unknown
): Promise<StaffGradebook> {
  const subject = await loadOwnSubject(userId, role, subjectId);
  const [columns, scores, roster] = await Promise.all([
    gradebookColumns(subject.id),
    gradebookScores(subject.id),
    eligibleRoster(subject.id),
  ]);

  const scoreByStudent = new Map<string, Map<string, number>>();
  for (const score of scores) {
    if (!scoreByStudent.has(score.student_id)) {
      scoreByStudent.set(score.student_id, new Map());
    }
    scoreByStudent.get(score.student_id)!.set(score.column_id, Number(score.marks));
  }

  // Eligible roster, plus anyone with a score who is no longer
  // eligible (e.g. semester changed) so no grade is hidden.
  const students = [...roster];
  const known = new Set(students.map((student) => student.studentId));
  const extraIds = [...scoreByStudent.keys()].filter((id) => !known.has(id));
  if (extraIds.length > 0) {
    const extra = await pool.query<{
      id: string;
      full_name: string;
      register_number: string | null;
    }>(
      `SELECT id, full_name, register_number FROM users
       WHERE id = ANY($1::uuid[]) ORDER BY full_name ASC`,
      [extraIds]
    );
    for (const row of extra.rows) {
      students.push({
        studentId: row.id,
        studentName: row.full_name,
        registerNumber: row.register_number,
      });
    }
  }

  const rows = students.map((student) => {
    const studentScores = scoreByStudent.get(student.studentId);
    const scoresRecord: Record<string, number | null> = {};
    const gradedItems: Array<{ marks: number; maxMarks: number }> = [];
    for (const column of columns) {
      const marks = studentScores?.get(column.id) ?? null;
      scoresRecord[column.id] = marks;
      if (marks !== null) {
        gradedItems.push({ marks, maxMarks: column.maxMarks });
      }
    }
    return { ...student, scores: scoresRecord, ...gradeTotals(gradedItems) };
  });

  return {
    subject,
    columns,
    rows,
    classAverage: classAveragePercentage(rows),
  };
}

export interface StudentGrades {
  subjects: Array<{
    subjectId: string;
    subjectCode: string;
    subjectName: string;
    items: Array<{
      id: string;
      type: "assignment" | "quiz";
      title: string;
      marks: number;
      maxMarks: number;
      gradedAt: string | null;
    }>;
    total: number;
    maxTotal: number;
    percentage: number;
  }>;
  overall: {
    total: number;
    maxTotal: number;
    percentage: number;
    gpa: number;
  };
}

export async function getStudentGrades(
  studentId: string
): Promise<StudentGrades> {
  const subjects = await listEligibleSubjects(studentId);
  if (subjects.length === 0) {
    return {
      subjects: [],
      overall: { total: 0, maxTotal: 0, percentage: 0, gpa: 0 },
    };
  }
  const subjectIds = subjects.map((subject) => subject.id);

  const [assignmentItems, quizItems] = await Promise.all([
    pool.query<{
      id: string;
      subject_id: string;
      title: string;
      marks: string;
      max_marks: string;
      graded_at: Date | string | null;
    }>(
      `SELECT ca.id, ca.subject_id, ca.title, s.marks::text AS marks,
              ca.max_marks::text AS max_marks, s.graded_at
       FROM class_assignment_submissions s
       JOIN class_assignments ca ON ca.id = s.assignment_id
       WHERE s.student_id = $1 AND ca.subject_id = ANY($2::uuid[])
         AND ca.status = 'published'
         AND s.status IN ('graded', 'returned') AND s.marks IS NOT NULL`,
      [studentId, subjectIds]
    ),
    pool.query<{
      id: string;
      subject_id: string;
      title: string | null;
      marks: number;
      max_marks: number;
      graded_at: Date | string | null;
    }>(
      `SELECT id, subject_id, title, marks, max_marks, graded_at FROM (
         SELECT DISTINCT ON (qa.quiz_id)
           q.id, q.subject_id, q.title, qa.score AS marks,
           qa.total_questions AS max_marks, qa.submitted_at AS graded_at
         FROM quiz_attempts qa
         JOIN quizzes q ON q.id = qa.quiz_id
         WHERE qa.student_id = $1 AND q.subject_id = ANY($2::uuid[])
           AND q.created_by IS NOT NULL
           AND q.status IN ('published', 'closed')
           AND qa.submitted_at IS NOT NULL AND qa.score IS NOT NULL
         ORDER BY qa.quiz_id, qa.score DESC, qa.submitted_at DESC
       ) best`,
      [studentId, subjectIds]
    ),
  ]);

  type Item = StudentGrades["subjects"][number]["items"][number];
  const itemsBySubject = new Map<string, Item[]>();
  const push = (subjectId: string, item: Item) => {
    if (!itemsBySubject.has(subjectId)) itemsBySubject.set(subjectId, []);
    itemsBySubject.get(subjectId)!.push(item);
  };
  for (const row of assignmentItems.rows) {
    push(row.subject_id, {
      id: row.id,
      type: "assignment",
      title: row.title,
      marks: Number(row.marks),
      maxMarks: Number(row.max_marks),
      gradedAt: row.graded_at ? toIso(row.graded_at) : null,
    });
  }
  for (const row of quizItems.rows) {
    push(row.subject_id, {
      id: row.id,
      type: "quiz",
      title: row.title?.trim() || "Quiz",
      marks: Number(row.marks),
      maxMarks: Number(row.max_marks),
      gradedAt: row.graded_at ? toIso(row.graded_at) : null,
    });
  }

  const subjectGrades = subjects.map((subject) => {
    const items = (itemsBySubject.get(subject.id) ?? []).sort((a, b) =>
      (b.gradedAt ?? "").localeCompare(a.gradedAt ?? "")
    );
    return {
      subjectId: subject.id,
      subjectCode: subject.code,
      subjectName: subject.name,
      items,
      ...gradeTotals(items),
    };
  });

  const overallTotals = gradeTotals(
    subjectGrades.flatMap((subject) => subject.items)
  );
  return {
    subjects: subjectGrades,
    overall: {
      ...overallTotals,
      gpa: gpaFromPercentage(overallTotals.percentage),
    },
  };
}

/* ------------------------------------------------------------------ */
/* Subject resources                                                   */
/* ------------------------------------------------------------------ */

export interface SubjectResource {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  staffName: string;
  title: string;
  description: string | null;
  resourceType: ResourceType;
  url: string | null;
  fileName: string | null;
  fileSize: number | null;
  createdAt: string;
}

interface ResourceRow {
  id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  staff_id: string;
  staff_name: string;
  title: string;
  description: string | null;
  resource_type: ResourceType;
  url: string | null;
  stored_file_name: string | null;
  file_name: string | null;
  mime_type: string | null;
  file_size: string | null;
  created_at: Date | string;
}

const RESOURCE_COLUMNS = `r.id, r.subject_id, sub.subject_code,
  sub.subject_name, r.staff_id, u.full_name AS staff_name, r.title,
  r.description, r.resource_type, r.url, r.stored_file_name,
  r.file_name, r.mime_type, r.file_size, r.created_at`;

const RESOURCE_FROM = `FROM subject_resources r
  JOIN subjects sub ON sub.id = r.subject_id
  JOIN users u ON u.id = r.staff_id`;

function toResource(row: ResourceRow): SubjectResource {
  return {
    id: row.id,
    subjectId: row.subject_id,
    subjectCode: row.subject_code,
    subjectName: row.subject_name,
    staffName: row.staff_name,
    title: row.title,
    description: row.description,
    resourceType: row.resource_type,
    url: row.url,
    fileName: row.file_name,
    fileSize: row.file_size === null ? null : Number(row.file_size),
    createdAt: toIso(row.created_at),
  };
}

async function loadResourceRow(
  resourceId: string
): Promise<ResourceRow | null> {
  const result = await pool.query<ResourceRow>(
    `SELECT ${RESOURCE_COLUMNS} ${RESOURCE_FROM} WHERE r.id = $1`,
    [resourceId]
  );
  return result.rows[0] ?? null;
}

function validateTitle(value: unknown, label = "title"): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new ValidationError(`${label} is required`);
  }
  if (value.trim().length > 255) {
    throw new ValidationError(`${label} must be 255 characters or less`);
  }
  return value.trim();
}

function validateOptionalText(
  value: unknown,
  label: string,
  maxLength: number
): string | null {
  if (value === undefined || value === null || value === "") return null;
  if (typeof value !== "string") {
    throw new ValidationError(`${label} must be a string`);
  }
  const trimmed = value.trim() || null;
  if (trimmed && trimmed.length > maxLength) {
    throw new ValidationError(
      `${label} must be ${maxLength} characters or less`
    );
  }
  return trimmed;
}

export interface ResourceFileInput {
  originalName: string;
  storedFileName: string;
  mimeType: string;
  fileSize: number;
}

export async function createResource(
  userId: string,
  role: UserRole,
  body: Record<string, unknown>,
  file: ResourceFileInput | null
): Promise<SubjectResource> {
  const subject = await loadOwnSubject(userId, role, body.subjectId);
  const title = validateTitle(body.title);
  const description = validateOptionalText(body.description, "description", 5000);

  let resourceType: ResourceType;
  let url: string | null = null;
  if (file) {
    if (body.url !== undefined && body.url !== null && body.url !== "") {
      throw new ValidationError("Send either a file or a url, not both");
    }
    const check = validateResourceFile({
      fileName: file.originalName,
      mimeType: file.mimeType,
      fileSize: file.fileSize,
    });
    if (!check.ok || !check.resourceType) {
      throw new ValidationError(check.error as string);
    }
    resourceType = check.resourceType;
  } else {
    const link = validateResourceLink(body.url);
    if (!link.ok) {
      throw new ValidationError(
        "A file upload or a valid http(s) url is required"
      );
    }
    resourceType = "link";
    url = link.url;
  }

  const result = await pool.query<{ id: string }>(
    `INSERT INTO subject_resources
       (subject_id, staff_id, title, description, resource_type, url,
        stored_file_name, file_name, mime_type, file_size)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
     RETURNING id`,
    [
      subject.id,
      userId,
      title,
      description,
      resourceType,
      url,
      file?.storedFileName ?? null,
      file ? file.originalName.slice(0, 500) : null,
      file?.mimeType ?? null,
      file?.fileSize ?? null,
    ]
  );
  const row = await loadResourceRow(result.rows[0].id);
  if (!row) throw new Error("Failed to load created resource");
  return toResource(row);
}

export async function listStaffResources(
  userId: string,
  role: UserRole,
  subjectId: unknown
): Promise<SubjectResource[]> {
  const values: unknown[] = [];
  const conditions: string[] = [ownSubjectWhere(userId, role, values)];
  if (subjectId !== undefined && subjectId !== null && subjectId !== "") {
    const subject = await loadOwnSubject(userId, role, subjectId);
    values.push(subject.id);
    conditions.push(`r.subject_id = $${values.length}`);
  }
  const result = await pool.query<ResourceRow>(
    `SELECT ${RESOURCE_COLUMNS} ${RESOURCE_FROM}
     WHERE ${conditions.join(" AND ")}
     ORDER BY r.created_at DESC`,
    values
  );
  return result.rows.map(toResource);
}

export async function listStudentResources(
  studentId: string,
  subjectId: unknown
): Promise<SubjectResource[]> {
  const profile = await loadStudentProfile(studentId);
  if (!profile) return [];
  const values: unknown[] = [];
  const conditions: string[] = [subjectEligibilityWhere(profile, values)];
  if (subjectId !== undefined && subjectId !== null && subjectId !== "") {
    const subject = await assertStudentSubject(studentId, subjectId);
    values.push(subject.id);
    conditions.push(`r.subject_id = $${values.length}`);
  }
  const result = await pool.query<ResourceRow>(
    `SELECT ${RESOURCE_COLUMNS} ${RESOURCE_FROM}
     ${SUBJECT_ELIGIBILITY_JOINS}
     WHERE ${conditions.join(" AND ")}
     ORDER BY r.created_at DESC`,
    values
  );
  return result.rows.map(toResource);
}

/** Delete own resource (creator, or admin). Non-owners get a 404. */
export async function deleteResource(
  resourceId: string,
  userId: string,
  role: UserRole
): Promise<void> {
  const row = await loadResourceRow(resourceId);
  if (!row || (role !== "admin" && row.staff_id !== userId)) {
    throw new NotFoundError("Resource not found");
  }
  await pool.query(`DELETE FROM subject_resources WHERE id = $1`, [
    resourceId,
  ]);
  if (row.stored_file_name) {
    await deleteStoredFileByKey(row.stored_file_name).catch(() => undefined);
  }
}

export interface ResourceFileInfo {
  storedFileName: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

function resourceFileInfo(row: ResourceRow): ResourceFileInfo {
  if (row.resource_type === "link" || !row.stored_file_name) {
    throw new ValidationError(
      `This resource is a link, not a file: ${row.url ?? ""}`.trim()
    );
  }
  return {
    storedFileName: row.stored_file_name,
    fileName: row.file_name as string,
    mimeType: row.mime_type as string,
    fileSize: Number(row.file_size),
  };
}

/** Staff assigned to the resource's subject (or admin) may download. */
export async function getResourceFileForStaff(
  resourceId: string,
  userId: string,
  role: UserRole
): Promise<ResourceFileInfo> {
  const row = await loadResourceRow(resourceId);
  if (!row) throw new NotFoundError("Resource not found");
  // 404 when not assigned to that subject (admin passes).
  await loadOwnSubject(userId, role, row.subject_id).catch((error) => {
    if (error instanceof NotFoundError) {
      throw new NotFoundError("Resource not found");
    }
    throw error;
  });
  return resourceFileInfo(row);
}

export async function getResourceFileForStudent(
  resourceId: string,
  studentId: string
): Promise<ResourceFileInfo> {
  const row = await loadResourceRow(resourceId);
  if (!row) throw new NotFoundError("Resource not found");
  await assertStudentSubject(studentId, row.subject_id).catch((error) => {
    if (error instanceof NotFoundError) {
      throw new NotFoundError("Resource not found");
    }
    throw error;
  });
  return resourceFileInfo(row);
}

/* ------------------------------------------------------------------ */
/* Discussions                                                         */
/* ------------------------------------------------------------------ */

export interface DiscussionThread {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  title: string;
  body: string;
  isPinned: boolean;
  isLocked: boolean;
  replyCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface DiscussionReply {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  body: string;
  createdAt: string;
}

interface ThreadRow {
  id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  author_id: string;
  author_name: string;
  author_role: UserRole;
  title: string;
  body: string;
  is_pinned: boolean;
  is_locked: boolean;
  reply_count: number;
  created_at: Date | string;
  updated_at: Date | string;
}

const THREAD_COLUMNS = `t.id, t.subject_id, sub.subject_code,
  sub.subject_name, t.author_id, u.full_name AS author_name,
  t.author_role, t.title, t.body, t.is_pinned, t.is_locked,
  (SELECT COUNT(*) FROM discussion_replies dr
    WHERE dr.thread_id = t.id)::int AS reply_count,
  t.created_at, t.updated_at`;

const THREAD_FROM = `FROM discussion_threads t
  JOIN subjects sub ON sub.id = t.subject_id
  JOIN users u ON u.id = t.author_id`;

function toThread(row: ThreadRow): DiscussionThread {
  return {
    id: row.id,
    subjectId: row.subject_id,
    subjectCode: row.subject_code,
    subjectName: row.subject_name,
    authorId: row.author_id,
    authorName: row.author_name,
    authorRole: row.author_role,
    title: row.title,
    body: row.body,
    isPinned: row.is_pinned,
    isLocked: row.is_locked,
    replyCount: row.reply_count,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

async function loadThreadRow(
  threadId: string
): Promise<ThreadRow | null> {
  const result = await pool.query<ThreadRow>(
    `SELECT ${THREAD_COLUMNS} ${THREAD_FROM} WHERE t.id = $1`,
    [threadId]
  );
  return result.rows[0] ?? null;
}

export type DiscussionActorKind = "staff" | "student";

/**
 * Load a thread the actor may see: staff must be assigned to its
 * subject (admin any), students must be eligible for it. Else 404.
 */
async function loadVisibleThread(
  threadId: string,
  userId: string,
  role: UserRole,
  kind: DiscussionActorKind
): Promise<DiscussionThread> {
  const row = await loadThreadRow(threadId);
  if (!row) throw new NotFoundError("Discussion not found");
  try {
    if (kind === "staff") {
      await loadOwnSubject(userId, role, row.subject_id);
    } else {
      await assertStudentSubject(userId, row.subject_id);
    }
  } catch (error) {
    if (error instanceof NotFoundError) {
      throw new NotFoundError("Discussion not found");
    }
    throw error;
  }
  return toThread(row);
}

function validateDiscussionBody(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) {
    throw new ValidationError("body is required");
  }
  if (value.trim().length > 5000) {
    throw new ValidationError("body must be 5000 characters or less");
  }
  return value.trim();
}

export async function listDiscussions(
  userId: string,
  role: UserRole,
  kind: DiscussionActorKind,
  subjectId: unknown
): Promise<DiscussionThread[]> {
  const values: unknown[] = [];
  const conditions: string[] = [];
  let joins = "";
  if (kind === "staff") {
    conditions.push(ownSubjectWhere(userId, role, values));
    if (subjectId !== undefined && subjectId !== null && subjectId !== "") {
      const subject = await loadOwnSubject(userId, role, subjectId);
      values.push(subject.id);
      conditions.push(`t.subject_id = $${values.length}`);
    }
  } else {
    const profile = await loadStudentProfile(userId);
    if (!profile) return [];
    joins = SUBJECT_ELIGIBILITY_JOINS;
    conditions.push(subjectEligibilityWhere(profile, values));
    if (subjectId !== undefined && subjectId !== null && subjectId !== "") {
      const subject = await assertStudentSubject(userId, subjectId);
      values.push(subject.id);
      conditions.push(`t.subject_id = $${values.length}`);
    }
  }
  const result = await pool.query<ThreadRow>(
    `SELECT ${THREAD_COLUMNS} ${THREAD_FROM} ${joins}
     WHERE ${conditions.join(" AND ")}
     ORDER BY t.is_pinned DESC, t.updated_at DESC, t.created_at DESC`,
    values
  );
  return result.rows.map(toThread);
}

export async function createDiscussion(
  userId: string,
  role: UserRole,
  kind: DiscussionActorKind,
  body: Record<string, unknown>
): Promise<DiscussionThread> {
  const subject =
    kind === "staff"
      ? await loadOwnSubject(userId, role, body.subjectId)
      : await assertStudentSubject(userId, body.subjectId);
  const title = validateTitle(body.title);
  const text = validateDiscussionBody(body.body);

  // NOTE: no notifications for new threads/replies in this phase
  // (optional per contract; add via notifications.service later).
  const result = await pool.query<{ id: string }>(
    `INSERT INTO discussion_threads
       (subject_id, author_id, author_role, title, body)
     VALUES ($1, $2, $3, $4, $5)
     RETURNING id`,
    [subject.id, userId, role, title, text]
  );
  const row = await loadThreadRow(result.rows[0].id);
  if (!row) throw new Error("Failed to load created discussion");
  return toThread(row);
}

export async function getDiscussion(
  threadId: string,
  userId: string,
  role: UserRole,
  kind: DiscussionActorKind
): Promise<{ thread: DiscussionThread; replies: DiscussionReply[] }> {
  const thread = await loadVisibleThread(threadId, userId, role, kind);
  const result = await pool.query<{
    id: string;
    author_id: string;
    author_name: string;
    author_role: UserRole;
    body: string;
    created_at: Date | string;
  }>(
    `SELECT dr.id, dr.author_id, u.full_name AS author_name,
            dr.author_role, dr.body, dr.created_at
     FROM discussion_replies dr
     JOIN users u ON u.id = dr.author_id
     WHERE dr.thread_id = $1
     ORDER BY dr.created_at ASC`,
    [threadId]
  );
  return {
    thread,
    replies: result.rows.map((row) => ({
      id: row.id,
      authorId: row.author_id,
      authorName: row.author_name,
      authorRole: row.author_role,
      body: row.body,
      createdAt: toIso(row.created_at),
    })),
  };
}

export async function replyToDiscussion(
  threadId: string,
  userId: string,
  role: UserRole,
  kind: DiscussionActorKind,
  body: Record<string, unknown>
): Promise<DiscussionReply> {
  const thread = await loadVisibleThread(threadId, userId, role, kind);
  // Locked threads reject student replies; staff (moderators) may
  // still reply, e.g. to post a closing answer.
  if (thread.isLocked && kind === "student") {
    throw new ValidationError("This discussion is locked");
  }
  const text = validateDiscussionBody(body.body);
  const result = await pool.query<{
    id: string;
    author_id: string;
    author_name: string;
    author_role: UserRole;
    body: string;
    created_at: Date | string;
  }>(
    `INSERT INTO discussion_replies (thread_id, author_id, author_role, body)
     VALUES ($1, $2, $3, $4)
     RETURNING id, author_id, author_role, body, created_at,
       '' AS author_name`,
    [threadId, userId, role, text]
  );
  const author = await pool.query<{ full_name: string }>(
    `SELECT full_name FROM users WHERE id = $1`,
    [userId]
  );
  result.rows[0].author_name = author.rows[0]?.full_name ?? "";
  await pool.query(
    `UPDATE discussion_threads SET updated_at = NOW() WHERE id = $1`,
    [threadId]
  );
  const row = result.rows[0];
  return {
    id: row.id,
    authorId: row.author_id,
    authorName: row.author_name,
    authorRole: row.author_role,
    body: row.body,
    createdAt: toIso(row.created_at),
  };
}

/** Pin/lock: staff assigned to the thread's subject (or admin). */
export async function updateDiscussion(
  threadId: string,
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<DiscussionThread> {
  await loadVisibleThread(threadId, userId, role, "staff");
  const sets: string[] = [];
  const values: unknown[] = [];
  if (body.isPinned !== undefined) {
    if (typeof body.isPinned !== "boolean") {
      throw new ValidationError("isPinned must be a boolean");
    }
    values.push(body.isPinned);
    sets.push(`is_pinned = $${values.length}`);
  }
  if (body.isLocked !== undefined) {
    if (typeof body.isLocked !== "boolean") {
      throw new ValidationError("isLocked must be a boolean");
    }
    values.push(body.isLocked);
    sets.push(`is_locked = $${values.length}`);
  }
  if (sets.length === 0) {
    throw new ValidationError("Provide isPinned and/or isLocked");
  }
  values.push(threadId);
  await pool.query(
    `UPDATE discussion_threads SET ${sets.join(", ")}, updated_at = NOW()
     WHERE id = $${values.length}`,
    values
  );
  const row = await loadThreadRow(threadId);
  if (!row) throw new NotFoundError("Discussion not found");
  return toThread(row);
}

/**
 * Delete a thread: its author, or staff assigned to its subject
 * (moderation). Replies cascade.
 */
export async function deleteDiscussion(
  threadId: string,
  userId: string,
  role: UserRole,
  kind: DiscussionActorKind
): Promise<void> {
  const thread = await loadVisibleThread(threadId, userId, role, kind);
  if (thread.authorId !== userId && kind !== "staff") {
    throw new NotFoundError("Discussion not found");
  }
  await pool.query(`DELETE FROM discussion_threads WHERE id = $1`, [
    threadId,
  ]);
}

/** Delete a reply: its author, or staff assigned to the subject. */
export async function deleteDiscussionReply(
  threadId: string,
  replyId: string,
  userId: string,
  role: UserRole,
  kind: DiscussionActorKind
): Promise<void> {
  await loadVisibleThread(threadId, userId, role, kind);
  const result = await pool.query<{ author_id: string }>(
    `SELECT author_id FROM discussion_replies
     WHERE id = $1 AND thread_id = $2`,
    [replyId, threadId]
  );
  const row = result.rows[0];
  if (!row || (row.author_id !== userId && kind !== "staff")) {
    throw new NotFoundError("Reply not found");
  }
  await pool.query(`DELETE FROM discussion_replies WHERE id = $1`, [replyId]);
}
