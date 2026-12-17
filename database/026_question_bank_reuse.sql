-- 026_question_bank_reuse.sql
-- Shared question-bank reuse for free-quota question generation:
--   question_bank.normalized_hash  - SHA-256 of the normalised question
--                                    text (lowercase, punctuation stripped,
--                                    whitespace collapsed; see
--                                    backend/src/utils/freeQuotaGeneration.ts
--                                    questionTextHash). Lets dedupe/reuse
--                                    lookups avoid full-text scans.
--   question_bank.generation_model - provider/model label that generated
--                                    the question, when known (nullable).
--   reuse lookup index             - subject + unit + marks + difficulty +
--                                    Bloom, the exact slot-matching shape
--                                    used before any AI call.
--
-- usage_count / last_used_at already exist (006) and remain the reuse
-- counters (least-used questions are picked first, so sets rotate).
--
-- Backward compatible + idempotent: ADD COLUMN / CREATE INDEX IF NOT
-- EXISTS, no NOT NULL, no unique constraint (historical duplicates may
-- exist; the app dedupes on insert instead). The backend probes for
-- normalized_hash once at runtime, so deploying code before running this
-- migration is safe; run it (backend: npm run migrate) to enable hashing
-- of new questions. Existing rows keep normalized_hash NULL until they
-- are re-saved — NULL means "unknown", never a match.

ALTER TABLE question_bank
    ADD COLUMN IF NOT EXISTS normalized_hash TEXT;

ALTER TABLE question_bank
    ADD COLUMN IF NOT EXISTS generation_model TEXT;

CREATE INDEX IF NOT EXISTS question_bank_subject_hash_idx
    ON question_bank (subject_id, normalized_hash)
    WHERE normalized_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS question_bank_reuse_lookup_idx
    ON question_bank (subject_id, unit_id, marks, difficulty, bloom_level)
    WHERE is_active = TRUE;
