-- 014: internal test number (I / II) on question papers.
-- This file previously contained only the placeholder text "xx",
-- which made every fresh-database migration run fail at 014 and
-- never created the column the backend reads/writes
-- (questionPaper.service.ts: internal_test_number "I" | "II" | null).
ALTER TABLE question_papers
ADD COLUMN IF NOT EXISTS internal_test_number VARCHAR(10)
CHECK (internal_test_number IN ('I', 'II'));
