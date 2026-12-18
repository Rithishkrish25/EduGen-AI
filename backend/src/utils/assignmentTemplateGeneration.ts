/**
 * assignmentTemplateGeneration.ts — syllabus-driven template fallback
 * for the Assignment Generator.
 *
 * The assignment pipeline used to depend entirely on (a) approved
 * document chunks mapped to the slot's unit and (b) a configured AI
 * provider. With no AI key (the normal free deployment) every slot
 * failed — e.g. AD3501, 10 students x 1 question: succeeded 0,
 * failed 10 — and with no unit-mapped chunks every slot failed as
 * `no_source_material`, even though the syllabus units/topics are
 * stored in the database.
 *
 * This module mirrors the question-paper path
 * (questionBank.service.ts `buildTemplateCandidates`): questions are
 * generated in one batch for ALL pending slots from the stored
 * syllabus unit topics, so per-student uniqueness is enforced across
 * the whole assignment (exact + similarity exclusion against every
 * other student's question and against already-succeeded questions
 * when regenerating failed slots), with subtopic/facet + angle +
 * scenario variation from templateQuestionGenerator /
 * questionPaperSets. Marks come from the blueprint slot; a slot
 * without marks uses the long-form assignment default for stem depth
 * and the answer-key breakdown only (stored marks stay untouched).
 *
 * Pure module: no DB/env imports, so it is unit-testable directly.
 */

import {
  assignSubtopicAngles,
  expandUnitSubtopics,
  QuestionAngle,
} from "./questionPaperSets";
import {
  generateTemplateQuestions,
  TemplateBloomLevel,
  TemplateQuestion,
} from "./templateQuestionGenerator";

/** Stem-depth / answer-key marks for a blueprint slot with no marks. */
export const DEFAULT_ASSIGNMENT_MARKS = 16;

export interface AssignmentTemplateSlot {
  /** Stable caller key, e.g. the question row id. */
  slotKey: string;
  unitId: string;
  /** Blueprint marks; null/undefined -> DEFAULT_ASSIGNMENT_MARKS. */
  marks?: number | null;
  /** Blueprint question type (questionType.constants), if set. */
  questionType?: string | null;
}

export interface AssignmentUnitTopics {
  unitTitle: string;
  unitDescription?: string | null;
  topics: Array<{ name: string; description?: string | null }>;
}

export interface AssignmentTemplateResult extends TemplateQuestion {
  slotKey: string;
  /** Marks actually used (blueprint marks or the default). */
  marks: number;
}

/**
 * Blueprint question type -> template angles that fit it, rotated per
 * occurrence so students still get varied angles. Types not listed
 * (theory / unset) keep the subtopic/angle rotation untouched.
 */
const QUESTION_TYPE_ANGLES: Record<string, QuestionAngle[]> = {
  problem_solving: ["apply", "numerical", "scenario"],
  program_writing: ["design", "apply", "scenario"],
  given_program_output: ["apply", "numerical"],
  given_program_explain: ["define", "apply"],
  debug: ["apply", "justify", "scenario"],
  algorithm: ["design", "apply", "define"],
  numerical: ["numerical", "apply"],
  derivation: ["numerical", "define", "justify"],
  trace: ["apply", "numerical"],
};

/**
 * Bloom level from marks band (+ question type nudge). The assignment
 * blueprint carries no CO/Bloom, so long-form theory slots rotate
 * L4 -> L3 -> L5 -> L6 by occurrence: each level pulls the template
 * generator towards different angles (compare/analyse, apply,
 * evaluate, design), which is what makes 10 students' questions
 * genuinely varied instead of one angle replayed per topic.
 */
const LONG_THEORY_BLOOM_ROTATION: TemplateBloomLevel[] = [
  "L4",
  "L3",
  "L5",
  "L6",
];

export function assignmentBloomLevel(
  marks: number,
  questionType?: string | null,
  occurrence = 0
): TemplateBloomLevel {
  if (marks <= 2) return "L1";
  if (marks <= 7) {
    return questionType && questionType !== "theory" ? "L3" : "L2";
  }
  if (questionType === "program_writing" || questionType === "algorithm") {
    return "L6";
  }
  if (
    questionType === "problem_solving" ||
    questionType === "numerical" ||
    questionType === "derivation" ||
    questionType === "trace" ||
    questionType === "debug"
  ) {
    return "L3";
  }
  return LONG_THEORY_BLOOM_ROTATION[
    Math.abs(occurrence) % LONG_THEORY_BLOOM_ROTATION.length
  ];
}

/**
 * Generate one unique template question per slot, in slot order.
 * Returns a Map keyed by slotKey; a slot is absent only when its
 * unit has no usable topic/title at all or every stem/topic/angle
 * combination repeats an excluded text even after retrying with a
 * deeper facet expansion — the caller then marks that slot failed
 * honestly instead of duplicating another student's question.
 *
 * `excludeTexts` carries already-succeeded question texts (the
 * Regenerate Failed case) so regenerated questions never repeat a
 * question another student already has.
 */
export function generateAssignmentTemplateQuestions(input: {
  slots: AssignmentTemplateSlot[];
  unitsById: ReadonlyMap<string, AssignmentUnitTopics>;
  excludeTexts?: string[];
}): Map<string, AssignmentTemplateResult> {
  const results = new Map<string, AssignmentTemplateResult>();
  if (input.slots.length === 0) return results;

  const taken: string[] = [...(input.excludeTexts ?? [])];

  // Subtopic + angle assignment across every slot of a unit first, so
  // students spread over subtopics/angles least-used-first regardless
  // of marks grouping below.
  const slotsByUnit = new Map<string, AssignmentTemplateSlot[]>();
  for (const slot of input.slots) {
    const list = slotsByUnit.get(slot.unitId) ?? [];
    list.push(slot);
    slotsByUnit.set(slot.unitId, list);
  }

  const variationBySlot = new Map<
    string,
    { subtopic: string; angle: QuestionAngle }
  >();
  const topicsByUnit = new Map<string, string[]>();

  for (const [unitId, unitSlots] of slotsByUnit) {
    const unit = input.unitsById.get(unitId);
    if (!unit) continue;
    // Expand beyond the slot count so retries / similarity exclusion
    // still have fresh facet subtopics to draw from.
    const expansion = expandUnitSubtopics({
      unitId,
      unitTitle: unit.unitTitle,
      unitDescription: unit.unitDescription ?? null,
      topics: unit.topics.map((topic) => ({
        name: topic.name,
        description: topic.description ?? null,
      })),
      targetCount: Math.max(24, unitSlots.length * 3),
    });
    topicsByUnit.set(
      unitId,
      expansion.map((entry) => entry.subtopic)
    );
    const assignments = assignSubtopicAngles(
      unitSlots.map((slot) => ({
        unitId,
        marks: slot.marks ?? DEFAULT_ASSIGNMENT_MARKS,
      })),
      new Map([[unitId, expansion]]),
      { offset: taken.length }
    );
    const typeOccurrence = new Map<string, number>();
    unitSlots.forEach((slot, index) => {
      const assignment = assignments[index];
      let angle = assignment.angle;
      const typeAngles = slot.questionType
        ? QUESTION_TYPE_ANGLES[slot.questionType]
        : undefined;
      if (typeAngles && typeAngles.length > 0) {
        const occurrence = typeOccurrence.get(slot.questionType!) ?? 0;
        typeOccurrence.set(slot.questionType!, occurrence + 1);
        angle = typeAngles[occurrence % typeAngles.length];
      }
      variationBySlot.set(slot.slotKey, {
        subtopic: assignment.subtopic,
        angle,
      });
    });
  }

  // generateTemplateQuestions works per marks/Bloom band, so group
  // slots by (unit, marks, bloom); exclusion accumulates across
  // groups, keeping the whole assignment repeat-free.
  const bloomBySlot = new Map<string, TemplateBloomLevel>();
  const bloomOccurrence = new Map<string, number>();
  for (const slot of input.slots) {
    const marks =
      slot.marks && slot.marks > 0 ? slot.marks : DEFAULT_ASSIGNMENT_MARKS;
    const occurrenceKey = `${slot.unitId}|${marks}|${slot.questionType ?? ""}`;
    const occurrence = bloomOccurrence.get(occurrenceKey) ?? 0;
    bloomOccurrence.set(occurrenceKey, occurrence + 1);
    bloomBySlot.set(
      slot.slotKey,
      assignmentBloomLevel(marks, slot.questionType, occurrence)
    );
  }

  const groups = new Map<string, AssignmentTemplateSlot[]>();
  for (const slot of input.slots) {
    const marks =
      slot.marks && slot.marks > 0 ? slot.marks : DEFAULT_ASSIGNMENT_MARKS;
    const key = `${slot.unitId}|${marks}|${bloomBySlot.get(slot.slotKey)}`;
    const list = groups.get(key) ?? [];
    list.push(slot);
    groups.set(key, list);
  }

  let groupIndex = 0;
  for (const groupSlots of groups.values()) {
    groupIndex += 1;
    const first = groupSlots[0];
    const topics = topicsByUnit.get(first.unitId) ?? [];
    if (topics.length === 0) continue;
    const marks =
      first.marks && first.marks > 0
        ? first.marks
        : DEFAULT_ASSIGNMENT_MARKS;
    const bloomLevel = bloomBySlot.get(first.slotKey) ?? "L4";

    let remaining = [...groupSlots];
    // Retry with rotated seeds if similarity exclusion starved the
    // first pass; each retry re-asks only for the unfilled slots.
    for (let attempt = 0; attempt < 4 && remaining.length > 0; attempt += 1) {
      const generated = generateTemplateQuestions({
        topics,
        marks,
        bloomLevel,
        count: remaining.length,
        variations: remaining
          .map((slot) => variationBySlot.get(slot.slotKey))
          .filter(
            (variation): variation is { subtopic: string; angle: QuestionAngle } =>
              Boolean(variation)
          ),
        excludeTexts: taken,
        seedOffset: taken.length + groupIndex * 7 + attempt * 13,
      });
      if (generated.length === 0) break;
      generated.forEach((question, index) => {
        const slot = remaining[index];
        results.set(slot.slotKey, { ...question, slotKey: slot.slotKey, marks });
        taken.push(question.questionText);
      });
      remaining = remaining.slice(generated.length);
    }
  }

  return results;
}
