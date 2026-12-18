-- 032_assignment_answer_keys.sql
-- Marking-scheme answer key for assignment questions.
--
-- Template-fallback generation (no AI key / no unit-mapped chunks)
-- produces a marking-scheme answer key per question, mirroring
-- question-paper answer_keys (006): model answer, key points, marks
-- breakdown summing to the blueprint marks, expected diagram/formula.
-- Stored as one JSONB document on the question row; NULL for
-- AI-generated questions (no template key) and older rows.
--
-- Applied by the migration runner at boot (src/utils/migrate.ts);
-- the generation pipeline also tolerates the column being absent.

ALTER TABLE assignment_student_paper_questions
  ADD COLUMN IF NOT EXISTS answer_key JSONB;
