import { pool } from "../config/database";
import { UserRole } from "../types";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  isUniqueViolation,
} from "../utils/errors";
import { isUuid } from "../utils/validation";
import {
  AssessmentType,
  MasteryLevel,
  MasteryResult,
  ModuleItemType,
  ModuleStatus,
  averagePercentage,
  completionSummary,
  computeMastery,
  masteryDistribution,
  moduleCompletionAggregate,
  round1,
  validateInboxThreadInput,
  validateMessageBody,
  validateModuleInput,
  validateModuleItemInput,
  validateModuleItemPatch,
  validateOrderedIds,
  validateOutcomeLinkInput,
} from "../utils/canvasExtra";
import { StudentProfile, loadStudentProfile } from "./classAssignment.service";
import { notifyUser } from "./notifications.service";

/**
 * Canvas extras (Task C, database/029_canvas_outcomes_modules_inbox.sql):
 * learning-outcome mastery, course modules + completion, inbox DMs.
 *
 * Eligibility / ownership mirror phase2Lms.service: students match a
 * subject by department + semester (no enrollment table); staff must
 * be actively assigned to the subject (admins any subject).
 * Non-owners / ineligible students / non-participants get 404.
 *
 * Mastery evidence: graded class assignments + best submitted attempt
 * of staff-authored quizzes (same sources as the gradebook), aligned
 * to COs by explicit outcome_assessment_links. A quiz with a unit and
 * no explicit link infers CO<unit_number> (app-wide convention); an
 * explicit link always replaces that inference.
 */

function toIso(value: Date | string): string {
  return new Date(value).toISOString();
}

/* ------------------------------------------------------------------ */
/* Subject access (mirrors phase2Lms.service)                          */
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

async function loadOwnSubject(
  userId: string,
  role: UserRole,
  subjectId: unknown
): Promise<SubjectRef> {
  if (!isUuid(subjectId)) throw new ValidationError("Invalid subjectId");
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

async function assertStudentSubject(
  studentId: string,
  subjectId: unknown
): Promise<SubjectRef> {
  if (!isUuid(subjectId)) throw new ValidationError("Invalid subjectId");
  const profile = await loadStudentProfile(studentId);
  if (!profile) throw new NotFoundError("Subject not found");
  const values: unknown[] = [subjectId];
  const eligibility = subjectEligibilityWhere(profile, values);
  const result = await pool.query<SubjectRefRow>(
    `SELECT sub.id, sub.subject_code, sub.subject_name
     FROM subjects sub ${SUBJECT_ELIGIBILITY_JOINS}
     WHERE sub.id = $1 AND ${eligibility}`,
    values
  );
  if (!result.rows[0]) throw new NotFoundError("Subject not found");
  return toSubjectRef(result.rows[0]);
}

async function listEligibleSubjects(studentId: string): Promise<SubjectRef[]> {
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
/* Outcomes / mastery                                                  */
/* ------------------------------------------------------------------ */

export interface OutcomeRef {
  id: string;
  code: string;
  description: string;
}

export interface OutcomeAssessment {
  id: string;
  type: AssessmentType;
  title: string;
  maxMarks: number;
  status: string;
  unitNumber: number | null;
  /** Explicit staff-created links. */
  linkedOutcomeIds: string[];
  /** CO inferred from the quiz unit when it has no explicit link. */
  inferredOutcomeId: string | null;
}

export interface OutcomeLink {
  id: string;
  courseOutcomeId: string;
  assessmentType: AssessmentType;
  assessmentId: string;
  weight: number;
}

export interface MasteryCell extends MasteryResult {}

export interface StaffOutcomes {
  subject: SubjectRef;
  outcomes: Array<
    OutcomeRef & {
      averagePercentage: number | null;
      assessedStudents: number;
      distribution: Record<MasteryLevel, number>;
    }
  >;
  assessments: OutcomeAssessment[];
  links: OutcomeLink[];
  rows: Array<
    RosterStudent & {
      cells: Record<string, MasteryCell>;
      overallPercentage: number | null;
    }
  >;
}

interface AssessmentRow {
  id: string;
  type: AssessmentType;
  title: string;
  max_marks: string;
  status: string;
  unit_number: number | null;
}

interface ScoreEntry {
  earned: number;
  possible: number;
}

interface OutcomesData {
  outcomes: OutcomeRef[];
  assessments: OutcomeAssessment[];
  links: OutcomeLink[];
  /** `${type}:${assessmentId}` -> studentId -> score */
  scores: Map<string, Map<string, ScoreEntry>>;
  /** outcomeId -> effective mappings */
  mappingsByOutcome: Map<
    string,
    Array<{ assessment: OutcomeAssessment; weight: number; source: "explicit" | "unit" }>
  >;
}

async function loadOutcomesData(subjectId: string): Promise<OutcomesData> {
  const [outcomeRows, assignmentRows, quizRows, linkRows, assignmentScores, quizScores] =
    await Promise.all([
      pool.query<{ id: string; co_code: string; description: string }>(
        `SELECT id, co_code, description FROM course_outcomes
         WHERE subject_id = $1
         ORDER BY (substring(co_code from 3))::int ASC, co_code ASC`,
        [subjectId]
      ),
      pool.query<AssessmentRow>(
        `SELECT id, 'assignment' AS type, title, max_marks::text AS max_marks,
                status, NULL::int AS unit_number
         FROM class_assignments
         WHERE subject_id = $1 AND status = 'published'
         ORDER BY deadline ASC, created_at ASC`,
        [subjectId]
      ),
      pool.query<AssessmentRow>(
        `SELECT q.id, 'quiz' AS type,
                COALESCE(NULLIF(TRIM(q.title), ''), 'Quiz') AS title,
                q.question_count::text AS max_marks, q.status,
                u.unit_number
         FROM quizzes q
         LEFT JOIN units u ON u.id = q.unit_id
         WHERE q.subject_id = $1 AND q.created_by IS NOT NULL
           AND q.status IN ('published', 'closed')
         ORDER BY COALESCE(q.start_at, q.created_at) ASC, q.created_at ASC`,
        [subjectId]
      ),
      pool.query<{
        id: string;
        course_outcome_id: string;
        assessment_type: AssessmentType;
        assessment_id: string;
        weight: string;
      }>(
        `SELECT l.id, l.course_outcome_id, l.assessment_type,
                l.assessment_id, l.weight::text AS weight
         FROM outcome_assessment_links l
         JOIN course_outcomes co ON co.id = l.course_outcome_id
         WHERE co.subject_id = $1`,
        [subjectId]
      ),
      pool.query<{
        assessment_id: string;
        student_id: string;
        marks: string;
        max_marks: string;
      }>(
        `SELECT ca.id AS assessment_id, s.student_id,
                s.marks::text AS marks, ca.max_marks::text AS max_marks
         FROM class_assignment_submissions s
         JOIN class_assignments ca ON ca.id = s.assignment_id
         WHERE ca.subject_id = $1 AND ca.status = 'published'
           AND s.status IN ('graded', 'returned') AND s.marks IS NOT NULL`,
        [subjectId]
      ),
      pool.query<{
        assessment_id: string;
        student_id: string;
        marks: string;
        max_marks: string;
      }>(
        `SELECT assessment_id, student_id, marks::text AS marks,
                max_marks::text AS max_marks FROM (
           SELECT DISTINCT ON (qa.quiz_id, qa.student_id)
             qa.quiz_id AS assessment_id, qa.student_id,
             qa.score AS marks, qa.total_questions AS max_marks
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

  const outcomes = outcomeRows.rows.map((row) => ({
    id: row.id,
    code: row.co_code,
    description: row.description,
  }));
  const outcomeByCode = new Map(outcomes.map((o) => [o.code.toUpperCase(), o]));
  const links: OutcomeLink[] = linkRows.rows.map((row) => ({
    id: row.id,
    courseOutcomeId: row.course_outcome_id,
    assessmentType: row.assessment_type,
    assessmentId: row.assessment_id,
    weight: Number(row.weight),
  }));
  const linkedByAssessment = new Map<string, string[]>();
  for (const link of links) {
    const key = `${link.assessmentType}:${link.assessmentId}`;
    linkedByAssessment.set(key, [
      ...(linkedByAssessment.get(key) ?? []),
      link.courseOutcomeId,
    ]);
  }

  const assessments: OutcomeAssessment[] = [
    ...assignmentRows.rows,
    ...quizRows.rows,
  ].map((row) => {
    const linkedOutcomeIds =
      linkedByAssessment.get(`${row.type}:${row.id}`) ?? [];
    const inferred =
      row.type === "quiz" &&
      linkedOutcomeIds.length === 0 &&
      row.unit_number !== null
        ? outcomeByCode.get(`CO${row.unit_number}`)?.id ?? null
        : null;
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      maxMarks: Number(row.max_marks),
      status: row.status,
      unitNumber: row.unit_number,
      linkedOutcomeIds,
      inferredOutcomeId: inferred,
    };
  });
  const assessmentByKey = new Map(
    assessments.map((a) => [`${a.type}:${a.id}`, a])
  );

  const mappingsByOutcome: OutcomesData["mappingsByOutcome"] = new Map(
    outcomes.map((o) => [o.id, []])
  );
  for (const link of links) {
    const assessment = assessmentByKey.get(
      `${link.assessmentType}:${link.assessmentId}`
    );
    // Links to drafts are kept in `links` but only published/closed
    // assessments contribute evidence.
    if (assessment && mappingsByOutcome.has(link.courseOutcomeId)) {
      mappingsByOutcome.get(link.courseOutcomeId)!.push({
        assessment,
        weight: link.weight,
        source: "explicit",
      });
    }
  }
  for (const assessment of assessments) {
    if (assessment.inferredOutcomeId) {
      mappingsByOutcome.get(assessment.inferredOutcomeId)?.push({
        assessment,
        weight: 1,
        source: "unit",
      });
    }
  }

  const scores: OutcomesData["scores"] = new Map();
  const addScore = (
    type: AssessmentType,
    row: { assessment_id: string; student_id: string; marks: string; max_marks: string }
  ) => {
    const key = `${type}:${row.assessment_id}`;
    if (!scores.has(key)) scores.set(key, new Map());
    scores.get(key)!.set(row.student_id, {
      earned: Number(row.marks),
      possible: Number(row.max_marks),
    });
  };
  assignmentScores.rows.forEach((row) => addScore("assignment", row));
  quizScores.rows.forEach((row) => addScore("quiz", row));

  return { outcomes, assessments, links, scores, mappingsByOutcome };
}

function cellForStudent(
  data: OutcomesData,
  outcomeId: string,
  studentId: string
): MasteryCell {
  const evidence = (data.mappingsByOutcome.get(outcomeId) ?? []).flatMap(
    (mapping) => {
      const score = data.scores
        .get(`${mapping.assessment.type}:${mapping.assessment.id}`)
        ?.get(studentId);
      return score ? [{ ...score, weight: mapping.weight }] : [];
    }
  );
  return computeMastery(evidence);
}

export async function getStaffOutcomes(
  userId: string,
  role: UserRole,
  subjectId: unknown
): Promise<StaffOutcomes> {
  const subject = await loadOwnSubject(userId, role, subjectId);
  const [data, roster] = await Promise.all([
    loadOutcomesData(subject.id),
    eligibleRoster(subject.id),
  ]);

  // Roster plus anyone with a score who is no longer eligible, so no
  // grade is hidden (same rule as the gradebook).
  const students = [...roster];
  const known = new Set(students.map((s) => s.studentId));
  const scoredIds = new Set<string>();
  for (const perStudent of data.scores.values()) {
    for (const studentId of perStudent.keys()) scoredIds.add(studentId);
  }
  const extraIds = [...scoredIds].filter((id) => !known.has(id));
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
    const cells: Record<string, MasteryCell> = {};
    for (const outcome of data.outcomes) {
      cells[outcome.id] = cellForStudent(data, outcome.id, student.studentId);
    }
    return {
      ...student,
      cells,
      overallPercentage: averagePercentage(
        data.outcomes.map((o) => cells[o.id].percentage)
      ),
    };
  });

  return {
    subject,
    outcomes: data.outcomes.map((outcome) => {
      const cells = rows.map((row) => row.cells[outcome.id]);
      return {
        ...outcome,
        averagePercentage: averagePercentage(cells.map((c) => c.percentage)),
        assessedStudents: cells.filter((c) => c.evidenceCount > 0).length,
        distribution: masteryDistribution(cells.map((c) => c.level)),
      };
    }),
    assessments: data.assessments,
    links: data.links,
    rows,
  };
}

export interface StudentOutcomeSubject {
  subject: SubjectRef;
  outcomes: Array<
    OutcomeRef & {
      mastery: MasteryCell;
      evidence: Array<{
        assessmentId: string;
        type: AssessmentType;
        title: string;
        earned: number;
        possible: number;
        percentage: number;
        weight: number;
        source: "explicit" | "unit";
      }>;
    }
  >;
  overallPercentage: number | null;
}

export async function getStudentOutcomes(
  studentId: string,
  subjectId?: unknown
): Promise<{ subjects: StudentOutcomeSubject[] }> {
  const subjects =
    subjectId !== undefined && subjectId !== null && subjectId !== ""
      ? [await assertStudentSubject(studentId, subjectId)]
      : await listEligibleSubjects(studentId);

  const result: StudentOutcomeSubject[] = [];
  for (const subject of subjects) {
    const data = await loadOutcomesData(subject.id);
    const outcomes = data.outcomes.map((outcome) => {
      const evidence = (data.mappingsByOutcome.get(outcome.id) ?? []).flatMap(
        (mapping) => {
          const score = data.scores
            .get(`${mapping.assessment.type}:${mapping.assessment.id}`)
            ?.get(studentId);
          if (!score || score.possible <= 0) return [];
          return [
            {
              assessmentId: mapping.assessment.id,
              type: mapping.assessment.type,
              title: mapping.assessment.title,
              earned: score.earned,
              possible: score.possible,
              percentage: round1((score.earned / score.possible) * 100),
              weight: mapping.weight,
              source: mapping.source,
            },
          ];
        }
      );
      return {
        ...outcome,
        mastery: cellForStudent(data, outcome.id, studentId),
        evidence,
      };
    });
    result.push({
      subject,
      outcomes,
      overallPercentage: averagePercentage(
        outcomes.map((o) => o.mastery.percentage)
      ),
    });
  }
  return { subjects: result };
}

export async function createOutcomeLink(
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<OutcomeLink> {
  const check = validateOutcomeLinkInput(body);
  if (!check.ok) throw new ValidationError(check.error);
  const input = check.value;

  const outcome = await pool.query<{ subject_id: string }>(
    `SELECT subject_id FROM course_outcomes WHERE id = $1`,
    [input.courseOutcomeId]
  );
  if (!outcome.rows[0]) throw new NotFoundError("Course outcome not found");
  const subject = await loadOwnSubject(userId, role, outcome.rows[0].subject_id);

  const assessment =
    input.assessmentType === "assignment"
      ? await pool.query(
          `SELECT id FROM class_assignments WHERE id = $1 AND subject_id = $2`,
          [input.assessmentId, subject.id]
        )
      : await pool.query(
          `SELECT id FROM quizzes
           WHERE id = $1 AND subject_id = $2 AND created_by IS NOT NULL`,
          [input.assessmentId, subject.id]
        );
  if (!assessment.rows[0]) {
    throw new NotFoundError("Assessment not found for this subject");
  }

  try {
    const inserted = await pool.query<{
      id: string;
      course_outcome_id: string;
      assessment_type: AssessmentType;
      assessment_id: string;
      weight: string;
    }>(
      `INSERT INTO outcome_assessment_links
         (course_outcome_id, assessment_type, assessment_id, weight, created_by)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (course_outcome_id, assessment_type, assessment_id)
       DO UPDATE SET weight = EXCLUDED.weight, updated_at = NOW()
       RETURNING id, course_outcome_id, assessment_type, assessment_id,
                 weight::text AS weight`,
      [
        input.courseOutcomeId,
        input.assessmentType,
        input.assessmentId,
        input.weight,
        userId,
      ]
    );
    const row = inserted.rows[0];
    return {
      id: row.id,
      courseOutcomeId: row.course_outcome_id,
      assessmentType: row.assessment_type,
      assessmentId: row.assessment_id,
      weight: Number(row.weight),
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("This assessment is already linked to the outcome");
    }
    throw error;
  }
}

export async function deleteOutcomeLink(
  userId: string,
  role: UserRole,
  linkId: unknown
): Promise<void> {
  if (!isUuid(linkId)) throw new ValidationError("Invalid link id");
  const found = await pool.query<{ subject_id: string }>(
    `SELECT co.subject_id FROM outcome_assessment_links l
     JOIN course_outcomes co ON co.id = l.course_outcome_id
     WHERE l.id = $1`,
    [linkId]
  );
  if (!found.rows[0]) throw new NotFoundError("Outcome link not found");
  await loadOwnSubject(userId, role, found.rows[0].subject_id);
  await pool.query(`DELETE FROM outcome_assessment_links WHERE id = $1`, [
    linkId,
  ]);
}

/* ------------------------------------------------------------------ */
/* Course modules                                                      */
/* ------------------------------------------------------------------ */

export interface ModuleItem {
  id: string;
  moduleId: string;
  itemType: ModuleItemType;
  targetId: string;
  title: string;
  position: number;
  isRequired: boolean;
  /** Target lifecycle: resource = 'available', else draft/published/closed. */
  targetStatus: string;
  detail: string | null;
  dueAt: string | null;
}

export interface StaffModuleItem extends ModuleItem {
  completedStudents: number;
  eligibleStudents: number;
  completionPercentage: number;
}

export interface CourseModule {
  id: string;
  subjectId: string;
  title: string;
  description: string | null;
  position: number;
  status: ModuleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AvailableModuleItem {
  itemType: ModuleItemType;
  targetId: string;
  title: string;
  status: string;
  detail: string | null;
}

export interface StaffModules {
  subject: SubjectRef;
  modules: Array<
    CourseModule & {
      items: StaffModuleItem[];
      eligibleStudents: number;
      fullyCompletedStudents: number;
      averageCompletionPercentage: number;
    }
  >;
  availableItems: AvailableModuleItem[];
}

interface ModuleRow {
  id: string;
  subject_id: string;
  title: string;
  description: string | null;
  position: number;
  status: ModuleStatus;
  created_at: Date | string;
  updated_at: Date | string;
}

interface ModuleItemRow {
  id: string;
  module_id: string;
  item_type: ModuleItemType;
  resource_id: string | null;
  assignment_id: string | null;
  quiz_id: string | null;
  title: string;
  position: number;
  is_required: boolean;
  target_status: string;
  detail: string | null;
  due_at: Date | string | null;
}

const MODULE_COLUMNS = `id, subject_id, title, description, position,
  status, created_at, updated_at`;

function toModule(row: ModuleRow): CourseModule {
  return {
    id: row.id,
    subjectId: row.subject_id,
    title: row.title,
    description: row.description,
    position: row.position,
    status: row.status,
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

function toModuleItem(row: ModuleItemRow): ModuleItem {
  return {
    id: row.id,
    moduleId: row.module_id,
    itemType: row.item_type,
    targetId: (row.resource_id ?? row.assignment_id ?? row.quiz_id) as string,
    title: row.title,
    position: row.position,
    isRequired: row.is_required,
    targetStatus: row.target_status,
    detail: row.detail,
    dueAt: row.due_at ? toIso(row.due_at) : null,
  };
}

async function loadModuleRows(subjectId: string): Promise<CourseModule[]> {
  const result = await pool.query<ModuleRow>(
    `SELECT ${MODULE_COLUMNS} FROM course_modules
     WHERE subject_id = $1 ORDER BY position ASC, created_at ASC`,
    [subjectId]
  );
  return result.rows.map(toModule);
}

async function loadModuleItemRows(
  moduleIds: string[]
): Promise<ModuleItem[]> {
  if (moduleIds.length === 0) return [];
  const result = await pool.query<ModuleItemRow>(
    `SELECT i.id, i.module_id, i.item_type, i.resource_id,
            i.assignment_id, i.quiz_id,
            COALESCE(i.title, r.title, ca.title,
                     NULLIF(TRIM(q.title), ''), 'Quiz') AS title,
            i.position, i.is_required,
            CASE i.item_type
              WHEN 'resource' THEN 'available'
              WHEN 'assignment' THEN ca.status
              ELSE q.status
            END AS target_status,
            CASE i.item_type
              WHEN 'resource' THEN r.resource_type
              WHEN 'assignment' THEN ca.max_marks::text || ' marks'
              ELSE q.question_count::text || ' questions'
            END AS detail,
            CASE i.item_type
              WHEN 'assignment' THEN ca.deadline
              WHEN 'quiz' THEN q.end_at
              ELSE NULL
            END AS due_at
     FROM course_module_items i
     LEFT JOIN subject_resources r ON r.id = i.resource_id
     LEFT JOIN class_assignments ca ON ca.id = i.assignment_id
     LEFT JOIN quizzes q ON q.id = i.quiz_id
     WHERE i.module_id = ANY($1::uuid[])
     ORDER BY i.position ASC, i.created_at ASC`,
    [moduleIds]
  );
  return result.rows.map(toModuleItem);
}

/**
 * Completed-student set per module item: manual rows for resources,
 * any submission for assignments, any submitted attempt for quizzes.
 */
async function completionSets(
  items: ModuleItem[]
): Promise<Map<string, Set<string>>> {
  const sets = new Map<string, Set<string>>(items.map((i) => [i.id, new Set()]));
  if (items.length === 0) return sets;

  const resourceItems = items.filter((i) => i.itemType === "resource");
  const assignmentItems = items.filter((i) => i.itemType === "assignment");
  const quizItems = items.filter((i) => i.itemType === "quiz");

  const [manual, submissions, attempts] = await Promise.all([
    resourceItems.length
      ? pool.query<{ module_item_id: string; student_id: string }>(
          `SELECT module_item_id, student_id FROM module_item_completions
           WHERE module_item_id = ANY($1::uuid[])`,
          [resourceItems.map((i) => i.id)]
        )
      : Promise.resolve({ rows: [] as Array<{ module_item_id: string; student_id: string }> }),
    assignmentItems.length
      ? pool.query<{ assignment_id: string; student_id: string }>(
          `SELECT assignment_id, student_id
           FROM class_assignment_submissions
           WHERE assignment_id = ANY($1::uuid[])`,
          [assignmentItems.map((i) => i.targetId)]
        )
      : Promise.resolve({ rows: [] as Array<{ assignment_id: string; student_id: string }> }),
    quizItems.length
      ? pool.query<{ quiz_id: string; student_id: string }>(
          `SELECT DISTINCT quiz_id, student_id FROM quiz_attempts
           WHERE quiz_id = ANY($1::uuid[]) AND submitted_at IS NOT NULL`,
          [quizItems.map((i) => i.targetId)]
        )
      : Promise.resolve({ rows: [] as Array<{ quiz_id: string; student_id: string }> }),
  ]);

  for (const row of manual.rows) {
    sets.get(row.module_item_id)?.add(row.student_id);
  }
  // A target may sit in several modules; credit every placement.
  const itemIdsByTarget = (type: ModuleItemType) => {
    const map = new Map<string, string[]>();
    for (const item of items.filter((i) => i.itemType === type)) {
      map.set(item.targetId, [...(map.get(item.targetId) ?? []), item.id]);
    }
    return map;
  };
  const assignmentItemsByTarget = itemIdsByTarget("assignment");
  for (const row of submissions.rows) {
    for (const itemId of assignmentItemsByTarget.get(row.assignment_id) ?? []) {
      sets.get(itemId)?.add(row.student_id);
    }
  }
  const quizItemsByTarget = itemIdsByTarget("quiz");
  for (const row of attempts.rows) {
    for (const itemId of quizItemsByTarget.get(row.quiz_id) ?? []) {
      sets.get(itemId)?.add(row.student_id);
    }
  }
  return sets;
}

async function availableModuleItems(
  subjectId: string
): Promise<AvailableModuleItem[]> {
  const [resources, assignments, quizzes] = await Promise.all([
    pool.query<{ id: string; title: string; resource_type: string }>(
      `SELECT id, title, resource_type FROM subject_resources
       WHERE subject_id = $1 ORDER BY created_at DESC`,
      [subjectId]
    ),
    pool.query<{ id: string; title: string; status: string; max_marks: string }>(
      `SELECT id, title, status, max_marks::text AS max_marks
       FROM class_assignments WHERE subject_id = $1
       ORDER BY deadline ASC, created_at ASC`,
      [subjectId]
    ),
    pool.query<{
      id: string;
      title: string | null;
      status: string;
      question_count: number;
    }>(
      `SELECT id, title, status, question_count FROM quizzes
       WHERE subject_id = $1 AND created_by IS NOT NULL
       ORDER BY COALESCE(start_at, created_at) ASC, created_at ASC`,
      [subjectId]
    ),
  ]);
  return [
    ...resources.rows.map((row) => ({
      itemType: "resource" as const,
      targetId: row.id,
      title: row.title,
      status: "available",
      detail: row.resource_type,
    })),
    ...assignments.rows.map((row) => ({
      itemType: "assignment" as const,
      targetId: row.id,
      title: row.title,
      status: row.status,
      detail: `${row.max_marks} marks`,
    })),
    ...quizzes.rows.map((row) => ({
      itemType: "quiz" as const,
      targetId: row.id,
      title: row.title?.trim() || "Quiz",
      status: row.status,
      detail: `${row.question_count} questions`,
    })),
  ];
}

export async function listStaffModules(
  userId: string,
  role: UserRole,
  subjectId: unknown
): Promise<StaffModules> {
  const subject = await loadOwnSubject(userId, role, subjectId);
  const [modules, roster, availableItems] = await Promise.all([
    loadModuleRows(subject.id),
    eligibleRoster(subject.id),
    availableModuleItems(subject.id),
  ]);
  const items = await loadModuleItemRows(modules.map((m) => m.id));
  const sets = await completionSets(items);
  const rosterIds = new Set(roster.map((s) => s.studentId));

  return {
    subject,
    availableItems,
    modules: modules.map((module) => {
      const moduleItems = items.filter((i) => i.moduleId === module.id);
      const staffItems: StaffModuleItem[] = moduleItems.map((item) => {
        const completedStudents = [...(sets.get(item.id) ?? [])].filter(
          (id) => rosterIds.has(id)
        ).length;
        return {
          ...item,
          completedStudents,
          eligibleStudents: roster.length,
          completionPercentage:
            roster.length === 0
              ? 0
              : round1((completedStudents / roster.length) * 100),
        };
      });
      const requiredItems = moduleItems.filter((i) => i.isRequired);
      const perStudent = roster.map(
        (student) =>
          requiredItems.filter((item) =>
            sets.get(item.id)?.has(student.studentId)
          ).length
      );
      const aggregate = moduleCompletionAggregate(
        perStudent,
        requiredItems.length
      );
      return {
        ...module,
        items: staffItems,
        eligibleStudents: aggregate.eligibleStudents,
        fullyCompletedStudents: aggregate.fullyCompletedStudents,
        averageCompletionPercentage: aggregate.averagePercentage,
      };
    }),
  };
}

async function loadOwnModule(
  userId: string,
  role: UserRole,
  moduleId: unknown
): Promise<CourseModule> {
  if (!isUuid(moduleId)) throw new ValidationError("Invalid module id");
  const result = await pool.query<ModuleRow>(
    `SELECT ${MODULE_COLUMNS} FROM course_modules WHERE id = $1`,
    [moduleId]
  );
  if (!result.rows[0]) throw new NotFoundError("Module not found");
  const module = toModule(result.rows[0]);
  await loadOwnSubject(userId, role, module.subjectId);
  return module;
}

export async function createModule(
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<CourseModule> {
  const subject = await loadOwnSubject(userId, role, body.subjectId);
  const check = validateModuleInput(body, false);
  if (!check.ok) throw new ValidationError(check.error);
  const input = check.value;
  const inserted = await pool.query<ModuleRow>(
    `INSERT INTO course_modules
       (subject_id, staff_id, title, description, status, position)
     VALUES ($1, $2, $3, $4, $5,
       COALESCE((SELECT MAX(position) + 1 FROM course_modules
                 WHERE subject_id = $1), 0))
     RETURNING ${MODULE_COLUMNS}`,
    [subject.id, userId, input.title, input.description ?? null, input.status ?? "draft"]
  );
  return toModule(inserted.rows[0]);
}

export async function updateModule(
  userId: string,
  role: UserRole,
  moduleId: unknown,
  body: Record<string, unknown>
): Promise<CourseModule> {
  const module = await loadOwnModule(userId, role, moduleId);
  const check = validateModuleInput(body, true);
  if (!check.ok) throw new ValidationError(check.error);
  const patch = check.value;
  const updated = await pool.query<ModuleRow>(
    `UPDATE course_modules SET
       title = COALESCE($2, title),
       description = CASE WHEN $3::boolean THEN $4 ELSE description END,
       status = COALESCE($5, status),
       updated_at = NOW()
     WHERE id = $1
     RETURNING ${MODULE_COLUMNS}`,
    [
      module.id,
      patch.title ?? null,
      patch.description !== undefined,
      patch.description ?? null,
      patch.status ?? null,
    ]
  );
  return toModule(updated.rows[0]);
}

export async function deleteModule(
  userId: string,
  role: UserRole,
  moduleId: unknown
): Promise<void> {
  const module = await loadOwnModule(userId, role, moduleId);
  await pool.query(`DELETE FROM course_modules WHERE id = $1`, [module.id]);
}

export async function reorderModules(
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<StaffModules> {
  const subject = await loadOwnSubject(userId, role, body.subjectId);
  const check = validateOrderedIds(body);
  if (!check.ok) throw new ValidationError(check.error);
  const existing = await loadModuleRows(subject.id);
  const existingIds = new Set(existing.map((m) => m.id));
  if (
    check.value.length !== existing.length ||
    check.value.some((id) => !existingIds.has(id))
  ) {
    throw new ValidationError(
      "orderedIds must list every module of this subject exactly once"
    );
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [index, id] of check.value.entries()) {
      await client.query(
        `UPDATE course_modules SET position = $2, updated_at = NOW()
         WHERE id = $1`,
        [id, index]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return listStaffModules(userId, role, subject.id);
}

export async function addModuleItem(
  userId: string,
  role: UserRole,
  moduleId: unknown,
  body: Record<string, unknown>
): Promise<ModuleItem> {
  const module = await loadOwnModule(userId, role, moduleId);
  const check = validateModuleItemInput(body);
  if (!check.ok) throw new ValidationError(check.error);
  const input = check.value;

  const targetQuery =
    input.itemType === "resource"
      ? `SELECT id FROM subject_resources WHERE id = $1 AND subject_id = $2`
      : input.itemType === "assignment"
        ? `SELECT id FROM class_assignments WHERE id = $1 AND subject_id = $2`
        : `SELECT id FROM quizzes
           WHERE id = $1 AND subject_id = $2 AND created_by IS NOT NULL`;
  const target = await pool.query(targetQuery, [input.targetId, module.subjectId]);
  if (!target.rows[0]) {
    throw new NotFoundError("Item not found for this subject");
  }

  const column =
    input.itemType === "resource"
      ? "resource_id"
      : input.itemType === "assignment"
        ? "assignment_id"
        : "quiz_id";
  try {
    const inserted = await pool.query<{ id: string }>(
      `INSERT INTO course_module_items
         (module_id, item_type, ${column}, title, is_required, position)
       VALUES ($1, $2, $3, $4, $5,
         COALESCE((SELECT MAX(position) + 1 FROM course_module_items
                   WHERE module_id = $1), 0))
       RETURNING id`,
      [module.id, input.itemType, input.targetId, input.title, input.isRequired]
    );
    const items = await loadModuleItemRows([module.id]);
    return items.find((i) => i.id === inserted.rows[0].id) as ModuleItem;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError("This item is already in the module");
    }
    throw error;
  }
}

async function loadOwnModuleItem(
  userId: string,
  role: UserRole,
  moduleId: unknown,
  itemId: unknown
): Promise<{ module: CourseModule; item: ModuleItem }> {
  const module = await loadOwnModule(userId, role, moduleId);
  if (!isUuid(itemId)) throw new ValidationError("Invalid item id");
  const items = await loadModuleItemRows([module.id]);
  const item = items.find((i) => i.id === itemId);
  if (!item) throw new NotFoundError("Module item not found");
  return { module, item };
}

export async function updateModuleItem(
  userId: string,
  role: UserRole,
  moduleId: unknown,
  itemId: unknown,
  body: Record<string, unknown>
): Promise<ModuleItem> {
  const { module, item } = await loadOwnModuleItem(userId, role, moduleId, itemId);
  const check = validateModuleItemPatch(body);
  if (!check.ok) throw new ValidationError(check.error);
  await pool.query(
    `UPDATE course_module_items SET
       title = CASE WHEN $2::boolean THEN $3 ELSE title END,
       is_required = COALESCE($4, is_required),
       updated_at = NOW()
     WHERE id = $1`,
    [
      item.id,
      check.value.title !== undefined,
      check.value.title ?? null,
      check.value.isRequired ?? null,
    ]
  );
  const items = await loadModuleItemRows([module.id]);
  return items.find((i) => i.id === item.id) as ModuleItem;
}

export async function deleteModuleItem(
  userId: string,
  role: UserRole,
  moduleId: unknown,
  itemId: unknown
): Promise<void> {
  const { item } = await loadOwnModuleItem(userId, role, moduleId, itemId);
  await pool.query(`DELETE FROM course_module_items WHERE id = $1`, [item.id]);
}

export async function reorderModuleItems(
  userId: string,
  role: UserRole,
  moduleId: unknown,
  body: Record<string, unknown>
): Promise<ModuleItem[]> {
  const module = await loadOwnModule(userId, role, moduleId);
  const check = validateOrderedIds(body);
  if (!check.ok) throw new ValidationError(check.error);
  const existing = await loadModuleItemRows([module.id]);
  const existingIds = new Set(existing.map((i) => i.id));
  if (
    check.value.length !== existing.length ||
    check.value.some((id) => !existingIds.has(id))
  ) {
    throw new ValidationError(
      "orderedIds must list every item of this module exactly once"
    );
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const [index, id] of check.value.entries()) {
      await client.query(
        `UPDATE course_module_items SET position = $2, updated_at = NOW()
         WHERE id = $1`,
        [id, index]
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return loadModuleItemRows([module.id]);
}

export interface StudentModuleItem extends ModuleItem {
  completed: boolean;
  /** manual = resource tick; submission/attempt = derived, not tickable. */
  completionSource: "manual" | "submission" | "attempt" | null;
}

export interface StudentModules {
  subject: SubjectRef;
  modules: Array<
    CourseModule & {
      items: StudentModuleItem[];
      progress: { completed: number; total: number; percentage: number };
    }
  >;
  overall: { completed: number; total: number; percentage: number };
}

function isStudentVisibleItem(item: ModuleItem): boolean {
  if (item.itemType === "resource") return true;
  if (item.itemType === "assignment") return item.targetStatus === "published";
  return item.targetStatus === "published" || item.targetStatus === "closed";
}

export async function listStudentModules(
  studentId: string,
  subjectId: unknown
): Promise<StudentModules> {
  const subject = await assertStudentSubject(studentId, subjectId);
  const modules = (await loadModuleRows(subject.id)).filter(
    (m) => m.status === "published"
  );
  const items = (await loadModuleItemRows(modules.map((m) => m.id))).filter(
    isStudentVisibleItem
  );
  const sets = await completionSets(items);

  const moduleViews = modules.map((module) => {
    const moduleItems: StudentModuleItem[] = items
      .filter((i) => i.moduleId === module.id)
      .map((item) => {
        const completed = sets.get(item.id)?.has(studentId) ?? false;
        return {
          ...item,
          completed,
          completionSource: completed
            ? item.itemType === "resource"
              ? ("manual" as const)
              : item.itemType === "assignment"
                ? ("submission" as const)
                : ("attempt" as const)
            : null,
        };
      });
    return {
      ...module,
      items: moduleItems,
      progress: completionSummary(moduleItems),
    };
  });

  return {
    subject,
    modules: moduleViews,
    overall: completionSummary(moduleViews.flatMap((m) => m.items)),
  };
}

export async function setModuleItemCompletion(
  studentId: string,
  itemId: unknown,
  body: Record<string, unknown>
): Promise<{ itemId: string; completed: boolean }> {
  if (!isUuid(itemId)) throw new ValidationError("Invalid item id");
  if (typeof body.completed !== "boolean") {
    throw new ValidationError("completed must be true or false");
  }
  const found = await pool.query<{
    item_type: ModuleItemType;
    subject_id: string;
    module_status: ModuleStatus;
  }>(
    `SELECT i.item_type, m.subject_id, m.status AS module_status
     FROM course_module_items i
     JOIN course_modules m ON m.id = i.module_id
     WHERE i.id = $1`,
    [itemId]
  );
  if (!found.rows[0] || found.rows[0].module_status !== "published") {
    throw new NotFoundError("Module item not found");
  }
  await assertStudentSubject(studentId, found.rows[0].subject_id);
  if (found.rows[0].item_type !== "resource") {
    throw new ValidationError(
      found.rows[0].item_type === "assignment"
        ? "Assignment completion is recorded automatically when you submit"
        : "Quiz completion is recorded automatically when you submit an attempt"
    );
  }
  if (body.completed) {
    await pool.query(
      `INSERT INTO module_item_completions (module_item_id, student_id)
       VALUES ($1, $2)
       ON CONFLICT (module_item_id, student_id) DO NOTHING`,
      [itemId, studentId]
    );
  } else {
    await pool.query(
      `DELETE FROM module_item_completions
       WHERE module_item_id = $1 AND student_id = $2`,
      [itemId, studentId]
    );
  }
  return { itemId, completed: body.completed };
}

/* ------------------------------------------------------------------ */
/* Inbox (staff <-> student direct messages)                           */
/* ------------------------------------------------------------------ */

export interface InboxContact {
  id: string;
  name: string;
  role: "staff" | "student";
  registerNumber: string | null;
  employeeId: string | null;
}

export interface InboxThreadSummary {
  id: string;
  title: string;
  subject: SubjectRef | null;
  otherParty: InboxContact;
  lastMessagePreview: string | null;
  lastMessageAt: string;
  unreadCount: number;
  createdAt: string;
}

export interface InboxMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderName: string;
  senderRole: UserRole;
  body: string;
  readAt: string | null;
  createdAt: string;
  mine: boolean;
}

interface ThreadRow {
  id: string;
  title: string;
  subject_id: string | null;
  subject_code: string | null;
  subject_name: string | null;
  staff_id: string;
  student_id: string;
  staff_name: string;
  staff_employee_id: string | null;
  student_name: string;
  student_register_number: string | null;
  last_message_preview: string | null;
  last_message_at: Date | string;
  unread_count: number;
  created_at: Date | string;
}

function toThreadSummary(row: ThreadRow, userId: string): InboxThreadSummary {
  const iAmStaffSide = row.staff_id === userId;
  return {
    id: row.id,
    title: row.title,
    subject: row.subject_id
      ? {
          id: row.subject_id,
          code: row.subject_code ?? "",
          name: row.subject_name ?? "",
        }
      : null,
    otherParty: iAmStaffSide
      ? {
          id: row.student_id,
          name: row.student_name,
          role: "student",
          registerNumber: row.student_register_number,
          employeeId: null,
        }
      : {
          id: row.staff_id,
          name: row.staff_name,
          role: "staff",
          registerNumber: null,
          employeeId: row.staff_employee_id,
        },
    lastMessagePreview: row.last_message_preview,
    lastMessageAt: toIso(row.last_message_at),
    unreadCount: row.unread_count,
    createdAt: toIso(row.created_at),
  };
}

const THREAD_SELECT = `
  SELECT t.id, t.title, t.subject_id,
         sub.subject_code, sub.subject_name,
         t.staff_id, t.student_id,
         staff.full_name AS staff_name,
         staff.employee_id AS staff_employee_id,
         student.full_name AS student_name,
         student.register_number AS student_register_number,
         lm.body AS last_message_preview,
         t.last_message_at, t.created_at,
         (SELECT COUNT(*)::int FROM inbox_messages m
           WHERE m.thread_id = t.id AND m.sender_id <> $1
             AND m.read_at IS NULL) AS unread_count
  FROM inbox_threads t
  JOIN users staff ON staff.id = t.staff_id
  JOIN users student ON student.id = t.student_id
  LEFT JOIN subjects sub ON sub.id = t.subject_id
  LEFT JOIN LATERAL (
    SELECT body FROM inbox_messages
    WHERE thread_id = t.id
    ORDER BY created_at DESC, id DESC LIMIT 1
  ) lm ON TRUE`;

export async function listInboxThreads(
  userId: string
): Promise<{ threads: InboxThreadSummary[]; unreadTotal: number }> {
  const result = await pool.query<ThreadRow>(
    `${THREAD_SELECT}
     WHERE t.staff_id = $1 OR t.student_id = $1
     ORDER BY t.last_message_at DESC
     LIMIT 200`,
    [userId]
  );
  const threads = result.rows.map((row) => toThreadSummary(row, userId));
  return {
    threads,
    unreadTotal: threads.reduce((sum, t) => sum + t.unreadCount, 0),
  };
}

/**
 * Who the caller may start a thread with. Scoped to shared subjects
 * (staff: students eligible for my subjects; student: staff assigned
 * to my eligible subjects), optionally narrowed to one subject.
 * Admins may message any active student.
 */
export async function listInboxContacts(
  userId: string,
  role: UserRole,
  subjectId?: unknown
): Promise<{ contacts: InboxContact[] }> {
  const hasSubject =
    subjectId !== undefined && subjectId !== null && subjectId !== "";

  if (role === "student") {
    const subjects = hasSubject
      ? [await assertStudentSubject(userId, subjectId)]
      : await listEligibleSubjects(userId);
    if (subjects.length === 0) return { contacts: [] };
    const result = await pool.query<{
      id: string;
      full_name: string;
      employee_id: string | null;
    }>(
      `SELECT DISTINCT u.id, u.full_name, u.employee_id
       FROM staff_subject_assignments ssa
       JOIN users u ON u.id = ssa.staff_id
       WHERE ssa.subject_id = ANY($1::uuid[]) AND ssa.is_active = TRUE
         AND u.is_active = TRUE AND u.role = 'staff'
       ORDER BY u.full_name ASC
       LIMIT 500`,
      [subjects.map((s) => s.id)]
    );
    return {
      contacts: result.rows.map((row) => ({
        id: row.id,
        name: row.full_name,
        role: "staff" as const,
        registerNumber: null,
        employeeId: row.employee_id,
      })),
    };
  }

  // staff / admin -> students
  if (hasSubject) {
    const subject = await loadOwnSubject(userId, role, subjectId);
    const roster = await eligibleRoster(subject.id);
    return {
      contacts: roster.map((student) => ({
        id: student.studentId,
        name: student.studentName,
        role: "student" as const,
        registerNumber: student.registerNumber,
        employeeId: null,
      })),
    };
  }
  if (role === "admin") {
    const result = await pool.query<{
      id: string;
      full_name: string;
      register_number: string | null;
    }>(
      `SELECT id, full_name, register_number FROM users
       WHERE role = 'student' AND is_active = TRUE
       ORDER BY full_name ASC LIMIT 500`
    );
    return {
      contacts: result.rows.map((row) => ({
        id: row.id,
        name: row.full_name,
        role: "student" as const,
        registerNumber: row.register_number,
        employeeId: null,
      })),
    };
  }
  const result = await pool.query<{
    id: string;
    full_name: string;
    register_number: string | null;
  }>(
    `SELECT DISTINCT u.id, u.full_name, u.register_number
     FROM users u
     JOIN subjects sub ON TRUE
     JOIN departments d ON d.id = sub.department_id
     JOIN semesters sem ON sem.id = sub.semester_id
     JOIN staff_subject_assignments ssa
       ON ssa.subject_id = sub.id AND ssa.staff_id = $1
      AND ssa.is_active = TRUE
     WHERE u.role = 'student' AND u.is_active = TRUE
       AND sub.is_active = TRUE
       AND u.semester = sem.semester_number
       AND (u.department_id = sub.department_id
            OR (u.department_id IS NULL
                AND LOWER(u.department) = LOWER(d.name)))
     ORDER BY u.full_name ASC
     LIMIT 500`,
    [userId]
  );
  return {
    contacts: result.rows.map((row) => ({
      id: row.id,
      name: row.full_name,
      role: "student" as const,
      registerNumber: row.register_number,
      employeeId: null,
    })),
  };
}

async function loadParticipantThread(
  userId: string,
  threadId: unknown
): Promise<InboxThreadSummary> {
  if (!isUuid(threadId)) throw new ValidationError("Invalid thread id");
  const result = await pool.query<ThreadRow>(
    `${THREAD_SELECT}
     WHERE t.id = $2 AND (t.staff_id = $1 OR t.student_id = $1)`,
    [userId, threadId]
  );
  if (!result.rows[0]) throw new NotFoundError("Conversation not found");
  return toThreadSummary(result.rows[0], userId);
}

export async function getInboxThread(
  userId: string,
  threadId: unknown
): Promise<{ thread: InboxThreadSummary; messages: InboxMessage[] }> {
  const thread = await loadParticipantThread(userId, threadId);
  const result = await pool.query<{
    id: string;
    thread_id: string;
    sender_id: string;
    sender_name: string;
    sender_role: UserRole;
    body: string;
    read_at: Date | string | null;
    created_at: Date | string;
  }>(
    `SELECT m.id, m.thread_id, m.sender_id, u.full_name AS sender_name,
            m.sender_role, m.body, m.read_at, m.created_at
     FROM inbox_messages m
     JOIN users u ON u.id = m.sender_id
     WHERE m.thread_id = $1
     ORDER BY m.created_at ASC, m.id ASC
     LIMIT 1000`,
    [thread.id]
  );
  return {
    thread,
    messages: result.rows.map((row) => ({
      id: row.id,
      threadId: row.thread_id,
      senderId: row.sender_id,
      senderName: row.sender_name,
      senderRole: row.sender_role,
      body: row.body,
      readAt: row.read_at ? toIso(row.read_at) : null,
      createdAt: toIso(row.created_at),
      mine: row.sender_id === userId,
    })),
  };
}

async function notifyInboxRecipient(
  recipientId: string,
  recipientRole: "staff" | "student",
  title: string,
  preview: string
): Promise<void> {
  // notifyUser never throws.
  await notifyUser(recipientId, {
    type: "general",
    title: `New inbox message: ${title}`.slice(0, 255),
    body: preview.slice(0, 500),
    link: recipientRole === "student" ? "/student/inbox" : "/staff/inbox",
  });
}

export async function createInboxThread(
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<{ thread: InboxThreadSummary; messages: InboxMessage[] }> {
  const check = validateInboxThreadInput(body);
  if (!check.ok) throw new ValidationError(check.error);
  const input = check.value;
  if (input.recipientId === userId) {
    throw new ValidationError("You cannot message yourself");
  }

  // Recipient must be in the caller's scoped contact list for the
  // chosen subject context (also proves subject access/eligibility).
  const { contacts } = await listInboxContacts(
    userId,
    role,
    input.subjectId ?? undefined
  );
  const recipient = contacts.find((c) => c.id === input.recipientId);
  if (!recipient) {
    throw new NotFoundError(
      role === "student"
        ? "Faculty member not found for your subjects"
        : "Student not found for your subjects"
    );
  }

  const staffId = role === "student" ? recipient.id : userId;
  const studentId = role === "student" ? userId : recipient.id;

  const client = await pool.connect();
  let threadId: string;
  try {
    await client.query("BEGIN");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO inbox_threads
         (subject_id, staff_id, student_id, created_by, title)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [input.subjectId, staffId, studentId, userId, input.title]
    );
    threadId = inserted.rows[0].id;
    await client.query(
      `INSERT INTO inbox_messages (thread_id, sender_id, sender_role, body)
       VALUES ($1, $2, $3, $4)`,
      [threadId, userId, role, input.body]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  await notifyInboxRecipient(
    recipient.id,
    recipient.role,
    input.title,
    input.body
  );
  return getInboxThread(userId, threadId);
}

export async function replyToInboxThread(
  userId: string,
  role: UserRole,
  threadId: unknown,
  body: Record<string, unknown>
): Promise<InboxMessage> {
  const check = validateMessageBody(body);
  if (!check.ok) throw new ValidationError(check.error);
  const thread = await loadParticipantThread(userId, threadId);

  const client = await pool.connect();
  let messageId: string;
  try {
    await client.query("BEGIN");
    const inserted = await client.query<{ id: string }>(
      `INSERT INTO inbox_messages (thread_id, sender_id, sender_role, body)
       VALUES ($1, $2, $3, $4)
       RETURNING id`,
      [thread.id, userId, role, check.value]
    );
    messageId = inserted.rows[0].id;
    await client.query(
      `UPDATE inbox_threads
       SET last_message_at = NOW(), updated_at = NOW()
       WHERE id = $1`,
      [thread.id]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }

  await notifyInboxRecipient(
    thread.otherParty.id,
    thread.otherParty.role,
    thread.title,
    check.value
  );

  const { messages } = await getInboxThread(userId, thread.id);
  return messages.find((m) => m.id === messageId) as InboxMessage;
}

export async function markInboxThreadRead(
  userId: string,
  threadId: unknown
): Promise<{ threadId: string; markedRead: number }> {
  const thread = await loadParticipantThread(userId, threadId);
  const result = await pool.query(
    `UPDATE inbox_messages
     SET read_at = NOW()
     WHERE thread_id = $1 AND sender_id <> $2 AND read_at IS NULL`,
    [thread.id, userId]
  );
  return { threadId: thread.id, markedRead: result.rowCount ?? 0 };
}
