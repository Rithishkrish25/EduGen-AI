/**
 * Shared question-bank reuse + batch generation (free-quota layer).
 *
 * The quota leak this fixes: AI-generated questions were saved to
 * question_bank with is_approved = FALSE, while paper generation only
 * reused is_approved = TRUE rows — so generated questions were almost
 * never reused and every set paid full AI cost. The reuse pool here is
 * approved questions PLUS active AI-generated ones (they already passed
 * source-leak + dedupe filters and were used in a paper). Manual
 * unapproved questions are never reused. Set AI_BANK_REUSE=off to disable
 * bank-first reuse, or AI_BANK_REUSE_UNAPPROVED_AI=off to reuse only
 * approved rows.
 *
 * Generated questions keep being saved to the bank (existing
 * generateQuestionBankQuestions path), tagged subject/unit/topic/CO/
 * Bloom/difficulty/marks, now also with a normalised-text hash when
 * migration 026 has been applied (probed once; pre-migration databases
 * keep working unchanged).
 */
import { pool } from "../config/database";
import { BloomLevel, QuestionBankRow, QuestionDifficulty } from "../types";
import {
  dedupeQuestionTexts,
  GenerationCacheCriteria,
  generationCacheKey,
  parseBatchQuestions,
  questionTextHash,
} from "../utils/freeQuotaGeneration";
import { generateAiText } from "./aiProvider.service";
import {
  callAiWithRetry,
  getCachedBatch,
  recordBankReuse,
  recordCacheHit,
  setCachedBatch,
} from "./generationQueue.service";

export function bankReuseEnabled(): boolean {
  return (process.env.AI_BANK_REUSE ?? "on").toLowerCase() !== "off";
}

function reuseUnapprovedAi(): boolean {
  return (
    (process.env.AI_BANK_REUSE_UNAPPROVED_AI ?? "on").toLowerCase() !== "off"
  );
}

const QB_COLUMNS = `
  id, subject_id, unit_id, topic_id, question_text, marks, difficulty,
  bloom_level, course_outcome_id, question_type, source,
  source_document_id, created_by, is_approved, is_active, usage_count,
  last_used_at, created_at, updated_at
`;

export interface ReusableBankCriteria {
  unitId?: string | null;
  difficulty?: QuestionDifficulty;
  marks: number;
  bloomLevel?: BloomLevel;
  courseOutcomeId?: string | null;
  excludeIds?: string[];
}

/**
 * Reusable bank candidates for one slot criteria, least-used first.
 * Returns more than `limit` rows so the caller can seeded-shuffle within
 * equal-usage bands (Set A/B/C draw differently from the same pool).
 */
export async function findReusableBankQuestions(
  subjectId: string,
  criteria: ReusableBankCriteria,
  limit = 10
): Promise<QuestionBankRow[]> {
  if (!bankReuseEnabled()) return [];
  const conditions = ["subject_id = $1", "is_active = TRUE", "marks = $2"];
  const values: unknown[] = [subjectId, criteria.marks];
  const add = (expr: string, value: unknown) => {
    values.push(value);
    conditions.push(`${expr} = $${values.length}`);
  };
  if (criteria.unitId != null) add("unit_id", criteria.unitId);
  if (criteria.difficulty !== undefined) add("difficulty", criteria.difficulty);
  if (criteria.bloomLevel !== undefined) add("bloom_level", criteria.bloomLevel);
  if (criteria.courseOutcomeId != null)
    add("course_outcome_id", criteria.courseOutcomeId);
  if (criteria.excludeIds && criteria.excludeIds.length > 0) {
    values.push(criteria.excludeIds);
    conditions.push(`id != ALL($${values.length}::uuid[])`);
  }
  conditions.push(
    reuseUnapprovedAi()
      ? "(is_approved = TRUE OR source = 'ai_generated')"
      : "is_approved = TRUE"
  );
  values.push(Math.max(limit * 4, 40));
  try {
    // Migration 027 columns are probed so pre-migration DBs keep working;
    // when present, callers can prefer uncovered subtopic/angle rows.
    const columns = (await questionBankSubtopicColumnsExist())
      ? `${QB_COLUMNS}, subtopic, question_angle`
      : QB_COLUMNS;
    const result = await pool.query<QuestionBankRow>(
      `SELECT ${columns} FROM question_bank
       WHERE ${conditions.join(" AND ")}
       ORDER BY usage_count ASC, created_at ASC
       LIMIT $${values.length}`,
      values
    );
    return result.rows;
  } catch (error) {
    // Reuse is an optimisation: a bank lookup failure must degrade to
    // normal AI generation, never break paper generation.
    console.error("[QuestionBankReuse] lookup failed, generating instead:", error);
    return [];
  }
}

/* ------------------------------------------------------------------ */
/* normalised_hash column (migration 026), probed once                 */
/* ------------------------------------------------------------------ */

let hashColumnProbe: Promise<boolean> | null = null;

export function questionBankHashColumnExists(): Promise<boolean> {
  if (!hashColumnProbe) {
    hashColumnProbe = pool
      .query(
        `SELECT 1 FROM information_schema.columns
         WHERE table_name = 'question_bank' AND column_name = 'normalized_hash'`
      )
      .then((result) => (result.rowCount ?? 0) > 0)
      .catch(() => false);
  }
  return hashColumnProbe;
}

export { questionTextHash };

/* ------------------------------------------------------------------ */
/* subtopic / question_angle columns (migration 027), probed once      */
/* ------------------------------------------------------------------ */

let subtopicColumnsProbe: Promise<boolean> | null = null;

/**
 * True only when BOTH migration-027 columns exist. Deploying this code
 * before running 027 is safe: inserts/lookups simply omit the columns
 * and subtopic/angle live only in the paper validation report.
 */
export function questionBankSubtopicColumnsExist(): Promise<boolean> {
  if (!subtopicColumnsProbe) {
    subtopicColumnsProbe = pool
      .query(
        `SELECT COUNT(*)::int AS present FROM information_schema.columns
         WHERE table_name = 'question_bank'
           AND column_name IN ('subtopic', 'question_angle')`
      )
      .then(
        (result) =>
          Number((result.rows[0] as { present?: number })?.present ?? 0) >= 2
      )
      .catch(() => false);
  }
  return subtopicColumnsProbe;
}

/* ------------------------------------------------------------------ */
/* Bank stats for the admin usage panel                                */
/* ------------------------------------------------------------------ */

export interface QuestionBankStats {
  total: number;
  approved: number;
  aiGenerated: number;
  reusable: number;
  totalReuses: number;
  subjectsCovered: number;
}

export async function getQuestionBankStats(): Promise<QuestionBankStats> {
  const result = await pool.query<{
    total: string;
    approved: string;
    ai_generated: string;
    reusable: string;
    total_reuses: string;
    subjects: string;
  }>(
    `SELECT
       COUNT(*) AS total,
       COUNT(*) FILTER (WHERE is_approved) AS approved,
       COUNT(*) FILTER (WHERE source = 'ai_generated') AS ai_generated,
       COUNT(*) FILTER (
         WHERE is_active AND (is_approved OR source = 'ai_generated')
       ) AS reusable,
       COALESCE(SUM(usage_count), 0) AS total_reuses,
       COUNT(DISTINCT subject_id) AS subjects
     FROM question_bank`
  );
  const row = result.rows[0];
  return {
    total: Number(row?.total ?? 0),
    approved: Number(row?.approved ?? 0),
    aiGenerated: Number(row?.ai_generated ?? 0),
    reusable: Number(row?.reusable ?? 0),
    totalReuses: Number(row?.total_reuses ?? 0),
    subjectsCovered: Number(row?.subjects ?? 0),
  };
}

/* ------------------------------------------------------------------ */
/* Batch generation with cache + dedupe + retry                        */
/* ------------------------------------------------------------------ */

export interface BatchGenerateInput {
  cacheCriteria: GenerationCacheCriteria;
  /** Candidate questions wanted from this one batch call. */
  count: number;
  /** Texts already used (this paper / earlier sets) — never repeated. */
  excludeTexts: string[];
  /** Builds the structured-JSON batch prompt (many questions, one call). */
  buildPrompt: () => string;
}

export interface BatchGenerateResult {
  texts: string[];
  fromCache: boolean;
  aiCalls: number;
  droppedDuplicates: number;
}

/**
 * One AI call -> many candidate questions, with:
 *  - TTL cache keyed by subject/unit/CO/Bloom/difficulty/marks/type/
 *    pattern: a warm cache that still has enough non-excluded candidates
 *    costs ZERO provider calls;
 *  - validate+repair JSON parsing (fences, trailing commas, legacy lines);
 *  - token-Jaccard dedupe against excluded texts and within the batch;
 *  - timeout + retry on 429/5xx only (generationQueue.callAiWithRetry).
 * Throws the provider error when the call ultimately fails (caller keeps
 * its existing insufficient-material handling).
 */
export async function generateBatchQuestionTexts(
  input: BatchGenerateInput
): Promise<BatchGenerateResult> {
  const key = generationCacheKey(input.cacheCriteria);
  const cached = getCachedBatch(key);
  if (cached) {
    const { kept, droppedDuplicates } = dedupeQuestionTexts(
      cached,
      input.excludeTexts
    );
    if (kept.length >= input.count) {
      recordCacheHit(true);
      return {
        texts: kept.slice(0, input.count),
        fromCache: true,
        aiCalls: 0,
        droppedDuplicates,
      };
    }
    // Cache exists but exclusions ate too much of it: top up with one
    // fresh call and merge (still deduped), then refresh the cache.
    recordCacheHit(false);
    const fresh = await callAiBatch(input);
    const merged = dedupeQuestionTexts(
      [...kept, ...fresh.texts],
      input.excludeTexts
    );
    setCachedBatch(key, merged.kept);
    return {
      texts: merged.kept.slice(0, Math.max(input.count, fresh.texts.length)),
      fromCache: false,
      aiCalls: 1,
      droppedDuplicates: droppedDuplicates + merged.droppedDuplicates,
    };
  }

  recordCacheHit(false);
  const fresh = await callAiBatch(input);
  const { kept, droppedDuplicates } = dedupeQuestionTexts(
    fresh.texts,
    input.excludeTexts
  );
  setCachedBatch(key, kept);
  return {
    texts: kept,
    fromCache: false,
    aiCalls: 1,
    droppedDuplicates,
  };
}

async function callAiBatch(
  input: BatchGenerateInput
): Promise<{ texts: string[] }> {
  // cache:false — this layer's criteria cache + dedupe decides reuse;
  // the router's identical-prompt cache would hand back the same batch
  // when a fresh top-up is exactly what is needed.
  const raw = await callAiWithRetry(() =>
    generateAiText(input.buildPrompt(), { cache: false })
  );
  return { texts: parseBatchQuestions(raw) };
}

/** Record reuse vs freshly-generated counts for job/admin stats. */
export function noteReuseOutcome(reused: number, aiGenerated: number): void {
  if (reused > 0 || aiGenerated > 0) recordBankReuse(reused, aiGenerated);
}
