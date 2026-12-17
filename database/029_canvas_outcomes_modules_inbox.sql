-- 029_canvas_outcomes_modules_inbox.sql
-- Canvas extras (Task C): learning-outcome mastery alignment, course
-- modules with completion tracking, and staff<->student inbox threads.
--
--   outcome_assessment_links - explicit CO <-> assessment alignment.
--     assessment_type/assessment_id is polymorphic (class_assignments
--     or quizzes) so there is deliberately no FK on assessment_id;
--     the service layer verifies the assessment belongs to the same
--     subject as the course outcome before inserting. Quizzes with a
--     unit also infer CO<unit_number> at read time (the convention
--     used across this app) when they have no explicit link.
--   course_modules           - ordered, draft/published module per subject
--   course_module_items      - resource / assignment / quiz placed in a
--                              module with its own order + required flag
--   module_item_completions  - manual completion rows (resources).
--                              Assignment/quiz completion is derived at
--                              read time from submissions/attempts, so
--                              it can never be faked by a manual tick.
--   inbox_threads            - one staff<->student conversation, with an
--                              optional subject context
--   inbox_messages           - messages; read_at is set when the other
--                              participant opens/marks the thread read
--                              (exactly two participants, so one
--                              timestamp is enough for unread counts)
--
-- Eligibility / ownership stay in the service layer (no enrollment
-- table): students match a subject by department + semester, staff
-- must be actively assigned to the subject.
--
-- Idempotent: CREATE TABLE / INDEX IF NOT EXISTS — safe to re-run.
-- Apply via the migration runner (backend: npm run migrate) or psql
-- BEFORE deploying the Task C backend.

CREATE TABLE IF NOT EXISTS outcome_assessment_links (
    id                UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    course_outcome_id UUID NOT NULL
                      REFERENCES course_outcomes (id) ON DELETE CASCADE,
    assessment_type   VARCHAR(20) NOT NULL
                      CHECK (assessment_type IN ('assignment', 'quiz')),
    assessment_id     UUID NOT NULL,
    -- Relative weight of this assessment in the CO mastery average
    -- (each assessment contributes its own percentage, weighted).
    weight            NUMERIC(5, 2) NOT NULL DEFAULT 1
                      CHECK (weight > 0 AND weight <= 10),
    created_by        UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT outcome_assessment_links_unique
        UNIQUE (course_outcome_id, assessment_type, assessment_id)
);

CREATE INDEX IF NOT EXISTS outcome_assessment_links_outcome_idx
    ON outcome_assessment_links (course_outcome_id);
CREATE INDEX IF NOT EXISTS outcome_assessment_links_assessment_idx
    ON outcome_assessment_links (assessment_type, assessment_id);

CREATE TABLE IF NOT EXISTS course_modules (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id  UUID NOT NULL REFERENCES subjects (id) ON DELETE RESTRICT,
    staff_id    UUID NOT NULL REFERENCES users (id) ON DELETE RESTRICT,
    title       VARCHAR(255) NOT NULL CHECK (LENGTH(TRIM(title)) > 0),
    description TEXT CHECK (description IS NULL OR LENGTH(description) <= 5000),
    position    INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
    status      VARCHAR(20) NOT NULL DEFAULT 'draft'
                CHECK (status IN ('draft', 'published')),
    created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS course_modules_subject_position_idx
    ON course_modules (subject_id, position, created_at);
CREATE INDEX IF NOT EXISTS course_modules_staff_idx
    ON course_modules (staff_id);

CREATE TABLE IF NOT EXISTS course_module_items (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    module_id     UUID NOT NULL
                  REFERENCES course_modules (id) ON DELETE CASCADE,
    item_type     VARCHAR(20) NOT NULL
                  CHECK (item_type IN ('resource', 'assignment', 'quiz')),
    resource_id   UUID REFERENCES subject_resources (id) ON DELETE CASCADE,
    assignment_id UUID REFERENCES class_assignments (id) ON DELETE CASCADE,
    quiz_id       UUID REFERENCES quizzes (id) ON DELETE CASCADE,
    -- Optional display-title override; NULL shows the target's title.
    title         VARCHAR(255) CHECK (title IS NULL OR LENGTH(TRIM(title)) > 0),
    position      INTEGER NOT NULL DEFAULT 0 CHECK (position >= 0),
    is_required   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT course_module_items_exactly_one_target CHECK (
        (item_type = 'resource'   AND resource_id IS NOT NULL
         AND assignment_id IS NULL AND quiz_id IS NULL)
        OR (item_type = 'assignment' AND assignment_id IS NOT NULL
            AND resource_id IS NULL AND quiz_id IS NULL)
        OR (item_type = 'quiz' AND quiz_id IS NOT NULL
            AND resource_id IS NULL AND assignment_id IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS course_module_items_module_position_idx
    ON course_module_items (module_id, position, created_at);
-- The same target may appear in several modules, but only once per module.
CREATE UNIQUE INDEX IF NOT EXISTS course_module_items_module_resource_unique
    ON course_module_items (module_id, resource_id)
    WHERE resource_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS course_module_items_module_assignment_unique
    ON course_module_items (module_id, assignment_id)
    WHERE assignment_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS course_module_items_module_quiz_unique
    ON course_module_items (module_id, quiz_id)
    WHERE quiz_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS module_item_completions (
    id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    module_item_id UUID NOT NULL
                   REFERENCES course_module_items (id) ON DELETE CASCADE,
    student_id     UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    completed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT module_item_completions_item_student_unique
        UNIQUE (module_item_id, student_id)
);

CREATE INDEX IF NOT EXISTS module_item_completions_student_idx
    ON module_item_completions (student_id);
CREATE INDEX IF NOT EXISTS module_item_completions_item_idx
    ON module_item_completions (module_item_id);

CREATE TABLE IF NOT EXISTS inbox_threads (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    subject_id      UUID REFERENCES subjects (id) ON DELETE SET NULL,
    staff_id        UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    student_id      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    created_by      UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    title           VARCHAR(255) NOT NULL CHECK (LENGTH(TRIM(title)) > 0),
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT inbox_threads_distinct_participants
        CHECK (staff_id <> student_id)
);

CREATE INDEX IF NOT EXISTS inbox_threads_staff_recent_idx
    ON inbox_threads (staff_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS inbox_threads_student_recent_idx
    ON inbox_threads (student_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS inbox_threads_subject_idx
    ON inbox_threads (subject_id);

CREATE TABLE IF NOT EXISTS inbox_messages (
    id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    thread_id  UUID NOT NULL REFERENCES inbox_threads (id) ON DELETE CASCADE,
    sender_id  UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    sender_role VARCHAR(20) NOT NULL
               CHECK (sender_role IN ('student', 'staff', 'admin')),
    body       TEXT NOT NULL CHECK (LENGTH(TRIM(body)) BETWEEN 1 AND 5000),
    read_at    TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS inbox_messages_thread_created_idx
    ON inbox_messages (thread_id, created_at ASC);
-- Unread lookups: messages in a thread not sent by the reader, unread.
CREATE INDEX IF NOT EXISTS inbox_messages_unread_idx
    ON inbox_messages (thread_id, sender_id)
    WHERE read_at IS NULL;
