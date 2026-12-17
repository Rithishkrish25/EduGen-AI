import { isUuid } from "./validation";

/**
 * Pure helpers for Canvas extras (Task C): outcome mastery maths,
 * module/inbox input validation and completion summaries. No DB or
 * Express imports so backend/tests/canvasExtra.test.ts can exercise
 * the rules directly.
 */

export type AssessmentType = "assignment" | "quiz";
export type ModuleItemType = "resource" | "assignment" | "quiz";
export type ModuleStatus = "draft" | "published";
export type MasteryLevel =
  | "no_evidence"
  | "beginning"
  | "developing"
  | "proficient"
  | "mastered";

export const MASTERY_LEVELS: MasteryLevel[] = [
  "no_evidence",
  "beginning",
  "developing",
  "proficient",
  "mastered",
];

/**
 * Mastery bands (documented in the UI legend):
 *   >= 85 mastered · 70–84.9 proficient · 50–69.9 developing ·
 *   < 50 beginning · no graded evidence yet = no_evidence.
 */
export function masteryLevel(percentage: number | null): MasteryLevel {
  if (percentage === null || !Number.isFinite(percentage)) {
    return "no_evidence";
  }
  if (percentage >= 85) return "mastered";
  if (percentage >= 70) return "proficient";
  if (percentage >= 50) return "developing";
  return "beginning";
}

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export interface MasteryEvidence {
  earned: number;
  possible: number;
  /** Relative weight of the assessment (link weight; 1 = default). */
  weight: number;
}

export interface MasteryResult {
  /** Weighted average of per-assessment percentages, 1 decimal. */
  percentage: number | null;
  level: MasteryLevel;
  evidenceCount: number;
  earned: number;
  possible: number;
}

/**
 * CO mastery from graded evidence. Each assessment contributes its own
 * percentage (earned/possible) weighted by its link weight, so a
 * 100-mark assignment does not automatically swamp a 10-question quiz
 * unless staff raise its weight. Evidence with possible <= 0 or a
 * non-positive weight is ignored; earned is clamped to [0, possible].
 */
export function computeMastery(evidence: MasteryEvidence[]): MasteryResult {
  let weightedSum = 0;
  let weightTotal = 0;
  let earned = 0;
  let possible = 0;
  let count = 0;
  for (const item of evidence) {
    if (
      !Number.isFinite(item.earned) ||
      !Number.isFinite(item.possible) ||
      !Number.isFinite(item.weight) ||
      item.possible <= 0 ||
      item.weight <= 0
    ) {
      continue;
    }
    const clampedEarned = Math.min(Math.max(item.earned, 0), item.possible);
    weightedSum += (clampedEarned / item.possible) * 100 * item.weight;
    weightTotal += item.weight;
    earned += clampedEarned;
    possible += item.possible;
    count += 1;
  }
  const percentage =
    weightTotal > 0 ? round1(weightedSum / weightTotal) : null;
  return {
    percentage,
    level: masteryLevel(percentage),
    evidenceCount: count,
    earned: round1(earned),
    possible: round1(possible),
  };
}

/** Average of the non-null percentages, 1 decimal; null when none. */
export function averagePercentage(
  values: Array<number | null>
): number | null {
  const present = values.filter(
    (value): value is number => value !== null && Number.isFinite(value)
  );
  if (present.length === 0) return null;
  return round1(present.reduce((sum, value) => sum + value, 0) / present.length);
}

export function masteryDistribution(
  levels: MasteryLevel[]
): Record<MasteryLevel, number> {
  const distribution: Record<MasteryLevel, number> = {
    no_evidence: 0,
    beginning: 0,
    developing: 0,
    proficient: 0,
    mastered: 0,
  };
  for (const level of levels) distribution[level] += 1;
  return distribution;
}

/* ------------------------------------------------------------------ */
/* Validation                                                          */
/* ------------------------------------------------------------------ */

type Check<T> = { ok: true; value: T } | { ok: false; error: string };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function cleanText(
  value: unknown,
  label: string,
  maxLength: number,
  required: boolean
): Check<string | null> {
  if (value === undefined || value === null || value === "") {
    return required
      ? { ok: false, error: `${label} is required` }
      : { ok: true, value: null };
  }
  if (typeof value !== "string") {
    return { ok: false, error: `${label} must be text` };
  }
  const trimmed = value.trim();
  if (required && trimmed.length === 0) {
    return { ok: false, error: `${label} is required` };
  }
  if (trimmed.length > maxLength) {
    return { ok: false, error: `${label} must be at most ${maxLength} characters` };
  }
  return { ok: true, value: trimmed.length === 0 ? null : trimmed };
}

export interface OutcomeLinkInput {
  courseOutcomeId: string;
  assessmentType: AssessmentType;
  assessmentId: string;
  weight: number;
}

export function validateOutcomeLinkInput(body: unknown): Check<OutcomeLinkInput> {
  const input = asRecord(body);
  if (!isUuid(input.courseOutcomeId)) {
    return { ok: false, error: "Invalid courseOutcomeId" };
  }
  if (input.assessmentType !== "assignment" && input.assessmentType !== "quiz") {
    return { ok: false, error: "assessmentType must be assignment or quiz" };
  }
  if (!isUuid(input.assessmentId)) {
    return { ok: false, error: "Invalid assessmentId" };
  }
  const weight =
    input.weight === undefined || input.weight === null ? 1 : Number(input.weight);
  if (!Number.isFinite(weight) || weight <= 0 || weight > 10) {
    return { ok: false, error: "weight must be greater than 0 and at most 10" };
  }
  return {
    ok: true,
    value: {
      courseOutcomeId: input.courseOutcomeId,
      assessmentType: input.assessmentType,
      assessmentId: input.assessmentId,
      weight: Math.round(weight * 100) / 100,
    },
  };
}

export interface ModuleInput {
  title: string;
  description: string | null;
  status: ModuleStatus;
}

export function validateModuleInput(
  body: unknown,
  partial: boolean
): Check<Partial<ModuleInput>> {
  const input = asRecord(body);
  const value: Partial<ModuleInput> = {};
  if (!partial || input.title !== undefined) {
    const title = cleanText(input.title, "title", 255, true);
    if (!title.ok) return title;
    value.title = title.value as string;
  }
  if (!partial || input.description !== undefined) {
    const description = cleanText(input.description, "description", 5000, false);
    if (!description.ok) return description;
    value.description = description.value;
  }
  if (!partial || input.status !== undefined) {
    const status = input.status ?? "draft";
    if (status !== "draft" && status !== "published") {
      return { ok: false, error: "status must be draft or published" };
    }
    value.status = status;
  }
  if (partial && Object.keys(value).length === 0) {
    return { ok: false, error: "Nothing to update" };
  }
  return { ok: true, value };
}

export interface ModuleItemInput {
  itemType: ModuleItemType;
  targetId: string;
  title: string | null;
  isRequired: boolean;
}

export function validateModuleItemInput(body: unknown): Check<ModuleItemInput> {
  const input = asRecord(body);
  if (
    input.itemType !== "resource" &&
    input.itemType !== "assignment" &&
    input.itemType !== "quiz"
  ) {
    return { ok: false, error: "itemType must be resource, assignment or quiz" };
  }
  const targetId = input.targetId ?? input.resourceId ?? input.assignmentId ?? input.quizId;
  if (!isUuid(targetId)) {
    return { ok: false, error: "Invalid targetId" };
  }
  const title = cleanText(input.title, "title", 255, false);
  if (!title.ok) return title;
  if (input.isRequired !== undefined && typeof input.isRequired !== "boolean") {
    return { ok: false, error: "isRequired must be true or false" };
  }
  return {
    ok: true,
    value: {
      itemType: input.itemType,
      targetId,
      title: title.value,
      isRequired: input.isRequired ?? true,
    },
  };
}

export interface ModuleItemPatch {
  title?: string | null;
  isRequired?: boolean;
}

export function validateModuleItemPatch(body: unknown): Check<ModuleItemPatch> {
  const input = asRecord(body);
  const value: ModuleItemPatch = {};
  if (input.title !== undefined) {
    const title = cleanText(input.title, "title", 255, false);
    if (!title.ok) return title;
    value.title = title.value;
  }
  if (input.isRequired !== undefined) {
    if (typeof input.isRequired !== "boolean") {
      return { ok: false, error: "isRequired must be true or false" };
    }
    value.isRequired = input.isRequired;
  }
  if (Object.keys(value).length === 0) {
    return { ok: false, error: "Nothing to update" };
  }
  return { ok: true, value };
}

/** Ordered id list for reorder endpoints: unique UUIDs, 1..500 entries. */
export function validateOrderedIds(body: unknown): Check<string[]> {
  const input = asRecord(body);
  const ids = input.orderedIds;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > 500) {
    return { ok: false, error: "orderedIds must be a non-empty list" };
  }
  if (!ids.every((id) => isUuid(id))) {
    return { ok: false, error: "orderedIds must contain valid ids" };
  }
  if (new Set(ids).size !== ids.length) {
    return { ok: false, error: "orderedIds must not contain duplicates" };
  }
  return { ok: true, value: ids as string[] };
}

export interface InboxThreadInput {
  recipientId: string;
  subjectId: string | null;
  title: string;
  body: string;
}

export function validateInboxThreadInput(body: unknown): Check<InboxThreadInput> {
  const input = asRecord(body);
  if (!isUuid(input.recipientId)) {
    return { ok: false, error: "Invalid recipientId" };
  }
  if (
    input.subjectId !== undefined &&
    input.subjectId !== null &&
    input.subjectId !== "" &&
    !isUuid(input.subjectId)
  ) {
    return { ok: false, error: "Invalid subjectId" };
  }
  const title = cleanText(input.title, "title", 255, true);
  if (!title.ok) return title;
  const message = cleanText(input.body, "body", 5000, true);
  if (!message.ok) return message;
  return {
    ok: true,
    value: {
      recipientId: input.recipientId,
      subjectId: isUuid(input.subjectId) ? input.subjectId : null,
      title: title.value as string,
      body: message.value as string,
    },
  };
}

export function validateMessageBody(body: unknown): Check<string> {
  const input = asRecord(body);
  const message = cleanText(input.body, "body", 5000, true);
  if (!message.ok) return message;
  return { ok: true, value: message.value as string };
}

/* ------------------------------------------------------------------ */
/* Completion summaries                                                */
/* ------------------------------------------------------------------ */

export interface CompletionSummary {
  completed: number;
  total: number;
  /** 0..100, 1 decimal; 0 when there is nothing required. */
  percentage: number;
}

/** Progress over required items only (optional items never block). */
export function completionSummary(
  items: Array<{ isRequired: boolean; completed: boolean }>
): CompletionSummary {
  const required = items.filter((item) => item.isRequired);
  const completed = required.filter((item) => item.completed).length;
  return {
    completed,
    total: required.length,
    percentage:
      required.length === 0
        ? 0
        : round1((completed / required.length) * 100),
  };
}

/**
 * Staff-side module completion: average per-student required-item
 * progress plus how many students finished every required item.
 * `perStudent` holds each eligible student's completed required count.
 */
export function moduleCompletionAggregate(
  perStudentCompletedRequired: number[],
  requiredTotal: number
): {
  eligibleStudents: number;
  fullyCompletedStudents: number;
  averagePercentage: number;
} {
  const eligibleStudents = perStudentCompletedRequired.length;
  if (eligibleStudents === 0 || requiredTotal === 0) {
    return {
      eligibleStudents,
      fullyCompletedStudents: 0,
      averagePercentage: 0,
    };
  }
  const fullyCompletedStudents = perStudentCompletedRequired.filter(
    (count) => count >= requiredTotal
  ).length;
  const average =
    perStudentCompletedRequired.reduce(
      (sum, count) => sum + Math.min(count, requiredTotal) / requiredTotal,
      0
    ) / eligibleStudents;
  return {
    eligibleStudents,
    fullyCompletedStudents,
    averagePercentage: round1(average * 100),
  };
}
