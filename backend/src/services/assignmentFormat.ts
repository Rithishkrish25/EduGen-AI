import type {
  AssignmentRow,
  StudentPaperDetail,
  StudentPaperQuestion,
} from './assignmentGeneration.service';

/**
 * Shared formatting for every assignment download (individual PDF/DOCX,
 * ZIP copies of those, and the consolidated sheet) so all four exports
 * present the same institutional assignment format as the question paper.
 */

export const INSTITUTION_NAME = 'RAMCO INSTITUTE OF TECHNOLOGY';
export const INSTITUTION_TYPE = 'AN AUTONOMOUS INSTITUTE';

export interface AssignmentSubjectInfo {
  id: string;
  subject_name: string;
  subject_code: string;
  department_name?: string | null;
  semester?: number | null;
}

export type AssignmentUnitMap = Map<
  string,
  { unit_number: number; unit_title: string }
>;

const PURPOSE_LABELS: Record<string, string> = {
  iat_1: 'IAT 1',
  iat_2: 'IAT 2',
  general: 'General',
  syllabus: 'Syllabus',
};

export function purposeLabel(purpose: string): string {
  return PURPOSE_LABELS[purpose] ?? purpose;
}

/**
 * Format a due date as dd.mm.yyyy (the question-paper date style).
 * Accepts the raw values the export path can carry: an ISO date string
 * ("2026-12-24" or a full timestamp) or a Date object (the pg driver
 * returns DATE columns as Date at local midnight, so local getters are
 * used — UTC getters would shift the day in IST). Returns null when
 * there is no usable date; unrecognised strings pass through unchanged
 * rather than being dropped.
 */
export function formatAssignmentDate(
  value: string | Date | null | undefined,
): string | null {
  if (!value) return null;

  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    const day = String(value.getDate()).padStart(2, '0');
    const month = String(value.getMonth() + 1).padStart(2, '0');
    return `${day}.${month}.${value.getFullYear()}`;
  }

  const raw = String(value).trim();
  if (!raw) return null;

  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (iso) return `${iso[3]}.${iso[2]}.${iso[1]}`;

  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw;
  const day = String(parsed.getDate()).padStart(2, '0');
  const month = String(parsed.getMonth() + 1).padStart(2, '0');
  return `${day}.${month}.${parsed.getFullYear()}`;
}

export function romanSemester(n: number): string {
  const map: Record<number, string> = {
    1: 'I', 2: 'II', 3: 'III', 4: 'IV',
    5: 'V', 6: 'VI', 7: 'VII', 8: 'VIII',
  };
  return map[n] ?? String(n);
}

/** "DEPARTMENT OF ARTIFICIAL INTELLIGENCE AND DATA SCIENCE" (QP style). */
export function departmentHeading(
  departmentName: string | null | undefined,
): string | null {
  const cleaned = departmentName?.trim();
  if (!cleaned) return null;
  if (/^department\s+of\s+/i.test(cleaned)) return cleaned.toUpperCase();
  return `DEPARTMENT OF ${cleaned.toUpperCase()}`;
}

/** Branch name without any "Department of" prefix, for detail rows. */
export function branchName(
  departmentName: string | null | undefined,
): string | null {
  const cleaned = departmentName
    ?.trim()
    .replace(/^department\s+of\s+/i, '')
    .trim();
  return cleaned || null;
}

export function unitNumberFor(
  question: StudentPaperQuestion,
  unitMap: AssignmentUnitMap,
): number | null {
  const fromMap = unitMap.get(question.unitId)?.unit_number;
  if (typeof fromMap === 'number' && fromMap > 0) return fromMap;
  // Fallback: a stored unit title like "Unit 3 – ..." still carries it.
  const match = /unit\s*(\d+)/i.exec(question.unitTitle ?? '');
  return match ? Number(match[1]) : null;
}

export function unitTitleFor(
  question: StudentPaperQuestion,
  unitMap: AssignmentUnitMap,
): string | null {
  const info = unitMap.get(question.unitId);
  if (info?.unit_title?.trim()) {
    return `Unit ${info.unit_number} – ${info.unit_title.trim()}`;
  }
  const stored = question.unitTitle?.trim();
  return stored || null;
}

/**
 * Right-hand single-line question meta, question-paper style:
 * "(16 Marks) [CO1]". The CO number follows the unit number (CO1–CO5
 * map to Units I–V in the seeded syllabus). Parts are omitted when the
 * underlying value is unknown rather than guessed.
 */
export function questionMeta(
  question: StudentPaperQuestion,
  unitMap: AssignmentUnitMap,
): string {
  const parts: string[] = [];
  if (question.marks != null && question.marks > 0) {
    parts.push(
      `(${question.marks} ${question.marks === 1 ? 'Mark' : 'Marks'})`,
    );
  }
  const unit = unitNumberFor(question, unitMap);
  if (unit != null) parts.push(`[CO${unit}]`);
  return parts.join(' ');
}

export function questionTextOrPlaceholder(
  question: StudentPaperQuestion,
): string {
  return question.generationStatus === 'success' && question.questionText
    ? question.questionText.trim()
    : '——';
}

export function sortedQuestions(
  paper: StudentPaperDetail,
): StudentPaperQuestion[] {
  return [...paper.questions].sort(
    (a, b) => a.questionIndex - b.questionIndex,
  );
}

/** Sum of the marks actually printed on this student's paper. */
export function totalMarks(paper: StudentPaperDetail): number {
  return paper.questions.reduce(
    (sum, q) => sum + (q.marks != null && q.marks > 0 ? q.marks : 0),
    0,
  );
}

/**
 * Max marks for a consolidated sheet: only stated when every student's
 * paper carries the same total, so the sheet never claims a maximum
 * that some listed paper does not have.
 */
export function uniformTotalMarks(
  papers: StudentPaperDetail[],
): number | null {
  if (papers.length === 0) return null;
  const totals = papers.map(totalMarks);
  return totals.every((t) => t === totals[0]) && totals[0] > 0
    ? totals[0]
    : null;
}

export const DEFAULT_INSTRUCTIONS =
  'Answer all questions. Write neatly and submit the assignment on or before the due date.';

export function instructionsText(assignment: AssignmentRow): string {
  const stored = assignment.instructions?.trim();
  if (!stored) return DEFAULT_INSTRUCTIONS;
  // Staff sometimes type the label themselves; the sheet adds its own.
  return stored.replace(/^instructions?\s*:\s*/i, '');
}

/**
 * Detail-table rows shared by the individual sheet (with student rows)
 * and the consolidated sheet (without). Order mirrors the consolidated
 * reference template, with the student identity rows after the course.
 */
export function assignmentDetailRows(
  assignment: AssignmentRow,
  subject: AssignmentSubjectInfo,
  opts: { paper?: StudentPaperDetail; maxMarks?: number | null } = {},
): Array<[string, string]> {
  const rows: Array<[string, string]> = [];
  const branch = branchName(subject.department_name);

  if (subject.semester || branch) {
    const semesterPart = subject.semester
      ? `${romanSemester(subject.semester)} Semester`
      : null;
    const value = ['B.Tech', semesterPart, branch]
      .filter(Boolean)
      .join(', ')
      .replace(/, ([^,]*)$/, branch && semesterPart ? ' & $1' : ', $1');
    rows.push(['Degree, Semester & Branch', value]);
  }

  rows.push([
    'Course Code & Title',
    `${subject.subject_code} & ${subject.subject_name.toUpperCase()}`,
  ]);
  rows.push([
    'Assignment No. & Purpose',
    `${assignment.assignmentName} (${purposeLabel(assignment.purpose)})`,
  ]);

  if (opts.paper) {
    rows.push(['Name of the Student', opts.paper.studentName]);
    rows.push([
      'Register Number',
      opts.paper.registerNumber?.trim() || '—',
    ]);
  }

  const dueDate = formatAssignmentDate(
    assignment.dueDate as string | Date | null,
  );
  if (dueDate) rows.push(['Due Date', dueDate]);

  const maxMarks =
    opts.maxMarks ?? (opts.paper ? totalMarks(opts.paper) : null);
  if (maxMarks != null && maxMarks > 0) {
    rows.push(['Max. Marks', String(maxMarks)]);
  }

  return rows;
}
