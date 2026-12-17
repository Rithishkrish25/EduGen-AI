/**
 * Cross-set disjointness + subtopic coverage helpers for the frontend.
 *
 * Mirrors backend/src/utils/questionPaperSets.ts (separate packages, so
 * the small pure logic is duplicated): Demo Mode generation uses it to
 * keep Set A/B/C strictly disjoint and to expand few syllabus topics
 * into many subtopics/angles, and the paper detail page uses the types
 * to render the validation-report coverage matrix.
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

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "define", "describe",
  "discuss", "explain", "for", "from", "how", "identify", "in", "is",
  "list", "of", "on", "or", "outline", "state", "the", "to", "using",
  "what", "which", "why", "with", "write",
]);

export function normalizeQuestionText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function questionTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const rawToken of normalizeQuestionText(text).split(" ")) {
    // Mask numbers so a value-only change still counts as a repeat.
    const token = /^\d+$/.test(rawToken) ? "num" : rawToken;
    if (token.length > 1 && !STOP_WORDS.has(token)) tokens.add(token);
  }
  return tokens;
}

/** Token Jaccard similarity in [0, 1]. */
export function tokenJaccardSimilarity(a: string, b: string): number {
  const tokensA = questionTokens(a);
  const tokensB = questionTokens(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const token of tokensA) if (tokensB.has(token)) intersection += 1;
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

export interface SetQuestionLike {
  id?: string | null;
  questionBankId?: string | null;
  text: string;
}

/** Shared used-question tracker: one instance across every demo set. */
export class CrossSetQuestionTracker {
  private readonly usedIds = new Set<string>();
  private readonly usedNormalized = new Set<string>();
  private readonly usedTexts: string[] = [];

  get size(): number {
    return this.usedTexts.length;
  }

  conflictFor(candidate: SetQuestionLike): string | null {
    const candidateId = candidate.questionBankId ?? candidate.id ?? null;
    if (candidateId && this.usedIds.has(candidateId))
      return "shared_question_id";
    const normalized = normalizeQuestionText(candidate.text);
    if (!normalized || this.usedNormalized.has(normalized))
      return "exact_normalized_text";
    for (const used of this.usedTexts) {
      if (
        tokenJaccardSimilarity(candidate.text, used) >=
        CROSS_SET_SIMILARITY_THRESHOLD
      )
        return "near_duplicate_similarity";
    }
    return null;
  }

  add(candidate: SetQuestionLike): string | null {
    const conflict = this.conflictFor(candidate);
    if (conflict) return conflict;
    const candidateId = candidate.questionBankId ?? candidate.id ?? null;
    if (candidateId) this.usedIds.add(candidateId);
    this.usedNormalized.add(normalizeQuestionText(candidate.text));
    this.usedTexts.push(candidate.text);
    return null;
  }
}

export interface CrossSetOverlapReport {
  overlapCount: number;
  disjoint: boolean;
  similarityThreshold: number;
  comparedSets: string[];
  pairs: Array<{
    setA: string;
    setB: string;
    overlapCount: number;
    sharedQuestionIds: string[];
    exactTextMatches: number;
    nearDuplicateMatches: number;
    maxSimilarity: number;
  }>;
  message: string;
}

export function computeCrossSetOverlap(
  sets: Array<{ setName: string; questions: SetQuestionLike[] }>
): CrossSetOverlapReport {
  const pairs: CrossSetOverlapReport["pairs"] = [];
  let overlapCount = 0;
  for (let a = 0; a < sets.length; a += 1) {
    for (let b = a + 1; b < sets.length; b += 1) {
      const sharedQuestionIds: string[] = [];
      let exactTextMatches = 0;
      let nearDuplicateMatches = 0;
      let maxSimilarity = 0;
      for (const questionA of sets[a].questions) {
        const idA = questionA.questionBankId ?? questionA.id ?? null;
        for (const questionB of sets[b].questions) {
          const idB = questionB.questionBankId ?? questionB.id ?? null;
          if (idA && idB && idA === idB) {
            if (!sharedQuestionIds.includes(idA)) sharedQuestionIds.push(idA);
            maxSimilarity = 1;
            continue;
          }
          if (
            normalizeQuestionText(questionA.text) ===
            normalizeQuestionText(questionB.text)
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
          if (similarity >= CROSS_SET_SIMILARITY_THRESHOLD)
            nearDuplicateMatches += 1;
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
    similarityThreshold: CROSS_SET_SIMILARITY_THRESHOLD,
    comparedSets,
    pairs,
    message:
      sets.length < 2
        ? "Single set generated; no other set to overlap with (cross-set overlap = 0)."
        : overlapCount === 0
          ? `Sets ${comparedSets.join(", ")} are strictly disjoint: no shared question id, exact text or near-duplicate across sets (cross-set overlap = 0).`
          : `Cross-set overlap detected: ${overlapCount} conflicting question pair(s) across sets ${comparedSets.join(", ")}.`,
  };
}

/* ------------------------------------------------------------------ */
/* Subtopic expansion (demo)                                           */
/* ------------------------------------------------------------------ */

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

/**
 * Expand a unit's few topics into many distinct subtopics: the topics
 * themselves first, then deterministic facet expansion of each topic.
 */
export function expandDemoSubtopics(
  topics: string[],
  targetCount = 18
): string[] {
  const base = topics.filter((topic) => topic.trim());
  const topicsToUse = base.length > 0 ? base : ["Core concepts"];
  const expanded: string[] = [];
  const seen = new Set<string>();
  const push = (value: string) => {
    const key = normalizeQuestionText(value);
    if (key && !seen.has(key)) {
      seen.add(key);
      expanded.push(value);
    }
  };
  topicsToUse.forEach(push);
  for (const facet of SUBTOPIC_FACETS) {
    for (const topic of topicsToUse) {
      if (expanded.length >= targetCount) return expanded;
      push(`${topic} — ${facet}`);
    }
  }
  return expanded;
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
  matrix: SubtopicCoverageCell[];
}

export function buildSubtopicCoverage(
  questions: Array<{
    unitId?: string | null;
    subtopic?: string | null;
    angle?: string | null;
    courseOutcomeId?: string | null;
    bloomLevel?: string | null;
  }>
): SubtopicCoverageReport {
  const cells = new Map<string, SubtopicCoverageCell>();
  const subtopics = new Set<string>();
  const angles = new Set<string>();
  const byUnit = new Map<string, Set<string>>();
  for (const question of questions) {
    const subtopic = question.subtopic?.trim() || "Unspecified subtopic";
    const angle = question.angle?.trim() || "define";
    const unitKey = question.unitId ?? "unknown-unit";
    subtopics.add(`${unitKey}|${normalizeQuestionText(subtopic)}`);
    angles.add(angle);
    if (!byUnit.has(unitKey)) byUnit.set(unitKey, new Set());
    byUnit.get(unitKey)!.add(subtopic);
    const cellKey = [
      unitKey,
      normalizeQuestionText(subtopic),
      question.courseOutcomeId ?? "-",
      question.bloomLevel ?? "-",
      angle,
    ].join("|");
    const existing = cells.get(cellKey);
    if (existing) existing.count += 1;
    else
      cells.set(cellKey, {
        unitId: question.unitId ?? null,
        subtopic,
        courseOutcomeId: question.courseOutcomeId ?? null,
        bloomLevel: question.bloomLevel ?? null,
        angle,
        count: 1,
      });
  }
  return {
    totalQuestions: questions.length,
    distinctSubtopics: subtopics.size,
    distinctAngles: angles.size,
    anglesUsed: [...angles].sort(),
    subtopicsByUnit: Object.fromEntries(
      [...byUnit.entries()].map(([unitId, values]) => [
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
