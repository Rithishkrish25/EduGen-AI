/**
 * Auto-filled exam title for the question-paper wizard.
 *
 * Built from regulation + IAT number + subject, e.g.
 * "Internal Assessment Test I - AD3501 Deep Learning". The field stays
 * editable: once the user types a custom title it is kept, and the
 * auto title only updates while the field still holds an auto value.
 */

export interface ExamTitleInput {
  /** "2021" | "2025" | "2026" | "custom" (or empty). */
  regulation?: string | null;
  /** IAT number, "I" or "II". */
  internalTestNumber?: string | null;
  examType?: string | null;
  subjectCode?: string | null;
  subjectName?: string | null;
}

export const EXAM_TITLE_PLACEHOLDER =
  "e.g. Internal Assessment Test I - AD3501 Deep Learning";

export function buildAutoExamTitle(input: ExamTitleInput): string {
  const subject = [input.subjectCode?.trim(), input.subjectName?.trim()]
    .filter(Boolean)
    .join(" ");
  if (!subject) return "";

  const regulation = input.regulation?.trim();
  const isRegulationPreset =
    regulation === "2021" || regulation === "2025" || regulation === "2026";
  const examType = input.examType?.trim() ?? "";
  const iat = input.internalTestNumber?.trim() || "I";

  const base =
    isRegulationPreset || /internal assessment/i.test(examType) || !examType
      ? `Internal Assessment Test ${iat}`
      : examType;
  return `${base} - ${subject}`;
}

/**
 * A title counts as custom when the user typed something that is not
 * the current auto title. Clearing the field re-enables auto-fill.
 */
export function isCustomExamTitle(
  value: string,
  autoTitle: string
): boolean {
  const trimmed = value.trim();
  return trimmed.length > 0 && trimmed !== autoTitle.trim();
}
