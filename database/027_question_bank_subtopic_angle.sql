-- 027_question_bank_subtopic_angle.sql
-- Subtopic expansion for question generation:
--   question_bank.subtopic       - the expanded subtopic the question
--                                  targets (syllabus topic, listed
--                                  sub-part, material heading, or a
--                                  deterministic facet expansion such as
--                                  "<topic> — working process and stages";
--                                  see backend/src/utils/questionPaperSets.ts
--                                  expandUnitSubtopics). Lets a unit with
--                                  only a few syllabus topics spread many
--                                  questions across distinct subtopics and
--                                  lets reuse prefer uncovered subtopics.
--   question_bank.question_angle - define | compare | apply | numerical |
--                                  scenario | design | justify. The same
--                                  subtopic may legitimately appear with
--                                  different angles; the same subtopic +
--                                  angle is what cross-set dedupe avoids
--                                  repeating.
--   coverage lookup index        - subject + unit + subtopic + angle, the
--                                  shape used for subtopic-coverage-aware
--                                  bank reuse.
--
-- Backward compatible + idempotent: ADD COLUMN / CREATE INDEX IF NOT
-- EXISTS, no NOT NULL, no CHECK constraint (historical rows stay NULL =
-- "unknown", never a match; the app validates angles on write). The
-- backend probes for these columns once at runtime, so deploying code
-- before running this migration is safe; run it (backend:
-- npm run migrate) to start storing subtopic/angle on new questions.

ALTER TABLE question_bank
    ADD COLUMN IF NOT EXISTS subtopic TEXT;

ALTER TABLE question_bank
    ADD COLUMN IF NOT EXISTS question_angle TEXT;

CREATE INDEX IF NOT EXISTS question_bank_subtopic_coverage_idx
    ON question_bank (subject_id, unit_id, subtopic, question_angle)
    WHERE is_active = TRUE;
