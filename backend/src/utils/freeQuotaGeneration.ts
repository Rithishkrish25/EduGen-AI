/**
 * Pure helpers for college-scale FREE-quota question generation.
 *
 * No DB, no network, no env reads here — everything is deterministic and
 * unit-testable (tests/freeQuotaGeneration.test.ts). The stateful parts
 * (queue, cache, counters, DB) live in services/generationQueue.service.ts
 * and services/questionBankReuse.service.ts.
 *
 * Strategy in one line: reuse the shared question bank first, batch the
 * missing questions into as few AI calls as possible, dedupe aggressively,
 * and only then spend free-provider quota.
 */
import { createHash } from "crypto";

/* ------------------------------------------------------------------ */
/* Text normalisation + similarity (dedupe)                            */
/* ------------------------------------------------------------------ */

const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "by", "define", "describe",
  "discuss", "explain", "for", "from", "how", "identify", "in", "is",
  "list", "of", "on", "or", "outline", "state", "the", "to", "using",
  "what", "which", "why", "with", "write",
]);

export function normalizeQuestionForDedupe(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Stable hash of the normalised question text (bank dedupe column). */
export function questionTextHash(text: string): string {
  return createHash("sha256")
    .update(normalizeQuestionForDedupe(text))
    .digest("hex");
}

export function questionTokens(text: string): Set<string> {
  const tokens = new Set<string>();
  for (const rawToken of normalizeQuestionForDedupe(text).split(" ")) {
    // Mask numbers: changing only the values (40 -> 55) must not make a
    // repeated numerical question look distinct. A genuinely new
    // numerical question also changes its context/wording.
    const token = /^\d+$/.test(rawToken) ? "num" : rawToken;
    if (token.length > 1 && !STOP_WORDS.has(token)) tokens.add(token);
  }
  return tokens;
}

/** Token Jaccard similarity in [0, 1]. 1 = same content words. */
export function tokenJaccardSimilarity(a: string, b: string): number {
  const tokensA = questionTokens(a);
  const tokensB = questionTokens(b);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;
  let intersection = 0;
  for (const token of tokensA) if (tokensB.has(token)) intersection += 1;
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Token-Jaccard near-duplicate bar. Matches
 * CROSS_SET_SIMILARITY_THRESHOLD in questionPaperSets.ts: sets must be
 * strictly disjoint, so bank reuse / batch dedupe use the same strict
 * threshold as cross-set validation (a verb/value-only paraphrase is a
 * repeat; a different angle on the same subtopic is not).
 */
export const NEAR_DUPLICATE_THRESHOLD = 0.72;

export function isNearDuplicateText(
  text: string,
  existing: Iterable<string>,
  threshold = NEAR_DUPLICATE_THRESHOLD
): boolean {
  const normalised = normalizeQuestionForDedupe(text);
  if (!normalised) return true;
  for (const other of existing) {
    if (normalizeQuestionForDedupe(other) === normalised) return true;
    if (tokenJaccardSimilarity(text, other) >= threshold) return true;
  }
  return false;
}

/**
 * Drop exact + near duplicates from `candidates`, also against `existing`
 * (bank / already-used texts). Order is preserved; first copy wins.
 */
export function dedupeQuestionTexts(
  candidates: string[],
  existing: Iterable<string> = [],
  threshold = NEAR_DUPLICATE_THRESHOLD
): { kept: string[]; droppedDuplicates: number } {
  const seen: string[] = [...existing];
  const kept: string[] = [];
  let droppedDuplicates = 0;
  for (const candidate of candidates) {
    const text = candidate.replace(/\s+/g, " ").trim();
    if (!text || isNearDuplicateText(text, seen, threshold)) {
      droppedDuplicates += 1;
      continue;
    }
    seen.push(text);
    kept.push(text);
  }
  return { kept, droppedDuplicates };
}

/* ------------------------------------------------------------------ */
/* Seeded shuffle (Set A / B / C get different, reproducible picks)    */
/* ------------------------------------------------------------------ */

export function hashSeed(seed: string): number {
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

/** mulberry32 PRNG — small, deterministic, good enough for shuffling. */
export function seededRandom(seed: string): () => number {
  let state = hashSeed(seed) || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: readonly T[], seed: string): T[] {
  const result = [...items];
  const random = seededRandom(seed);
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Bank reuse selection                                                */
/* ------------------------------------------------------------------ */

export interface BankQuestionLike {
  id: string;
  questionText: string;
  subjectId: string;
  unitId: string | null;
  courseOutcomeId: string | null;
  bloomLevel: string;
  difficulty: string;
  marks: number;
  usageCount?: number;
}

export interface SlotCriteria {
  unitId?: string | null;
  courseOutcomeId?: string | null;
  bloomLevel?: string | null;
  difficulty?: string | null;
  marks: number;
}

export function bankQuestionMatchesCriteria(
  question: BankQuestionLike,
  criteria: SlotCriteria
): boolean {
  if (question.marks !== criteria.marks) return false;
  if (criteria.unitId != null && question.unitId !== criteria.unitId)
    return false;
  if (
    criteria.courseOutcomeId != null &&
    question.courseOutcomeId !== criteria.courseOutcomeId
  )
    return false;
  if (criteria.bloomLevel != null && question.bloomLevel !== criteria.bloomLevel)
    return false;
  if (criteria.difficulty != null && question.difficulty !== criteria.difficulty)
    return false;
  return true;
}

export interface ReusePlan<T extends BankQuestionLike> {
  /** Bank questions picked for the slots, aligned by slot index (null = generate). */
  picks: (T | null)[];
  reusedCount: number;
  /** Slots that still need an AI-generated question. */
  missingCount: number;
  missingSlotIndexes: number[];
}

/**
 * Pick reusable bank questions for a list of slots.
 *
 * - Least-used questions first (usageCount asc), then a seeded shuffle
 *   inside equal-usage bands so Set A/B/C (different seeds) draw different
 *   questions from the same pool.
 * - `excludeIds` / `excludeTexts` carry what earlier sets already used, so
 *   sets stay disjoint while the pool lasts; when the pool runs dry the
 *   remaining slots are reported missing (caller generates only those).
 * - Near-duplicate texts are never picked twice within the plan.
 */
export function planBankReuse<T extends BankQuestionLike>(
  slots: SlotCriteria[],
  pool: readonly T[],
  options: {
    seed?: string;
    excludeIds?: ReadonlySet<string>;
    excludeTexts?: Iterable<string>;
  } = {}
): ReusePlan<T> {
  const seed = options.seed ?? "set-a";
  const usedIds = new Set(options.excludeIds ?? []);
  const usedTexts: string[] = [...(options.excludeTexts ?? [])];
  const picks: (T | null)[] = new Array(slots.length).fill(null);
  const missingSlotIndexes: number[] = [];

  // Least-used first; seeded shuffle breaks ties differently per set.
  const ordered = seededShuffle(pool, seed).sort(
    (a, b) => (a.usageCount ?? 0) - (b.usageCount ?? 0)
  );

  slots.forEach((criteria, index) => {
    const match = ordered.find(
      (question) =>
        !usedIds.has(question.id) &&
        bankQuestionMatchesCriteria(question, criteria) &&
        !isNearDuplicateText(question.questionText, usedTexts)
    );
    if (match) {
      picks[index] = match;
      usedIds.add(match.id);
      usedTexts.push(match.questionText);
    } else {
      missingSlotIndexes.push(index);
    }
  });

  return {
    picks,
    reusedCount: slots.length - missingSlotIndexes.length,
    missingCount: missingSlotIndexes.length,
    missingSlotIndexes,
  };
}

/**
 * Allocate one shared pool across several sets (A/B/C) with no overlap
 * while the pool lasts. Each set gets its own seed; ids/texts consumed by
 * earlier sets are excluded from later ones.
 */
export function planBankReuseForSets<T extends BankQuestionLike>(
  setSlots: SlotCriteria[][],
  pool: readonly T[],
  seedBase = "paper"
): ReusePlan<T>[] {
  const usedIds = new Set<string>();
  const usedTexts: string[] = [];
  return setSlots.map((slots, setIndex) => {
    const plan = planBankReuse(slots, pool, {
      seed: `${seedBase}:set-${setIndex}`,
      excludeIds: usedIds,
      excludeTexts: usedTexts,
    });
    for (const pick of plan.picks) {
      if (pick) {
        usedIds.add(pick.id);
        usedTexts.push(pick.questionText);
      }
    }
    return plan;
  });
}

/* ------------------------------------------------------------------ */
/* Generation cache key                                                */
/* ------------------------------------------------------------------ */

export interface GenerationCacheCriteria {
  subjectId: string;
  unitId?: string | null;
  courseOutcomeId?: string | null;
  bloomLevel?: string | null;
  difficulty?: string | null;
  marks: number;
  questionType?: string | null;
  /** Pattern/source mode, e.g. notes | syllabus | preset name. */
  pattern?: string | null;
}

/**
 * Cache key for a batch-generation criteria group. Deliberately excludes
 * the requested count and the exclude-list: cached candidate texts are
 * filtered against bank/used texts at read time, so one cached batch can
 * serve different counts and different sets.
 */
export function generationCacheKey(criteria: GenerationCacheCriteria): string {
  const parts = [
    criteria.subjectId,
    criteria.unitId ?? "-",
    criteria.courseOutcomeId ?? "-",
    criteria.bloomLevel ?? "-",
    criteria.difficulty ?? "-",
    String(criteria.marks),
    criteria.questionType ?? "-",
    criteria.pattern ?? "-",
  ];
  return `qgen:${createHash("sha256").update(parts.join("|")).digest("hex").slice(0, 32)}`;
}

/* ------------------------------------------------------------------ */
/* Fair-use rate limiting (pure window logic)                          */
/* ------------------------------------------------------------------ */

export interface RateLimitDecision {
  allowed: boolean;
  /** Minutes until the oldest in-window hit expires (when blocked). */
  retryAfterMinutes: number;
  usedInWindow: number;
  limit: number;
}

/** Sliding-window check over past hit timestamps (ms epoch). */
export function checkSlidingWindow(
  hitTimestampsMs: readonly number[],
  limit: number,
  windowMs: number,
  nowMs: number
): RateLimitDecision {
  const inWindow = hitTimestampsMs
    .filter((t) => nowMs - t < windowMs)
    .sort((a, b) => a - b);
  if (inWindow.length < limit) {
    return {
      allowed: true,
      retryAfterMinutes: 0,
      usedInWindow: inWindow.length,
      limit,
    };
  }
  const oldest = inWindow[inWindow.length - limit] ?? inWindow[0];
  const retryAfterMs = Math.max(0, oldest + windowMs - nowMs);
  return {
    allowed: false,
    retryAfterMinutes: Math.max(1, Math.ceil(retryAfterMs / 60000)),
    usedInWindow: inWindow.length,
    limit,
  };
}

/** Rough wait estimate for a queued job, in whole minutes (>= 1). */
export function estimateQueueWaitMinutes(
  positionAhead: number,
  concurrency: number,
  averageJobSeconds: number
): number {
  if (positionAhead <= 0) return 1;
  const waves = Math.ceil(positionAhead / Math.max(1, concurrency));
  return Math.max(1, Math.ceil((waves * averageJobSeconds) / 60));
}

/* ------------------------------------------------------------------ */
/* Retry policy (429 / 5xx only)                                       */
/* ------------------------------------------------------------------ */

export function errorStatusCode(error: unknown): number | null {
  if (typeof error === "object" && error !== null) {
    const candidate = error as { statusCode?: unknown; status?: unknown };
    for (const value of [candidate.statusCode, candidate.status]) {
      if (typeof value === "number" && value >= 100 && value < 600)
        return value;
    }
  }
  const message = error instanceof Error ? error.message : String(error ?? "");
  const match = /\b(429|5\d\d)\b/.exec(message);
  return match ? Number(match[1]) : null;
}

/** Retry only rate-limit / server errors — never 4xx validation errors. */
export function isRetryableAiError(error: unknown): boolean {
  const status = errorStatusCode(error);
  if (status !== null) return status === 429 || status >= 500;
  const message = (
    error instanceof Error ? error.message : String(error ?? "")
  ).toLowerCase();
  return (
    message.includes("rate limit") ||
    message.includes("too many requests") ||
    message.includes("temporarily unavailable") ||
    message.includes("timed out") ||
    message.includes("timeout")
  );
}

/** Exponential backoff with a cap; attempt is 0-based. */
export function retryBackoffMs(attempt: number, baseMs = 1000): number {
  return Math.min(15000, baseMs * 2 ** attempt);
}

/* ------------------------------------------------------------------ */
/* Batch AI response parsing (structured JSON + repair)                */
/* ------------------------------------------------------------------ */

/**
 * Parse a batch response into question texts. Accepts, in order:
 *  1. {"questions": ["...", ...]} or {"questions": [{"question_text": ...}]}
 *  2. a bare JSON array of strings / objects
 *  3. fenced JSON, trailing-comma JSON (repaired)
 *  4. numbered / bulleted plain-text lines (legacy prompt format)
 * Returns [] when nothing usable is found (caller decides to retry/fail).
 */
export function parseBatchQuestions(raw: string): string[] {
  if (!raw?.trim()) return [];
  const jsonText = extractJsonCandidate(raw);
  if (jsonText) {
    for (const candidate of [jsonText, repairJson(jsonText)]) {
      try {
        const parsed: unknown = JSON.parse(candidate);
        const texts = textsFromParsedJson(parsed);
        if (texts.length > 0) return texts;
      } catch {
        // fall through to the repaired candidate / plain-text parsing
      }
    }
  }
  return raw
    .split(/\r?\n/)
    .map((line) =>
      line
        .replace(/^\s*(?:[-*•]|\d+[.)])\s*/, "")
        .replace(/^["']|["']$/g, "")
        .trim()
    )
    .filter((line) => line.length >= 30 && !line.startsWith("{"));
}

function extractJsonCandidate(raw: string): string | null {
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const text = fence ? fence[1] : raw;
  const start = Math.min(
    ...[text.indexOf("{"), text.indexOf("[")].filter((i) => i !== -1),
    Number.POSITIVE_INFINITY
  );
  if (!Number.isFinite(start)) return null;
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  return end > start ? text.slice(start, end + 1) : null;
}

/** Cheap repairs for common model JSON slips. */
export function repairJson(text: string): string {
  return text
    .replace(/,\s*([}\]])/g, "$1") // trailing commas
    .replace(/[\u201C\u201D]/g, '"') // smart quotes
    .replace(/[\u2018\u2019]/g, "'");
}

function textsFromParsedJson(parsed: unknown): string[] {
  const list: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray((parsed as { questions?: unknown })?.questions)
      ? ((parsed as { questions: unknown[] }).questions)
      : [];
  const texts: string[] = [];
  for (const item of list) {
    if (typeof item === "string" && item.trim()) {
      texts.push(item.replace(/\s+/g, " ").trim());
    } else if (typeof item === "object" && item !== null) {
      const record = item as Record<string, unknown>;
      const value =
        record.question_text ?? record.questionText ?? record.question ?? record.text;
      if (typeof value === "string" && value.trim()) {
        texts.push(value.replace(/\s+/g, " ").trim());
      }
    }
  }
  return texts;
}

/* ------------------------------------------------------------------ */
/* Honest free-quota capacity estimate                                 */
/* ------------------------------------------------------------------ */

export interface CapacityAssumptions {
  /** Provider requests allowed per day (free tier, all providers summed). */
  requestsPerDay: number;
  /** Provider tokens allowed per day (free tier, all providers summed). */
  tokensPerDay: number;
  /** Average tokens per batch call (prompt context + output). */
  tokensPerCall: number;
  /** AI batch calls needed for one cold set (no bank reuse). */
  callsPerColdSet: number;
  /** Fraction of questions served from the bank once it is warm (0..1). */
  bankReuseRate: number;
}

export interface CapacityEstimate {
  callsPerDay: number;
  bindingLimit: "requests" | "tokens";
  coldSetsPerDay: number;
  warmSetsPerDay: number;
}

/**
 * Sets/day the free quota can sustain. Token limits usually bind before
 * request limits on free tiers, so both are modelled and the smaller wins.
 * Warm sets assume `bankReuseRate` of questions come from the bank, so AI
 * calls per set scale down by (1 - reuseRate) — with a floor of occasional
 * top-up calls, hence at least ~0.5 call/set on average.
 */
export function estimateFreeQuotaCapacity(
  assumptions: CapacityAssumptions
): CapacityEstimate {
  const byRequests = assumptions.requestsPerDay;
  const byTokens = Math.floor(
    assumptions.tokensPerDay / Math.max(1, assumptions.tokensPerCall)
  );
  const callsPerDay = Math.max(0, Math.min(byRequests, byTokens));
  const coldCalls = Math.max(1, assumptions.callsPerColdSet);
  const warmCalls = Math.max(
    0.5,
    coldCalls * (1 - Math.min(0.95, Math.max(0, assumptions.bankReuseRate)))
  );
  return {
    callsPerDay,
    bindingLimit: byTokens < byRequests ? "tokens" : "requests",
    coldSetsPerDay: Math.floor(callsPerDay / coldCalls),
    warmSetsPerDay: Math.floor(callsPerDay / warmCalls),
  };
}
