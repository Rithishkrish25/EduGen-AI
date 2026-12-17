-- 023_class_assignments.sql
-- Canvas-style class assignments: staff publish an assignment for a
-- subject, eligible students (department + semester match, the same
-- eligibility model as subjects/quizzes — there is no enrollment table)
-- upload one file each, staff grade with marks + feedback.
--
-- This is separate from the existing question-paper "assignments"
-- generator (migration 018, tables assignments /
-- assignment_student_papers), which is untouched.
--
-- New tables:
--   class_assignments            - one assignment per subject
--   class_assignment_submissions - one uploaded file per student
--                                  (unique per assignment + student;
--                                  resubmitting replaces the row's file)
--
-- Notification rows reuse the existing notifications table with
-- type = 'general' (021_notifications.sql), so no constraint change
-- is needed here.
--
-- Idempotent: CREATE TABLE / INDEX IF NOT EXISTS — safe to re-run.
-- Apply via the migration runner (backend: npm run migrate) or psql.

CREATE TABLE IF NOT EXISTS class_assignments (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id      UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    subject_id    UUID NOT NULL REFERENCES subjects (id) ON DELETE RESTRICT,
    title         VARCHAR(255) NOT NULL
                  CHECK (LENGTH(TRIM(title)) > 0),
    instructions  TEXT,
    deadline      TIMESTAMPTZ NOT NULL,
    max_marks     NUMERIC(8, 2) NOT NULL CHECK (max_marks > 0),
    allowed_types TEXT[] NOT NULL DEFAULT ARRAY['pdf']::TEXT[]
                  CHECK (
                      CARDINALITY(allowed_types) >= 1
                      AND allowed_types <@ ARRAY['pdf', 'ppt', 'image']::TEXT[]
                  ),
    allow_late    BOOLEAN NOT NULL DEFAULT FALSE,
    status        VARCHAR(20) NOT NULL DEFAULT 'draft'
                  CHECK (status IN ('draft', 'published')),
    published_at  TIMESTAMPTZ,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS class_assignments_staff_idx
    ON class_assignments (staff_id);
CREATE INDEX IF NOT EXISTS class_assignments_subject_idx
    ON class_assignments (subject_id);
CREATE INDEX IF NOT EXISTS class_assignments_status_idx
    ON class_assignments (status);
CREATE INDEX IF NOT EXISTS class_assignments_deadline_idx
    ON class_assignments (deadline);

CREATE TABLE IF NOT EXISTS class_assignment_submissions (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id    UUID NOT NULL
                     REFERENCES class_assignments (id) ON DELETE CASCADE,
    student_id       UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Original client file name (display / download name).
    file_name        VARCHAR(500) NOT NULL,
    -- Storage key from utils/storage generateStoredFileName()
    -- ("<uuid>.<ext>"); resolved via services/storage.service
    -- (local disk under UPLOAD_DIR, or private Vercel Blob).
    stored_file_name VARCHAR(255) NOT NULL,
    mime_type        VARCHAR(150) NOT NULL,
    -- 20 MB hard cap, mirrored in the upload middleware + helpers.
    file_size        BIGINT NOT NULL
                     CHECK (file_size > 0 AND file_size <= 20971520),
    submitted_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    is_late          BOOLEAN NOT NULL DEFAULT FALSE,
    status           VARCHAR(20) NOT NULL DEFAULT 'submitted'
                     CHECK (status IN ('submitted', 'graded', 'returned')),
    marks            NUMERIC(8, 2) CHECK (marks IS NULL OR marks >= 0),
    feedback         TEXT,
    graded_at        TIMESTAMPTZ,
    graded_by        UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT class_assignment_submissions_assignment_student_unique
        UNIQUE (assignment_id, student_id)
);

CREATE INDEX IF NOT EXISTS class_assignment_submissions_assignment_idx
    ON class_assignment_submissions (assignment_id);
CREATE INDEX IF NOT EXISTS class_assignment_submissions_student_idx
    ON class_assignment_submissions (student_id);
CREATE INDEX IF NOT EXISTS class_assignment_submissions_status_idx
    ON class_assignment_submissions (status);
