-- 024_announcements_comments.sql
-- Canvas bundle on top of class assignments (023_class_assignments.sql):
--   announcements              - staff announcements per subject
--                                (draft/published, optional pin)
--   announcement_reads         - per-student read receipts
--   class_assignment_comments  - private staff<->student comment thread
--                                per assignment + student
--   class_assignment_reminders - deadline-reminder idempotency log
--                                (one row per assignment+student+window)
--   class_assignment_submissions.file_hash
--                              - SHA-256 of the uploaded file, used for
--                                possible-duplicate detection (NULL for
--                                rows submitted before this migration;
--                                those fall back to file_name+file_size)
--
-- Note on assignment status: class_assignments.status stays
-- ('draft', 'published') from 023 — there is no 'closed' state in the
-- DB or service; a passed deadline is derived from `deadline`
-- (student derivedStatus pending/missing/...), so nothing to change.
--
-- Notification rows reuse the existing notifications table with
-- type = 'general' (021_notifications.sql).
--
-- Idempotent: CREATE TABLE / INDEX IF NOT EXISTS, ADD COLUMN IF NOT
-- EXISTS — safe to re-run. Apply via the migration runner
-- (backend: npm run migrate) or psql.

CREATE TABLE IF NOT EXISTS announcements (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id   UUID NOT NULL REFERENCES subjects (id) ON DELETE RESTRICT,
    staff_id     UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    title        VARCHAR(255) NOT NULL
                 CHECK (LENGTH(TRIM(title)) > 0),
    message      TEXT NOT NULL
                 CHECK (LENGTH(TRIM(message)) > 0
                        AND LENGTH(message) <= 10000),
    is_pinned    BOOLEAN NOT NULL DEFAULT FALSE,
    status       VARCHAR(20) NOT NULL DEFAULT 'draft'
                 CHECK (status IN ('draft', 'published')),
    published_at TIMESTAMPTZ,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS announcements_staff_idx
    ON announcements (staff_id);
CREATE INDEX IF NOT EXISTS announcements_subject_idx
    ON announcements (subject_id);
CREATE INDEX IF NOT EXISTS announcements_status_idx
    ON announcements (status);
-- Student/staff list order: pinned first, then newest.
CREATE INDEX IF NOT EXISTS announcements_pinned_created_idx
    ON announcements (is_pinned DESC, created_at DESC);

CREATE TABLE IF NOT EXISTS announcement_reads (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    announcement_id UUID NOT NULL
                    REFERENCES announcements (id) ON DELETE CASCADE,
    user_id         UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    read_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT announcement_reads_announcement_user_unique
        UNIQUE (announcement_id, user_id)
);

CREATE INDEX IF NOT EXISTS announcement_reads_user_idx
    ON announcement_reads (user_id);

CREATE TABLE IF NOT EXISTS class_assignment_comments (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id UUID NOT NULL
                  REFERENCES class_assignments (id) ON DELETE CASCADE,
    -- The student whose private thread this is (staff replies land in
    -- the same thread with student_id = that student).
    student_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    author_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    author_role   VARCHAR(20) NOT NULL
                  CHECK (author_role IN ('student', 'staff', 'admin')),
    body          TEXT NOT NULL
                  CHECK (LENGTH(TRIM(body)) BETWEEN 1 AND 2000),
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS class_assignment_comments_thread_idx
    ON class_assignment_comments (assignment_id, student_id, created_at);
CREATE INDEX IF NOT EXISTS class_assignment_comments_author_idx
    ON class_assignment_comments (author_id);

CREATE TABLE IF NOT EXISTS class_assignment_reminders (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id UUID NOT NULL
                  REFERENCES class_assignments (id) ON DELETE CASCADE,
    student_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Reminder window in hours before the deadline (24 or 2).
    window_hours  INTEGER NOT NULL CHECK (window_hours IN (24, 2)),
    sent_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT class_assignment_reminders_assignment_student_window_unique
        UNIQUE (assignment_id, student_id, window_hours)
);

CREATE INDEX IF NOT EXISTS class_assignment_reminders_assignment_idx
    ON class_assignment_reminders (assignment_id);

-- SHA-256 hex digest (64 chars) of the submission file bytes.
ALTER TABLE class_assignment_submissions
    ADD COLUMN IF NOT EXISTS file_hash VARCHAR(64)
    CHECK (file_hash IS NULL OR file_hash ~ '^[0-9a-f]{64}$');

CREATE INDEX IF NOT EXISTS class_assignment_submissions_hash_idx
    ON class_assignment_submissions (assignment_id, file_hash);
