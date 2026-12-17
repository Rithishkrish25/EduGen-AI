/**
 * Cross-set disjointness + subtopic expansion for question papers.
 *
 * Pure helpers (no DB / network) so the rules are unit-testable:
 *  - 2+ sets (Set A/B/C...) must be STRICTLY disjoint: a question may not
 *    repeat across sets by bank id, by normalised text, or as a near
 *    duplicate (token-Jaccard similarity at/above the threshold).
 *  - A unit with only a few syllabus topics must still yield many
 *    questions: topics are expanded into subtopics (syllabus/material
 *    structure first, deterministic keyword/facet expansion otherwise,
 *    cached) and each slot is assigned a subtopic + a varied angle
 *    (define / compare / apply / numerical / scenario / design / justify).
 *
 * The stateful generation flow lives in
 * services/questionPaperGeneration.service.ts; this module only decides
 * what counts as a repeat, which subtopic/angle a slot targets, and how
 * the validation-report coverage/overlap blocks are computed.
 */
import { createHash } from "crypto";
import {
  normalizeQuestionForDedupe,
  tokenJaccardSimilarity,
} from "./freeQuotaGeneration";

export { normalizeQuestionForDedupe, tokenJaccardSimilarity };

/**
 * Token-Jaccard at/above which two questions count as the same question
 * for cross-set purposes. Stricter than the historical 0.78 near-duplicate
 * bar: a paraphrase that only swaps the command verb or a value lands
 * well above 0.72, while a genuinely different angle on the same
 * subtopic (define vs numerical vs scenario) stays below it.
 */
export const CROSS_SET_SIMILARITY_THRESHOLD = 0.72;

export type QuestionAngle =
  | "define"
  | "compare"
  | "apply"
  | "numerical"
  | "scenario"
  | "design"
  | "justify";

export const QUESTION_ANGLES: readonly QuestionAngle[] = [
  "define",
  "compare",
  "apply",
  "numerical",
  "scenario",
  "design",
  "justify",
];

export const QUESTION_ANGLE_GUIDANCE: Record<QuestionAngle, string> = {
  define:
    "Ask for a precise definition, purpose and key properties/terminology of the subtopic.",
  compare:
    "Ask for a structured comparison/distinction (criteria, similarities, differences, when to prefer each).",
  apply:
    "Ask the student to apply the subtopic to a concrete task, procedure or worked situation.",
  numerical:
    "Ask a numerical/problem-solving question with specific values; use different values AND a different context from any already-used question.",
  scenario:
    "Frame a realistic scenario/case and ask the student to analyse or solve it using the subtopic; change the context, not just names/values.",
  design:
    "Ask the student to design/propose a solution, model, algorithm or system using the subtopic, with justification of choices.",
  justify:
    "Ask the student to evaluate/justify a claim, choice or trade-off about the subtopic with reasons and limitations.",
};

export function isQuestionAngle(value: unknown): value is QuestionAngle {
  return (
    typeof value === "string" &&
    (QUESTION_ANGLES as readonly string[]).includes(value)
  );
}

/** Best-effort angle inference for bank rows saved before angles existed. */
export function inferQuestionAngle(text: string): QuestionAngle {
  const value = ` ${normalizeQuestionForDedupe(text)} `;
  if (/\b(design|propose|develop|construct|formulate|create)\b/.test(value))
    return "design";
  if (/\b(compare|contrast|distinguish|differentiate|difference)\b/.test(value))
    return "compare";
  if (/\b(justify|evaluate|assess|criticise|criticize|recommend)\b/.test(value))
    return "justify";
  if (/\b(calculate|compute|solve|determine the value|numerical)\b/.test(value) || /\d/.test(value))
    return "numerical";
  if (/\b(scenario|case study|suppose|a company|a hospital|a college)\b/.test(value))
    return "scenario";
  if (/\b(apply|application|implement|use .* to|using)\b/.test(value))
    return "apply";
  return "define";
}

/* ------------------------------------------------------------------ */
/* Cross-set disjointness                                              */
/* ------------------------------------------------------------------ */

export interface SetQuestionLike {
  /** Bank id when known (question_bank_id); null for unsaved/demo rows. */
  id?: string | null;
  questionBankId?: string | null;
  text: string;
}

export type CrossSetConflictReason =
  | "shared_question_id"
  | "exact_normalized_text"
  | "near_duplicate_similarity";

export interface CrossSetConflict {
  reason: CrossSetConflictReason;
  /** Token-Jaccard similarity for near-duplicates, 1 for exact/id matches. */
  similarity: number;
  matchedText: string;
  matchedId: string | null;
}

/**
 * Shared "already used in an earlier set (or earlier in this set)" tracker.
 * One instance is shared across every set of a generation run, so Set B
 * can never draw what Set A used — by id, normalised text, or similarity.
 */
export class CrossSetQuestionTracker {
  private readonly usedIds = new Set<string>();
  private readonly usedNormalized = new Set<string>();
  private readonly usedTexts: string[] = [];

  constructor(
    private readonly threshold = CROSS_SET_SIMILARITY_THRESHOLD
  ) {}

  get size(): number {
    return this.usedTexts.length;
  }

  get ids(): ReadonlySet<string> {
    return this.usedIds;
  }

  get texts(): readonly string[] {
    return this.usedTexts;
  }

  /** Why `candidate` would repeat an earlier question, or null if disjoint. */
  conflictFor(candidate: SetQuestionLike): CrossSetConflict | null {
    const candidateId = candidate.questionBankId ?? candidate.id ?? null;
    if (candidateId && this.usedIds.has(candidateId)) {
      return {
        reason: "shared_question_id",
        similarity: 1,
        matchedText: candidate.text,
        matchedId: candidateId,
      };
    }
    const normalized = normalizeQuestionForDedupe(candidate.text);
    if (!normalized) {
      return {
        reason: "exact_normalized_text",
        similarity: 1,
        matchedText: candidate.text,
        matchedId: candidateId,
      };
    }
    if (this.usedNormalized.has(normalized)) {
      const matched =
        this.usedTexts.find(
          (text) => normalizeQuestionForDedupe(text) === normalized
        ) ?? candidate.text;
      return {
        reason: "exact_normalized_text",
        similarity: 1,
        matchedText: matched,
        matchedId: candidateId,
      };
    }
    for (const used of this.usedTexts) {
      const similarity = tokenJaccardSimilarity(candidate.text, used);
      if (similarity >= this.threshold) {
        return {
          reason: "near_duplicate_similarity",
          similarity,
          matchedText: used,
          matchedId: candidateId,
        };
      }
    }
    return null;
  }

  isDisjoint(candidate: SetQuestionLike): boolean {
    return this.conflictFor(candidate) === null;
  }

  /**
   * Record a question as used. Returns the conflict instead of recording
   * when it would repeat an earlier question (caller must not use it).
   */
  add(candidate: SetQuestionLike): CrossSetConflict | null {
    const conflict = this.conflictFor(candidate);
    if (conflict) return conflict;
    const candidateId = candidate.questionBankId ?? candidate.id ?? null;
    if (candidateId) this.usedIds.add(candidateId);
    this.usedNormalized.add(normalizeQuestionForDedupe(candidate.text));
    this.usedTexts.push(candidate.text);
    return null;
  }
}

export interface CrossSetPairOverlap {
  setA: string;
  setB: string;
  overlapCount: number;
  sharedQuestionIds: string[];
  exactTextMatches: number;
  nearDuplicateMatches: number;
  maxSimilarity: number;
}

export interface CrossSetOverlapReport {
  /** Total conflicting question pairs across different sets. Must be 0. */
  overlapCount: number;
  disjoint: boolean;
  similarityThreshold: number;
  comparedSets: string[];
  pairs: CrossSetPairOverlap[];
  message: string;
}

/**
 * Cross-set overlap for the validation report. Counts, for every pair of
 * different sets, shared bank ids + exact normalised-text matches +
 * near-duplicates (token-Jaccard >= threshold). A correct generation run
 * always reports overlapCount = 0 / disjoint = true.
 */
export function computeCrossSetOverlap(
  sets: Array<{ setName: string; questions: SetQuestionLike[] }>,
  threshold = CROSS_SET_SIMILARITY_THRESHOLD
): CrossSetOverlapReport {
  const pairs: CrossSetPairOverlap[] = [];
  let overlapCount = 0;

  for (let a = 0; a < sets.length; a += 1) {
    for (let b = a + 1; b < sets.length; b += 1) {
      const sharedQuestionIds: string[] = [];
      let exactTextMatches = 0;
      let nearDuplicateMatches = 0;
      let maxSimilarity = 0;

      for (const questionA of sets[a].questions) {
        const idA = questionA.questionBankId ?? questionA.id ?? null;
        const normalizedA = normalizeQuestionForDedupe(questionA.text);
        for (const questionB of sets[b].questions) {
          const idB = questionB.questionBankId ?? questionB.id ?? null;
          if (idA && idB && idA === idB) {
            if (!sharedQuestionIds.includes(idA)) sharedQuestionIds.push(idA);
            maxSimilarity = 1;
            continue;
          }
          if (
            normalizedA &&
            normalizedA === normalizeQuestionForDedupe(questionB.text)
          ) {
            exactTextMatches += 1;
            maxSimilarity = 1;
            continue;
          }
          const similarity = tokenJaccardSimilarity(
            questionA.text,
            questionB.text
          );
          maxSimilarity = Math.max(maxSimilarity, similarity);
          if (similarity >= threshold) nearDuplicateMatches += 1;
        }
      }

      const pairOverlap =
        sharedQuestionIds.length + exactTextMatches + nearDuplicateMatches;
      overlapCount += pairOverlap;
      pairs.push({
        setA: sets[a].setName,
        setB: sets[b].setName,
        overlapCount: pairOverlap,
        sharedQuestionIds,
        exactTextMatches,
        nearDuplicateMatches,
        maxSimilarity: Math.round(maxSimilarity * 1000) / 1000,
      });
    }
  }

  const comparedSets = sets.map((set) => set.setName);
  return {
    overlapCount,
    disjoint: overlapCount === 0,
    similarityThreshold: threshold,
    comparedSets,
    pairs,
    message:
      sets.length < 2
        ? "Single set generated; no other set to overlap with (cross-set overlap = 0)."
        : overlapCount === 0
          ? `Sets ${comparedSets.join(", ")} are strictly disjoint: no shared question id, exact text or near-duplicate (token-Jaccard >= ${threshold}) across sets (cross-set overlap = 0).`
          : `Cross-set overlap detected: ${overlapCount} conflicting question pair(s) across sets ${comparedSets.join(", ")}. Do not approve these sets until the repeated questions are replaced.`,
  };
}

/** Clear block/warn message when disjoint sets cannot be completed. */
export function insufficientUniqueQuestionsMessage(input: {
  setName?: string | null;
  missingCount: number;
  slotLabels?: string[];
  sourceLabel?: string | null;
}): string {
  const where = input.setName ? ` for ${input.setName}` : "";
  const slots =
    input.slotLabels && input.slotLabels.length > 0
      ? ` (${input.slotLabels.join(", ")})`
      : "";
  const source = input.sourceLabel ? ` from ${input.sourceLabel}` : "";
  return (
    `Could not complete strictly disjoint question sets${where}: ` +
    `${input.missingCount} unique question(s)${slots} could not be filled${source} ` +
    `without repeating a question (same bank id, exact text, or near-duplicate) ` +
    `already used in another set. No repeated question was substituted. ` +
    `Add more approved bank questions/material, reduce the number of sets, ` +
    `or generate again so new questions can be created.`
  );
}

/* ------------------------------------------------------------------ */
/* Subtopic expansion                                                  */
/* ------------------------------------------------------------------ */

export type SubtopicSource =
  | "syllabus_topic"
  | "material_heading"
  | "keyword_expansion";

export interface ExpandedSubtopic {
  key: string;
  unitId: string | null;
  topicId: string | null;
  topic: string;
  subtopic: string;
  source: SubtopicSource;
}

export interface UnitTopicLike {
  id?: string | null;
  name: string;
  description?: string | null;
}

export interface ExpandUnitSubtopicsInput {
  unitId?: string | null;
  unitTitle: string;
  unitDescription?: string | null;
  /** Syllabus topics for the unit, when the structure exists. */
  topics?: UnitTopicLike[];
  /** Headings / syllabus lines extracted from approved material, if any. */
  materialHeadings?: string[];
  /** How many distinct subtopics the caller wants at minimum. */
  targetCount?: number;
}

/**
 * Deterministic facets used to expand one topic into many subtopics when
 * the syllabus lists only a few headings. These are angles of the SAME
 * topic, not new topics: the generation prompt still requires the
 * underlying concept to be supported by the approved material.
 */
const SUBTOPIC_FACETS = [
  "core definition and terminology",
  "components and structure",
  "working process and stages",
  "types and classification",
  "key properties and rules",
  "advantages, limitations and trade-offs",
  "applications and use cases",
  "comparison with related concepts",
  "common errors, edge cases and exceptions",
  "numerical and problem-solving aspects",
  "design considerations and best practices",
  "recent developments and open issues",
] as const;

function cleanLabel(value: string): string {
  return value
    .replace(/^[\s\-*•\d.)]+/, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:;]+$/, "");
}

/** Split a syllabus description into its listed sub-parts, if it lists any. */
export function splitSyllabusList(text: string | null | undefined): string[] {
  if (!text) return [];
  const parts = text
    .split(/[\n;•|]+/)
    .flatMap((chunk) =>
      // Comma lists are the usual syllabus shape ("A, B, C and D"); only
      // split on commas when the chunk really looks like a list.
      chunk.split(",").length >= 3 ? chunk.split(",") : [chunk]
    )
    .flatMap((part) => part.split(/\s+and\s+/i))
    .map((part) => cleanLabel(part))
    .filter((part) => part.length >= 3 && part.length <= 120);
  return [...new Set(parts)];
}

const expansionCache = new Map<string, ExpandedSubtopic[]>();

export function clearSubtopicExpansionCache(): void {
  expansionCache.clear();
}

export function subtopicExpansionCacheSize(): number {
  return expansionCache.size;
}

/**
 * Expand a unit's topics into at least `targetCount` distinct subtopics.
 *
 * Order of evidence: explicit syllabus topics (and sub-parts listed in
 * their descriptions / the unit description), then material headings,
 * then deterministic facet expansion of each topic. Results are cached
 * per unit+topics+target bucket so repeated sets/slots reuse one plan.
 */
export function expandUnitSubtopics(
  input: ExpandUnitSubtopicsInput
): ExpandedSubtopic[] {
  const targetCount = Math.max(1, Math.min(200, input.targetCount ?? 12));
  const topics = (input.topics ?? []).filter((topic) => topic.name?.trim());
  const cacheKey = createHash("sha256")
    .update(
      JSON.stringify({
        unitId: input.unitId ?? null,
        unitTitle: input.unitTitle,
        unitDescription: input.unitDescription ?? null,
        topics: topics.map((t) => [t.id ?? null, t.name, t.description ?? null]),
        materialHeadings: input.materialHeadings ?? [],
        targetCount,
      })
    )
    .digest("hex");
  const cached = expansionCache.get(cacheKey);
  if (cached) return cached.map((entry) => ({ ...entry }));

  const unitTitle = cleanLabel(input.unitTitle) || "the unit";
  const baseTopics: Array<{
    topicId: string | null;
    topic: string;
    source: SubtopicSource;
    listedParts: string[];
  }> =
    topics.length > 0
      ? topics.map((topic) => ({
          topicId: topic.id ?? null,
          topic: cleanLabel(topic.name),
          source: "syllabus_topic" as const,
          listedParts: splitSyllabusList(topic.description),
        }))
      : [
          {
            topicId: null,
            topic: unitTitle,
            source: "keyword_expansion" as const,
            listedParts: splitSyllabusList(input.unitDescription),
          },
        ];

  const expanded: ExpandedSubtopic[] = [];
  const seen = new Set<string>();
  const push = (
    topicId: string | null,
    topic: string,
    subtopic: string,
    source: SubtopicSource
  ) => {
    const cleanSubtopic = cleanLabel(subtopic);
    if (!cleanSubtopic) return;
    const key = normalizeQuestionForDedupe(cleanSubtopic);
    if (seen.has(key)) return;
    seen.add(key);
    expanded.push({
      key: `${input.unitId ?? "unit"}:${expanded.length}:${key.slice(0, 48)}`,
      unitId: input.unitId ?? null,
      topicId,
      topic,
      subtopic: cleanSubtopic,
      source,
    });
  };

  // 1. The topics themselves + sub-parts the syllabus explicitly lists.
  for (const base of baseTopics) {
    push(base.topicId, base.topic, base.topic, base.source);
    for (const part of base.listedParts) {
      push(base.topicId, base.topic, part, "syllabus_topic");
    }
  }
  for (const part of splitSyllabusList(input.unitDescription)) {
    push(null, unitTitle, part, "syllabus_topic");
  }

  // 2. Headings found in approved material structure.
  for (const heading of input.materialHeadings ?? []) {
    push(null, unitTitle, heading, "material_heading");
  }

  // 3. Facet expansion until the target is met (few topics, many slots).
  let facetIndex = 0;
  while (expanded.length < targetCount && facetIndex < SUBTOPIC_FACETS.length) {
    for (const base of baseTopics) {
      if (expanded.length >= targetCount) break;
      push(
        base.topicId,
        base.topic,
        `${base.topic} — ${SUBTOPIC_FACETS[facetIndex]}`,
        "keyword_expansion"
      );
    }
    facetIndex += 1;
  }
  // Still short (single topic, huge target): combine facets pairwise.
  let combo = 0;
  while (expanded.length < targetCount && combo < SUBTOPIC_FACETS.length ** 2) {
    const base = baseTopics[combo % baseTopics.length];
    const first = SUBTOPIC_FACETS[combo % SUBTOPIC_FACETS.length];
    const second =
      SUBTOPIC_FACETS[Math.floor(combo / SUBTOPIC_FACETS.length) % SUBTOPIC_FACETS.length];
    if (first !== second) {
      push(
        base.topicId,
        base.topic,
        `${base.topic} — ${first} in relation to ${second}`,
        "keyword_expansion"
      );
    }
    combo += 1;
  }

  expansionCache.set(cacheKey, expanded.map((entry) => ({ ...entry })));
  return expanded;
}

/* ------------------------------------------------------------------ */
/* Slot assignment + coverage matrix                                   */
/* ------------------------------------------------------------------ */

export interface SubtopicAssignment {
  subtopic: string;
  topic: string;
  topicId: string | null;
  angle: QuestionAngle;
  source: SubtopicSource;
}

export interface AssignableSlot {
  unitId: string | null;
  courseOutcomeId?: string | null;
  bloomLevel?: string | null;
  marks?: number;
}

/**
 * Assign a subtopic + angle to every slot. Within a unit, subtopics are
 * used least-first and angles rotate, so many questions from few topics
 * still spread across subtopics/angles; `offset` (questions already used
 * by earlier sets) shifts the rotation so Set B targets different
 * subtopic/angle combinations than Set A for the same slot shape.
 */
export function assignSubtopicAngles(
  slots: AssignableSlot[],
  expansionsByUnit: ReadonlyMap<string, ExpandedSubtopic[]>,
  options: { offset?: number; fallbackUnitTitle?: string } = {}
): SubtopicAssignment[] {
  const offset = Math.max(0, options.offset ?? 0);
  const subtopicUse = new Map<string, number>();
  const angleUse = new Map<string, number>();
  const unitSlotCount = new Map<string, number>();

  return slots.map((slot, index) => {
    const unitKey = slot.unitId ?? "__no_unit__";
    const expansion =
      (slot.unitId ? expansionsByUnit.get(slot.unitId) : undefined) ??
      expandUnitSubtopics({
        unitId: slot.unitId,
        unitTitle: options.fallbackUnitTitle ?? "the selected unit",
        targetCount: 12,
      });
    const occurrence = unitSlotCount.get(unitKey) ?? 0;
    unitSlotCount.set(unitKey, occurrence + 1);

    // Least-used subtopic first; offset rotates the starting point so a
    // later set does not simply replay Set A's subtopic order.
    let best = expansion[(offset + occurrence) % expansion.length];
    let bestUse = Number.POSITIVE_INFINITY;
    for (let step = 0; step < expansion.length; step += 1) {
      const candidate =
        expansion[(offset + occurrence + step) % expansion.length];
      const use = subtopicUse.get(candidate.key) ?? 0;
      if (use < bestUse) {
        best = candidate;
        bestUse = use;
        if (use === 0) break;
      }
    }
    subtopicUse.set(best.key, bestUse + 1);

    // Least-used angle for this subtopic, rotated by slot + offset.
    let angle = QUESTION_ANGLES[(index + offset) % QUESTION_ANGLES.length];
    let bestAngleUse = Number.POSITIVE_INFINITY;
    for (let step = 0; step < QUESTION_ANGLES.length; step += 1) {
      const candidate =
        QUESTION_ANGLES[(index + offset + step) % QUESTION_ANGLES.length];
      const use = angleUse.get(`${best.key}|${candidate}`) ?? 0;
      if (use < bestAngleUse) {
        angle = candidate;
        bestAngleUse = use;
        if (use === 0) break;
      }
    }
    angleUse.set(`${best.key}|${angle}`, bestAngleUse + 1);

    return {
      subtopic: best.subtopic,
      topic: best.topic,
      topicId: best.topicId,
      angle,
      source: best.source,
    };
  });
}

export interface CoverageQuestionLike {
  unitId?: string | null;
  subtopic?: string | null;
  angle?: string | null;
  courseOutcomeId?: string | null;
  bloomLevel?: string | null;
}

export interface SubtopicCoverageCell {
  unitId: string | null;
  subtopic: string;
  courseOutcomeId: string | null;
  bloomLevel: string | null;
  angle: string;
  count: number;
}

export interface SubtopicCoverageReport {
  totalQuestions: number;
  distinctSubtopics: number;
  distinctAngles: number;
  anglesUsed: string[];
  subtopicsByUnit: Record<string, string[]>;
  /** unit x subtopic x CO x Bloom x angle cells. */
  matrix: SubtopicCoverageCell[];
}

/** Coverage matrix (unit x subtopic x CO x Bloom, with angle) for a set. */
export function buildSubtopicCoverage(
  questions: CoverageQuestionLike[]
): SubtopicCoverageReport {
  const cells = new Map<string, SubtopicCoverageCell>();
  const subtopics = new Set<string>();
  const angles = new Set<string>();
  const subtopicsByUnit = new Map<string, Set<string>>();

  for (const question of questions) {
    const subtopic = question.subtopic?.trim() || "Unspecified subtopic";
    const angle = question.angle?.trim() || "define";
    const unitKey = question.unitId ?? "unknown-unit";
    subtopics.add(`${unitKey}|${normalizeQuestionForDedupe(subtopic)}`);
    angles.add(angle);
    if (!subtopicsByUnit.has(unitKey)) subtopicsByUnit.set(unitKey, new Set());
    subtopicsByUnit.get(unitKey)!.add(subtopic);

    const cellKey = [
      unitKey,
      normalizeQuestionForDedupe(subtopic),
      question.courseOutcomeId ?? "-",
      question.bloomLevel ?? "-",
      angle,
    ].join("|");
    const existing = cells.get(cellKey);
    if (existing) {
      existing.count += 1;
    } else {
      cells.set(cellKey, {
        unitId: question.unitId ?? null,
        subtopic,
        courseOutcomeId: question.courseOutcomeId ?? null,
        bloomLevel: question.bloomLevel ?? null,
        angle,
        count: 1,
      });
    }
  }

  return {
    totalQuestions: questions.length,
    distinctSubtopics: subtopics.size,
    distinctAngles: angles.size,
    anglesUsed: [...angles].sort(),
    subtopicsByUnit: Object.fromEntries(
      [...subtopicsByUnit.entries()].map(([unitId, values]) => [
        unitId,
        [...values].sort(),
      ])
    ),
    matrix: [...cells.values()].sort(
      (a, b) =>
        String(a.unitId).localeCompare(String(b.unitId)) ||
        a.subtopic.localeCompare(b.subtopic) ||
        a.angle.localeCompare(b.angle)
    ),
  };
}

/** Prompt block telling the AI router exactly which variation to write. */
export function variationPromptGuidance(
  assignments: Array<Pick<SubtopicAssignment, "subtopic" | "angle">>
): string {
  if (assignments.length === 0) return "";
  const lines = assignments.map(
    (assignment, index) =>
      `${index + 1}. Subtopic: "${assignment.subtopic}" | Angle: ${assignment.angle} — ${QUESTION_ANGLE_GUIDANCE[assignment.angle]}`
  );
  return [
    "SUBTOPIC + ANGLE ASSIGNMENTS (one per candidate question, in order; cycle if more candidates are requested):",
    ...lines,
    "Each candidate MUST target its assigned subtopic and angle. If the assigned subtopic facet is not supported by the approved context, use the closest supported aspect of the same topic but keep the assigned angle — never invent an unrelated topic.",
    "For numerical/scenario angles use fresh values AND a fresh context. A question that only changes the command verb, names or values of an already-used question is a repeat and will be rejected.",
  ].join("\n");
}
