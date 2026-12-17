-- 025_phase2_lms.sql
-- Phase-2 LMS on top of class assignments (023) + Canvas bundle (024):
--   attendance_records   - one mark per subject + student + date
--   subject_resources    - staff-uploaded file (pdf/ppt/image) or link
--                          per subject
--   discussion_threads   - per-subject discussion board threads
--   discussion_replies   - replies (cascade with their thread)
--   class_assignments.rubric             - optional JSONB rubric
--                                          [{id, criterion, points}]
--   class_assignment_submissions.rubric_scores
--                                        - optional JSONB per-criterion
--                                          scores given while grading
--
-- Eligibility / ownership stay in the service layer (no enrollment
-- table): students match a subject by department + semester, staff
-- must be actively assigned to the subject.
--
-- Idempotent: CREATE TABLE / INDEX IF NOT EXISTS, ADD COLUMN IF NOT
-- EXISTS — safe to re-run. Apply via the migration runner
-- (backend: npm run migrate) or psql BEFORE deploying the Phase-2
-- backend (assignment queries select the rubric columns).

CREATE TABLE IF NOT EXISTS attendance_records (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id UUID NOT NULL REFERENCES subjects (id) ON DELETE RESTRICT,
    student_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    marked_by  UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    date       DATE NOT NULL,
    status     VARCHAR(20) NOT NULL
               CHECK (status IN ('present', 'absent', 'late')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT attendance_records_subject_student_date_unique
        UNIQUE (subject_id, student_id, date)
);

CREATE INDEX IF NOT EXISTS attendance_records_subject_date_idx
    ON attendance_records (subject_id, date);
CREATE INDEX IF NOT EXISTS attendance_records_student_date_idx
    ON attendance_records (student_id, date DESC);
CREATE INDEX IF NOT EXISTS attendance_records_marked_by_idx
    ON attendance_records (marked_by);

CREATE TABLE IF NOT EXISTS subject_resources (
    id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id       UUID NOT NULL REFERENCES subjects (id) ON DELETE RESTRICT,
    staff_id         UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    title            VARCHAR(255) NOT NULL
                     CHECK (LENGTH(TRIM(title)) > 0),
    description      TEXT
                     CHECK (description IS NULL OR LENGTH(description) <= 5000),
    resource_type    VARCHAR(20) NOT NULL
                     CHECK (resource_type IN ('pdf', 'ppt', 'image', 'link')),
    -- Link resources carry a URL and no file; file resources carry a
    -- storage key (utils/storage generateStoredFileName, resolved via
    -- services/storage.service) and no URL.
    url              TEXT,
    stored_file_name VARCHAR(255),
    file_name        VARCHAR(500),
    mime_type        VARCHAR(150),
    -- 20 MB hard cap, mirrored in the upload middleware + helpers.
    file_size        BIGINT
                     CHECK (file_size IS NULL
                            OR (file_size > 0 AND file_size <= 20971520)),
    created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT subject_resources_link_or_file_check CHECK (
        (resource_type = 'link' AND url IS NOT NULL
         AND stored_file_name IS NULL)
        OR (resource_type <> 'link' AND stored_file_name IS NOT NULL
            AND file_name IS NOT NULL AND mime_type IS NOT NULL
            AND file_size IS NOT NULL)
    )
);

CREATE INDEX IF NOT EXISTS subject_resources_subject_idx
    ON subject_resources (subject_id, created_at DESC);
CREATE INDEX IF NOT EXISTS subject_resources_staff_idx
    ON subject_resources (staff_id);

CREATE TABLE IF NOT EXISTS discussion_threads (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id  UUID NOT NULL REFERENCES subjects (id) ON DELETE RESTRICT,
    author_id   UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    author_role VARCHAR(20) NOT NULL
                CHECK (author_role IN ('student', 'staff', 'admin')),
    title       VARCHAR(255) NOT NULL
                CHECK (LENGTH(TRIM(title)) > 0),
    body        TEXT NOT NULL
                CHECK (LENGTH(TRIM(body)) BETWEEN 1 AND 5000),
    is_pinned   BOOLEAN NOT NULL DEFAULT FALSE,
    is_locked   BOOLEAN NOT NULL DEFAULT FALSE,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Board list order: pinned first, then most recently active.
CREATE INDEX IF NOT EXISTS discussion_threads_subject_idx
    ON discussion_threads (subject_id, is_pinned DESC, updated_at DESC);
CREATE INDEX IF NOT EXISTS discussion_threads_author_idx
    ON discussion_threads (author_id);

CREATE TABLE IF NOT EXISTS discussion_replies (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id   UUID NOT NULL
                REFERENCES discussion_threads (id) ON DELETE CASCADE,
    author_id   UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    author_role VARCHAR(20) NOT NULL
                CHECK (author_role IN ('student', 'staff', 'admin')),
    body        TEXT NOT NULL
                CHECK (LENGTH(TRIM(body)) BETWEEN 1 AND 5000),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS discussion_replies_thread_idx
    ON discussion_replies (thread_id, created_at ASC);
CREATE INDEX IF NOT EXISTS discussion_replies_author_idx
    ON discussion_replies (author_id);

-- Optional grading rubric: [{id, criterion, points}], points summing
-- to max_marks (validated in the service layer). NULL = no rubric.
ALTER TABLE class_assignments
    ADD COLUMN IF NOT EXISTS rubric JSONB
    CHECK (rubric IS NULL OR jsonb_typeof(rubric) = 'array');

-- Per-criterion scores given while grading:
-- [{criterionId, criterion, score, points}]. NULL = graded with plain
-- marks (or not graded yet).
ALTER TABLE class_assignment_submissions
    ADD COLUMN IF NOT EXISTS rubric_scores JSONB
    CHECK (rubric_scores IS NULL OR jsonb_typeof(rubric_scores) = 'array');
