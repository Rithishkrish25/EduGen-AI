import { pool } from "../config/database";
import { UserRole } from "../types";
import {
  NotFoundError,
  ValidationError,
} from "../utils/errors";
import { isUuid } from "../utils/validation";
import {
  AllowedFileType,
  ClassAssignmentStatus,
  DerivedStudentStatus,
  SubmissionStatus,
  deriveStudentAssignmentStatus,
  evaluateSubmissionTiming,
  gradedStatusFor,
  isClassAssignmentStatus,
  normalizeAllowedTypes,
  validateGrade,
  validateSubmissionFile,
} from "../utils/classAssignment";
import { isSha256Hex } from "../utils/canvasBundle";
import {
  RubricCriterion,
  RubricScore,
  normalizeRubric,
  normalizeRubricScores,
  validateRubric,
  validateRubricScores,
} from "../utils/phase2Lms";
import { ensureStaffOrAdminSubjectAccess } from "./academicContent.service";
import { findUserById } from "./auth.service";
import { notifyUser, notifyUsers } from "./notifications.service";
import { deleteStoredFileByKey } from "./storage.service";
import { getSubjectRawById } from "./subject.service";

/**
 * Canvas-style class assignments (database/023_class_assignments.sql).
 *
 * Eligibility model (no enrollment table exists in this app): a
 * student belongs to a subject when the subject is active, in the
 * current academic year, its semester_number equals users.semester,
 * and the department matches — users.department_id when set
 * (migration 010), otherwise the legacy free-text users.department
 * name comparison. This mirrors subject.service
 * listSubjectsForStudent / getSubjectForStudent; the roster query
 * mirrors assignmentGeneration.listEnrollableStudents.
 *
 * Staff ownership: a staff member only sees/edits assignments they
 * created, and can only create for subjects they are actively
 * assigned to (staff_subject_assignments). Admins may access all,
 * consistent with the other /api/staff routers.
 */

export {
  ALLOWED_FILE_TYPES,
  MAX_SUBMISSION_FILE_SIZE_BYTES,
  detectSubmissionFileType,
  evaluateSubmissionTiming,
  isLateSubmission,
  normalizeAllowedTypes,
  validateGrade,
  validateSubmissionFile,
  deriveStudentAssignmentStatus,
} from "../utils/classAssignment";
export type { RubricCriterion, RubricScore } from "../utils/phase2Lms";
export type {
  AllowedFileType,
  ClassAssignmentStatus,
  DerivedStudentStatus,
  SubmissionStatus,
} from "../utils/classAssignment";

/* ------------------------------------------------------------------ */
/* Shapes                                                              */
/* ------------------------------------------------------------------ */

export interface ClassAssignment {
  id: string;
  staffId: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  title: string;
  instructions: string | null;
  deadline: string;
  maxMarks: number;
  allowedTypes: AllowedFileType[];
  allowLate: boolean;
  /** Grading rubric (migration 025); [] when none. */
  rubric: RubricCriterion[];
  status: ClassAssignmentStatus;
  createdAt: string;
  updatedAt: string;
}

export interface ClassAssignmentSubmission {
  id: string;
  assignmentId: string;
  studentId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  submittedAt: string;
  isLate: boolean;
  status: SubmissionStatus;
  marks: number | null;
  feedback: string | null;
  /** Per-criterion scores when graded with a rubric; [] otherwise. */
  rubricScores: RubricScore[];
  gradedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AssignmentRow {
  id: string;
  staff_id: string;
  subject_id: string;
  subject_code: string;
  subject_name: string;
  title: string;
  instructions: string | null;
  deadline: Date | string;
  max_marks: string;
  allowed_types: AllowedFileType[];
  allow_late: boolean;
  rubric: unknown;
  status: ClassAssignmentStatus;
  created_at: Date | string;
  updated_at: Date | string;
}

interface SubmissionRow {
  id: string;
  file_hash?: string | null;
  assignment_id: string;
  student_id: string;
  file_name: string;
  stored_file_name: string;
  mime_type: string;
  file_size: string;
  submitted_at: Date | string;
  is_late: boolean;
  status: SubmissionStatus;
  marks: string | null;
  feedback: string | null;
  rubric_scores?: unknown;
  graded_at: Date | string | null;
  created_at: Date | string;
  updated_at: Date | string;
}

const ASSIGNMENT_COLUMNS = `ca.id, ca.staff_id, ca.subject_id,
  sub.subject_code, sub.subject_name, ca.title, ca.instructions,
  ca.deadline, ca.max_marks, ca.allowed_types, ca.allow_late, ca.rubric,
  ca.status, ca.created_at, ca.updated_at`;

const ASSIGNMENT_FROM = `FROM class_assignments ca
  JOIN subjects sub ON sub.id = ca.subject_id`;

const SUBMISSION_COLUMNS = `id, assignment_id, student_id, file_name,
  stored_file_name, mime_type, file_size, file_hash, submitted_at, is_late,
  status, marks, feedback, rubric_scores, graded_at, created_at, updated_at`;

function toIso(value: Date | string): string {
  return new Date(value).toISOString();
}

function toAssignment(row: AssignmentRow): ClassAssignment {
  return {
    id: row.id,
    staffId: row.staff_id,
    subjectId: row.subject_id,
    subjectCode: row.subject_code,
    subjectName: row.subject_name,
    title: row.title,
    instructions: row.instructions,
    deadline: toIso(row.deadline),
    maxMarks: Number(row.max_marks),
    allowedTypes: row.allowed_types,
    allowLate: row.allow_late,
    rubric: normalizeRubric(row.rubric),
    status: row.status,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toSubmission(row: SubmissionRow): ClassAssignmentSubmission {
  return {
    id: row.id,
    assignmentId: row.assignment_id,
    studentId: row.student_id,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    submittedAt: toIso(row.submitted_at),
    isLate: row.is_late,
    status: row.status,
    marks: row.marks === null ? null : Number(row.marks),
    feedback: row.feedback,
    rubricScores: normalizeRubricScores(row.rubric_scores),
    gradedAt: row.graded_at ? toIso(row.graded_at) : null,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

/* ------------------------------------------------------------------ */
/* Notifications — existing helpers already never throw; belt & braces */
/* ------------------------------------------------------------------ */

async function safeNotify(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    console.error("[class-assignments] notification failed:", error);
  }
}

/** Active students matching a subject's department + semester. */
export async function eligibleStudentIds(subjectId: string): Promise<string[]> {
  const result = await pool.query<{ id: string }>(
    `SELECT u.id
     FROM users u
     JOIN subjects sub ON sub.id = $1
     JOIN departments d ON d.id = sub.department_id
     JOIN semesters sem ON sem.id = sub.semester_id
     WHERE u.role = 'student' AND u.is_active = TRUE
       AND u.semester = sem.semester_number
       AND (u.department_id = sub.department_id
            OR (u.department_id IS NULL
                AND LOWER(u.department) = LOWER(d.name)))`,
    [subjectId]
  );
  return result.rows.map((row) => row.id);
}

async function notifyPublished(assignment: ClassAssignment): Promise<void> {
  await safeNotify(async () => {
    const studentIds = await eligibleStudentIds(assignment.subjectId);
    await notifyUsers(studentIds, {
      type: "general",
      title: `New assignment: ${assignment.title}`,
      body: `${assignment.subjectCode} - ${assignment.subjectName}. Due ${assignment.deadline}.`,
      link: `/student/class-assignments/${assignment.id}`,
    });
  });
}

/* ------------------------------------------------------------------ */
/* Input validation                                                    */
/* ------------------------------------------------------------------ */

interface ValidatedAssignmentInput {
  title?: string;
  instructions?: string | null;
  deadline?: string;
  maxMarks?: number;
  allowedTypes?: AllowedFileType[];
  allowLate?: boolean;
  status?: ClassAssignmentStatus;
  /** null clears the rubric; undefined leaves it unchanged (update). */
  rubric?: RubricCriterion[] | null;
}

function validateAssignmentInput(
  body: Record<string, unknown>,
  partial: boolean,
  existing?: ClassAssignment
): ValidatedAssignmentInput {
  const input: ValidatedAssignmentInput = {};
  const has = (key: string) => body[key] !== undefined;

  if (!partial || has("title")) {
    if (typeof body.title !== "string" || !body.title.trim()) {
      throw new ValidationError("title is required");
    }
    if (body.title.trim().length > 255) {
      throw new ValidationError("title must be 255 characters or less");
    }
    input.title = body.title.trim();
  }

  if (has("instructions")) {
    if (body.instructions !== null && typeof body.instructions !== "string") {
      throw new ValidationError("instructions must be a string");
    }
    const instructions =
      typeof body.instructions === "string"
        ? body.instructions.trim() || null
        : null;
    if (instructions && instructions.length > 10000) {
      throw new ValidationError("instructions must be 10000 characters or less");
    }
    input.instructions = instructions;
  } else if (!partial) {
    input.instructions = null;
  }

  if (!partial || has("deadline")) {
    if (typeof body.deadline !== "string" || !body.deadline.trim()) {
      throw new ValidationError("deadline is required");
    }
    const parsed = new Date(body.deadline);
    if (Number.isNaN(parsed.getTime())) {
      throw new ValidationError("deadline must be a valid date/time");
    }
    input.deadline = parsed.toISOString();
  }

  if (!partial || has("maxMarks")) {
    if (
      typeof body.maxMarks !== "number" ||
      !Number.isFinite(body.maxMarks) ||
      body.maxMarks <= 0 ||
      body.maxMarks > 10000
    ) {
      throw new ValidationError("maxMarks must be a number greater than 0");
    }
    input.maxMarks = body.maxMarks;
  }

  if (!partial || has("allowedTypes")) {
    const allowedTypes = normalizeAllowedTypes(body.allowedTypes);
    if (!allowedTypes) {
      throw new ValidationError(
        "allowedTypes must be a non-empty array containing only pdf, ppt, image"
      );
    }
    input.allowedTypes = allowedTypes;
  }

  if (has("allowLate")) {
    if (typeof body.allowLate !== "boolean") {
      throw new ValidationError("allowLate must be a boolean");
    }
    input.allowLate = body.allowLate;
  } else if (!partial) {
    input.allowLate = false;
  }

  if (has("status")) {
    if (!isClassAssignmentStatus(body.status)) {
      throw new ValidationError("status must be draft or published");
    }
    input.status = body.status;
  } else if (!partial) {
    input.status = "draft";
  }

  // Rubric (migration 025): optional; when provided its points must
  // sum exactly to the effective maxMarks. null / [] clears it.
  const effectiveMaxMarks = input.maxMarks ?? existing?.maxMarks;
  if (has("rubric")) {
    if (
      body.rubric === null ||
      (Array.isArray(body.rubric) && body.rubric.length === 0)
    ) {
      input.rubric = null;
    } else {
      if (effectiveMaxMarks === undefined) {
        throw new ValidationError("maxMarks is required with a rubric");
      }
      const check = validateRubric(body.rubric, effectiveMaxMarks);
      if (!check.ok) {
        throw new ValidationError(check.error as string);
      }
      input.rubric = check.rubric;
    }
  } else if (!partial) {
    input.rubric = null;
  } else if (
    input.maxMarks !== undefined &&
    existing &&
    existing.rubric.length > 0 &&
    Math.abs(
      existing.rubric.reduce((sum, item) => sum + item.points, 0) -
        input.maxMarks
    ) > 1e-9
  ) {
    throw new ValidationError(
      "This assignment has a rubric summing to the old maxMarks; " +
        "send an updated rubric (or rubric: null to clear it) with the new maxMarks"
    );
  }

  return input;
}

/* ------------------------------------------------------------------ */
/* Staff                                                               */
/* ------------------------------------------------------------------ */

async function loadAssignmentRow(
  assignmentId: string
): Promise<AssignmentRow | null> {
  const result = await pool.query<AssignmentRow>(
    `SELECT ${ASSIGNMENT_COLUMNS} ${ASSIGNMENT_FROM} WHERE ca.id = $1`,
    [assignmentId]
  );
  return result.rows[0] ?? null;
}

/** Own assignment (or any, for admin). Non-owners get a 404. */
export async function loadStaffAssignment(
  assignmentId: string,
  userId: string,
  role: UserRole
): Promise<ClassAssignment> {
  const row = await loadAssignmentRow(assignmentId);
  if (!row || (role !== "admin" && row.staff_id !== userId)) {
    throw new NotFoundError("Assignment not found");
  }
  return toAssignment(row);
}

export async function createClassAssignment(
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<ClassAssignment> {
  if (!isUuid(body.subjectId)) {
    throw new ValidationError("Invalid subjectId");
  }
  const subject = await getSubjectRawById(body.subjectId);
  if (!subject) {
    throw new NotFoundError("Subject not found");
  }
  await ensureStaffOrAdminSubjectAccess(role, userId, body.subjectId);

  const input = validateAssignmentInput(body, false);
  const result = await pool.query<{ id: string }>(
    `INSERT INTO class_assignments
       (staff_id, subject_id, title, instructions, deadline, max_marks,
        allowed_types, allow_late, status, published_at, rubric)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9,
             CASE WHEN $9 = 'published' THEN NOW() ELSE NULL END,
             $10::jsonb)
     RETURNING id`,
    [
      userId,
      body.subjectId,
      input.title,
      input.instructions,
      input.deadline,
      input.maxMarks,
      input.allowedTypes,
      input.allowLate,
      input.status,
      input.rubric ? JSON.stringify(input.rubric) : null,
    ]
  );

  const created = await loadStaffAssignment(result.rows[0].id, userId, role);
  if (created.status === "published") {
    await notifyPublished(created);
  }
  return created;
}

export interface StaffClassAssignmentListItem extends ClassAssignment {
  submittedCount: number;
  totalStudents: number;
}

export async function listStaffClassAssignments(
  userId: string,
  role: UserRole
): Promise<StaffClassAssignmentListItem[]> {
  const result = await pool.query<
    AssignmentRow & { submitted_count: number; total_students: number }
  >(
    `SELECT ${ASSIGNMENT_COLUMNS},
       (SELECT COUNT(*) FROM class_assignment_submissions s
         WHERE s.assignment_id = ca.id)::int AS submitted_count,
       (SELECT COUNT(*) FROM users u
          JOIN departments d ON d.id = sub.department_id
          JOIN semesters sem ON sem.id = sub.semester_id
         WHERE u.role = 'student' AND u.is_active = TRUE
           AND u.semester = sem.semester_number
           AND (u.department_id = sub.department_id
                OR (u.department_id IS NULL
                    AND LOWER(u.department) = LOWER(d.name))))::int
         AS total_students
     ${ASSIGNMENT_FROM}
     WHERE ($2::boolean = TRUE OR ca.staff_id = $1)
     ORDER BY ca.deadline ASC, ca.created_at DESC`,
    [userId, role === "admin"]
  );
  return result.rows.map((row) => ({
    ...toAssignment(row),
    submittedCount: row.submitted_count,
    totalStudents: row.total_students,
  }));
}

export interface RosterEntry {
  studentId: string;
  fullName: string;
  registerNumber: string | null;
  email: string;
  submitted: boolean;
  /** Comments in this student's private thread for the assignment. */
  commentCount: number;
  /** Another student's submission looks identical (hash, else name+size). */
  possibleDuplicate: boolean;
  submission: {
    id: string;
    fileName: string;
    mimeType: string;
    fileSize: number;
    submittedAt: string;
    isLate: boolean;
    status: SubmissionStatus;
    marks: number | null;
    feedback: string | null;
    rubricScores: RubricScore[];
    possibleDuplicate: boolean;
  } | null;
}

export interface StaffClassAssignmentDetail {
  assignment: ClassAssignment;
  roster: RosterEntry[];
  summary: {
    total: number;
    submitted: number;
    notSubmitted: number;
    late: number;
    graded: number;
  };
}

export async function getStaffClassAssignmentDetail(
  assignmentId: string,
  userId: string,
  role: UserRole
): Promise<StaffClassAssignmentDetail> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);

  // Eligible students, plus anyone who already submitted (e.g. their
  // semester changed after submitting) so no submission is hidden.
  const result = await pool.query<{
    student_id: string;
    full_name: string;
    register_number: string | null;
    email: string;
    submission_id: string | null;
    file_name: string | null;
    mime_type: string | null;
    file_size: string | null;
    submitted_at: Date | string | null;
    is_late: boolean | null;
    submission_status: SubmissionStatus | null;
    marks: string | null;
    feedback: string | null;
    rubric_scores: unknown;
    comment_count: number;
    possible_duplicate: boolean;
  }>(
    `SELECT u.id AS student_id, u.full_name, u.register_number, u.email,
       s.id AS submission_id, s.file_name, s.mime_type, s.file_size,
       s.submitted_at, s.is_late, s.status AS submission_status,
       s.marks, s.feedback, s.rubric_scores,
       (SELECT COUNT(*) FROM class_assignment_comments c
         WHERE c.assignment_id = $1 AND c.student_id = u.id)::int
         AS comment_count,
       (s.id IS NOT NULL AND EXISTS (
         SELECT 1 FROM class_assignment_submissions s2
         WHERE s2.assignment_id = s.assignment_id
           AND s2.student_id <> s.student_id
           AND ((s.file_hash IS NOT NULL AND s2.file_hash IS NOT NULL
                 AND s2.file_hash = s.file_hash)
                OR ((s.file_hash IS NULL OR s2.file_hash IS NULL)
                    AND s2.file_name = s.file_name
                    AND s2.file_size = s.file_size))
       )) AS possible_duplicate
     FROM users u
     JOIN subjects sub ON sub.id = $2
     JOIN departments d ON d.id = sub.department_id
     JOIN semesters sem ON sem.id = sub.semester_id
     LEFT JOIN class_assignment_submissions s
       ON s.assignment_id = $1 AND s.student_id = u.id
     WHERE u.role = 'student'
       AND (
         (u.is_active = TRUE
          AND u.semester = sem.semester_number
          AND (u.department_id = sub.department_id
               OR (u.department_id IS NULL
                   AND LOWER(u.department) = LOWER(d.name))))
         OR s.id IS NOT NULL
       )
     ORDER BY u.full_name ASC`,
    [assignmentId, assignment.subjectId]
  );

  const roster: RosterEntry[] = result.rows.map((row) => ({
    studentId: row.student_id,
    fullName: row.full_name,
    registerNumber: row.register_number,
    email: row.email,
    submitted: row.submission_id !== null,
    commentCount: row.comment_count,
    possibleDuplicate: row.possible_duplicate,
    submission:
      row.submission_id === null
        ? null
        : {
            id: row.submission_id,
            fileName: row.file_name as string,
            mimeType: row.mime_type as string,
            fileSize: Number(row.file_size),
            submittedAt: toIso(row.submitted_at as Date | string),
            isLate: Boolean(row.is_late),
            status: row.submission_status as SubmissionStatus,
            marks: row.marks === null ? null : Number(row.marks),
            feedback: row.feedback,
            rubricScores: normalizeRubricScores(row.rubric_scores),
            possibleDuplicate: row.possible_duplicate,
          },
  }));

  const submitted = roster.filter((entry) => entry.submitted);
  return {
    assignment,
    roster,
    summary: {
      total: roster.length,
      submitted: submitted.length,
      notSubmitted: roster.length - submitted.length,
      late: submitted.filter((entry) => entry.submission?.isLate).length,
      graded: submitted.filter(
        (entry) =>
          entry.submission?.status === "graded" ||
          entry.submission?.status === "returned"
      ).length,
    },
  };
}

export async function updateClassAssignment(
  assignmentId: string,
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<ClassAssignment> {
  const existing = await loadStaffAssignment(assignmentId, userId, role);
  const input = validateAssignmentInput(body, true, existing);

  const columnMap: Array<[keyof ValidatedAssignmentInput, string]> = [
    ["title", "title"],
    ["instructions", "instructions"],
    ["deadline", "deadline"],
    ["maxMarks", "max_marks"],
    ["allowedTypes", "allowed_types"],
    ["allowLate", "allow_late"],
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
  if (input.rubric !== undefined) {
    values.push(input.rubric ? JSON.stringify(input.rubric) : null);
    sets.push(`rubric = $${values.length}::jsonb`);
  }

  const publishing =
    input.status === "published" && existing.status !== "published";
  if (publishing) {
    sets.push("published_at = NOW()");
  }

  if (sets.length > 0) {
    values.push(assignmentId);
    await pool.query(
      `UPDATE class_assignments
       SET ${sets.join(", ")}, updated_at = NOW()
       WHERE id = $${values.length}`,
      values
    );
  }

  const updated = await loadStaffAssignment(assignmentId, userId, role);
  if (publishing) {
    await notifyPublished(updated);
  }
  return updated;
}

export async function deleteClassAssignment(
  assignmentId: string,
  userId: string,
  role: UserRole
): Promise<void> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);
  if (assignment.status !== "draft") {
    throw new ValidationError("Only draft assignments can be deleted");
  }
  const files = await pool.query<{ stored_file_name: string }>(
    `SELECT stored_file_name FROM class_assignment_submissions
     WHERE assignment_id = $1`,
    [assignmentId]
  );
  await pool.query(`DELETE FROM class_assignments WHERE id = $1`, [
    assignmentId,
  ]);
  // Submissions cascade in DB; stored files are cleaned best-effort.
  for (const file of files.rows) {
    await deleteStoredFileByKey(file.stored_file_name).catch(() => undefined);
  }
}

export async function gradeClassAssignmentSubmission(
  assignmentId: string,
  submissionId: string,
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<ClassAssignmentSubmission> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);

  // Rubric grading (migration 025): when rubricScores is provided the
  // assignment must have a rubric, every criterion must be scored,
  // and marks = sum of the criterion scores (any plain `marks` sent
  // alongside is ignored). Plain marks grading still works as before
  // and clears any stored rubric scores.
  let marks: number;
  let rubricScores: RubricScore[] | null = null;
  if (
    body.rubricScores !== undefined &&
    body.rubricScores !== null &&
    !(Array.isArray(body.rubricScores) && body.rubricScores.length === 0)
  ) {
    if (assignment.rubric.length === 0) {
      throw new ValidationError(
        "This assignment has no rubric; grade with plain marks instead"
      );
    }
    const check = validateRubricScores(body.rubricScores, assignment.rubric);
    if (!check.ok) {
      throw new ValidationError(check.error as string);
    }
    marks = check.total;
    rubricScores = check.scores;
  } else {
    const gradeCheck = validateGrade(body.marks, assignment.maxMarks);
    if (!gradeCheck.ok) {
      throw new ValidationError(gradeCheck.error as string);
    }
    marks = body.marks as number;
  }
  let feedback: string | null = null;
  if (body.feedback !== undefined && body.feedback !== null) {
    if (typeof body.feedback !== "string") {
      throw new ValidationError("feedback must be a string");
    }
    feedback = body.feedback.trim() || null;
    if (feedback && feedback.length > 5000) {
      throw new ValidationError("feedback must be 5000 characters or less");
    }
  }

  const result = await pool.query<SubmissionRow>(
    `UPDATE class_assignment_submissions
     SET marks = $1, feedback = $2, status = $3,
         rubric_scores = $7::jsonb,
         graded_at = NOW(), graded_by = $4, updated_at = NOW()
     WHERE id = $5 AND assignment_id = $6
     RETURNING ${SUBMISSION_COLUMNS}`,
    [
      marks,
      feedback,
      gradedStatusFor(feedback),
      userId,
      submissionId,
      assignmentId,
      rubricScores ? JSON.stringify(rubricScores) : null,
    ]
  );
  if (!result.rows[0]) {
    throw new NotFoundError("Submission not found");
  }
  const submission = toSubmission(result.rows[0]);

  await safeNotify(() =>
    notifyUser(submission.studentId, {
      type: "general",
      title: `Assignment graded: ${assignment.title}`,
      body: `You scored ${submission.marks} / ${assignment.maxMarks}.`,
      link: `/student/class-assignments/${assignment.id}`,
    })
  );
  return submission;
}

/* ------------------------------------------------------------------ */
/* Student                                                             */
/* ------------------------------------------------------------------ */

export interface StudentProfile {
  departmentId: string | null;
  department: string | null;
  semester: number;
  fullName: string;
}

export async function loadStudentProfile(
  studentId: string
): Promise<StudentProfile | null> {
  const user = await findUserById(studentId);
  if (!user || (!user.department_id && !user.department) || !user.semester) {
    return null;
  }
  return {
    departmentId: user.department_id,
    department: user.department,
    semester: user.semester,
    fullName: user.full_name,
  };
}

/**
 * Student-visible assignment filter: published + subject eligibility
 * (active subject/department/semester, current academic year,
 * semester + department match). Appends bind values to `values`;
 * returns null when the profile cannot match any subject.
 */
function studentEligibilityWhere(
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
  return `ca.status = 'published'
    AND sub.is_active = TRUE AND d.is_active = TRUE
    AND sem.is_active = TRUE AND ay.is_current = TRUE
    AND sem.semester_number = ${semesterParam}
    AND ${departmentCondition}`;
}

const STUDENT_JOINS = `${ASSIGNMENT_FROM}
  JOIN departments d ON d.id = sub.department_id
  JOIN semesters sem ON sem.id = sub.semester_id
  JOIN academic_years ay ON ay.id = sem.academic_year_id`;

export interface StudentClassAssignmentListItem extends ClassAssignment {
  mySubmission: ClassAssignmentSubmission | null;
  derivedStatus: DerivedStudentStatus;
}

export async function listStudentClassAssignments(
  studentId: string
): Promise<StudentClassAssignmentListItem[]> {
  const profile = await loadStudentProfile(studentId);
  if (!profile) return [];

  const values: unknown[] = [studentId];
  const eligibility = studentEligibilityWhere(profile, values);
  const result = await pool.query<
    AssignmentRow & {
      submission: SubmissionRow | null;
    }
  >(
    `SELECT ${ASSIGNMENT_COLUMNS},
       CASE WHEN s.id IS NULL THEN NULL ELSE row_to_json(s) END AS submission
     ${STUDENT_JOINS}
     LEFT JOIN class_assignment_submissions s
       ON s.assignment_id = ca.id AND s.student_id = $1
     WHERE ${eligibility}
     ORDER BY ca.deadline ASC, ca.created_at DESC`,
    values
  );

  const now = new Date();
  return result.rows.map((row) => {
    const assignment = toAssignment(row);
    const mySubmission = row.submission ? toSubmission(row.submission) : null;
    return {
      ...assignment,
      mySubmission,
      derivedStatus: deriveStudentAssignmentStatus({
        deadline: assignment.deadline,
        now,
        mySubmission,
      }),
    };
  });
}

export interface StudentClassAssignmentDetail {
  assignment: ClassAssignment;
  mySubmission:
    | (ClassAssignmentSubmission & { possibleDuplicate: boolean })
    | null;
}

export async function getStudentClassAssignment(
  assignmentId: string,
  studentId: string
): Promise<StudentClassAssignmentDetail> {
  const profile = await loadStudentProfile(studentId);
  if (!profile) {
    throw new NotFoundError("Assignment not found");
  }
  const values: unknown[] = [assignmentId, studentId];
  const eligibility = studentEligibilityWhere(profile, values);
  const result = await pool.query<
    AssignmentRow & { submission: SubmissionRow | null }
  >(
    `SELECT ${ASSIGNMENT_COLUMNS},
       CASE WHEN s.id IS NULL THEN NULL ELSE row_to_json(s) END AS submission
     ${STUDENT_JOINS}
     LEFT JOIN class_assignment_submissions s
       ON s.assignment_id = ca.id AND s.student_id = $2
     WHERE ca.id = $1 AND ${eligibility}`,
    values
  );
  if (!result.rows[0]) {
    throw new NotFoundError("Assignment not found");
  }
  const submissionRow = result.rows[0].submission;
  let mySubmission: StudentClassAssignmentDetail["mySubmission"] = null;
  if (submissionRow) {
    const dup = await pool.query<{ possible_duplicate: boolean }>(
      `SELECT EXISTS (
         SELECT 1 FROM class_assignment_submissions s2
         WHERE s2.assignment_id = $1 AND s2.student_id <> $2
           AND (($3::text IS NOT NULL AND s2.file_hash IS NOT NULL
                 AND s2.file_hash = $3)
                OR (($3::text IS NULL OR s2.file_hash IS NULL)
                    AND s2.file_name = $4 AND s2.file_size = $5))
       ) AS possible_duplicate`,
      [
        assignmentId,
        studentId,
        submissionRow.file_hash ?? null,
        submissionRow.file_name,
        submissionRow.file_size,
      ]
    );
    mySubmission = {
      ...toSubmission(submissionRow),
      possibleDuplicate: dup.rows[0]?.possible_duplicate ?? false,
    };
  }
  return {
    assignment: toAssignment(result.rows[0]),
    mySubmission,
  };
}

/**
 * Pre-upload gate (published + eligible + deadline) so the controller
 * can reject before multer writes a file. submit re-checks anyway.
 */
export async function assertStudentCanSubmit(
  assignmentId: string,
  studentId: string
): Promise<ClassAssignment> {
  const { assignment } = await getStudentClassAssignment(
    assignmentId,
    studentId
  );
  const timing = evaluateSubmissionTiming({
    deadline: assignment.deadline,
    now: new Date(),
    allowLate: assignment.allowLate,
  });
  if (!timing.allowed) {
    throw new ValidationError(timing.error as string);
  }
  return assignment;
}

export interface SubmissionFileInput {
  originalName: string;
  storedFileName: string;
  mimeType: string;
  fileSize: number;
  /** SHA-256 hex of the file bytes, when the caller computed it. */
  fileHash?: string | null;
}

export async function submitClassAssignment(
  assignmentId: string,
  studentId: string,
  file: SubmissionFileInput
): Promise<ClassAssignmentSubmission> {
  const { assignment } = await getStudentClassAssignment(
    assignmentId,
    studentId
  );

  const now = new Date();
  const timing = evaluateSubmissionTiming({
    deadline: assignment.deadline,
    now,
    allowLate: assignment.allowLate,
  });
  if (!timing.allowed) {
    throw new ValidationError(timing.error as string);
  }

  const fileCheck = validateSubmissionFile({
    fileName: file.originalName,
    mimeType: file.mimeType,
    fileSize: file.fileSize,
    allowedTypes: assignment.allowedTypes,
  });
  if (!fileCheck.ok) {
    throw new ValidationError(fileCheck.error as string);
  }

  const previous = await pool.query<{ stored_file_name: string }>(
    `SELECT stored_file_name FROM class_assignment_submissions
     WHERE assignment_id = $1 AND student_id = $2`,
    [assignmentId, studentId]
  );

  // Resubmit replaces the file and resets grade/feedback/status.
  const result = await pool.query<SubmissionRow>(
    `INSERT INTO class_assignment_submissions
       (assignment_id, student_id, file_name, stored_file_name,
        mime_type, file_size, file_hash, submitted_at, is_late, status)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'submitted')
     ON CONFLICT (assignment_id, student_id) DO UPDATE SET
       file_name = EXCLUDED.file_name,
       stored_file_name = EXCLUDED.stored_file_name,
       mime_type = EXCLUDED.mime_type,
       file_size = EXCLUDED.file_size,
       file_hash = EXCLUDED.file_hash,
       submitted_at = EXCLUDED.submitted_at,
       is_late = EXCLUDED.is_late,
       status = 'submitted',
       marks = NULL,
       feedback = NULL,
       rubric_scores = NULL,
       graded_at = NULL,
       graded_by = NULL,
       updated_at = NOW()
     RETURNING ${SUBMISSION_COLUMNS}`,
    [
      assignmentId,
      studentId,
      file.originalName.slice(0, 500),
      file.storedFileName,
      file.mimeType,
      file.fileSize,
      isSha256Hex(file.fileHash) ? file.fileHash : null,
      now.toISOString(),
      timing.isLate,
    ]
  );
  const submission = toSubmission(result.rows[0]);

  const previousKey = previous.rows[0]?.stored_file_name;
  if (previousKey && previousKey !== file.storedFileName) {
    await deleteStoredFileByKey(previousKey).catch(() => undefined);
  }

  await safeNotify(async () => {
    const student = await findUserById(studentId);
    await notifyUser(assignment.staffId, {
      type: "general",
      title: `New submission: ${assignment.title}`,
      body: `${student?.full_name ?? "A student"} submitted${timing.isLate ? " (late)" : ""}.`,
      link: `/staff/class-assignments/${assignment.id}`,
    });
  });

  return submission;
}

/* ------------------------------------------------------------------ */
/* Downloads                                                           */
/* ------------------------------------------------------------------ */

export interface SubmissionFileInfo {
  storedFileName: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
}

export async function getSubmissionFileForStaff(
  assignmentId: string,
  submissionId: string,
  userId: string,
  role: UserRole
): Promise<SubmissionFileInfo> {
  await loadStaffAssignment(assignmentId, userId, role);
  const result = await pool.query<SubmissionRow>(
    `SELECT ${SUBMISSION_COLUMNS} FROM class_assignment_submissions
     WHERE id = $1 AND assignment_id = $2`,
    [submissionId, assignmentId]
  );
  if (!result.rows[0]) {
    throw new NotFoundError("Submission not found");
  }
  const row = result.rows[0];
  return {
    storedFileName: row.stored_file_name,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
  };
}

export async function getSubmissionFileForStudent(
  assignmentId: string,
  studentId: string
): Promise<SubmissionFileInfo> {
  // Also proves the assignment is published + eligible for them.
  await getStudentClassAssignment(assignmentId, studentId);
  const result = await pool.query<SubmissionRow>(
    `SELECT ${SUBMISSION_COLUMNS} FROM class_assignment_submissions
     WHERE assignment_id = $1 AND student_id = $2`,
    [assignmentId, studentId]
  );
  if (!result.rows[0]) {
    throw new NotFoundError("You have not submitted this assignment yet");
  }
  const row = result.rows[0];
  return {
    storedFileName: row.stored_file_name,
    fileName: row.file_name,
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
  };
}
