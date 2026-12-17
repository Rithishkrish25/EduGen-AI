-- 028_peer_review_group_assignments.sql
-- Canvas-style peer review + group assignments for the existing
-- Class Assignments feature (023_class_assignments.sql, rubric 025).
--
-- Deploy-before-migration safety: every new column/table lives in NEW
-- tables only. No existing table is altered and no existing query
-- selects from these tables, so deploying the new backend/frontend
-- before this migration is applied cannot break existing class
-- assignment flows. The new peer/group endpoints detect the missing
-- tables (SQLSTATE 42P01) and report "not available yet" instead of
-- failing with a 500 (see backend/src/services/peerGroup.service.ts).
--
-- New tables:
--   class_assignment_peer_group_settings - per-assignment opt-in:
--       peer review on/off, reviews per submission, peer deadline,
--       group mode (none / staff_assigned / self_signup), max size.
--       No row = both features off (the default for old assignments).
--   class_assignment_groups              - one group per assignment
--   class_assignment_group_members       - one group per student per
--                                          assignment (unique pair)
--   class_assignment_group_submissions   - links the ONE submission
--       row (class_assignment_submissions, owned by the member who
--       uploaded it) that counts as the group's submission.
--   class_assignment_peer_reviews        - anonymous allocations:
--       reviewer -> submission, rubric scores + comment when done.
--       reviewee_student_id is stored for staff reporting / self-review
--       prevention and is NEVER returned to students.
--
-- Idempotent: CREATE TABLE / INDEX IF NOT EXISTS — safe to re-run.
-- Apply via the migration runner (backend: npm run migrate) or psql.

CREATE TABLE IF NOT EXISTS class_assignment_peer_group_settings (
    assignment_id          UUID PRIMARY KEY
                           REFERENCES class_assignments (id) ON DELETE CASCADE,
    peer_review_enabled    BOOLEAN NOT NULL DEFAULT FALSE,
    reviews_per_submission INTEGER NOT NULL DEFAULT 2
                           CHECK (reviews_per_submission BETWEEN 1 AND 10),
    peer_review_deadline   TIMESTAMPTZ,
    group_mode             VARCHAR(20) NOT NULL DEFAULT 'none'
                           CHECK (group_mode IN ('none', 'staff_assigned', 'self_signup')),
    max_group_size         INTEGER NOT NULL DEFAULT 4
                           CHECK (max_group_size BETWEEN 2 AND 20),
    created_at             TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS class_assignment_groups (
    id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id UUID NOT NULL
                  REFERENCES class_assignments (id) ON DELETE CASCADE,
    name          VARCHAR(120) NOT NULL CHECK (LENGTH(TRIM(name)) > 0),
    created_by    UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Group names are unique per assignment, case-insensitively.
CREATE UNIQUE INDEX IF NOT EXISTS class_assignment_groups_assignment_name_unique
    ON class_assignment_groups (assignment_id, LOWER(name));
CREATE INDEX IF NOT EXISTS class_assignment_groups_assignment_idx
    ON class_assignment_groups (assignment_id);

CREATE TABLE IF NOT EXISTS class_assignment_group_members (
    group_id      UUID NOT NULL
                  REFERENCES class_assignment_groups (id) ON DELETE CASCADE,
    -- Denormalised so "one group per student per assignment" is a
    -- plain unique constraint (also kept consistent by the service).
    assignment_id UUID NOT NULL
                  REFERENCES class_assignments (id) ON DELETE CASCADE,
    student_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    role          VARCHAR(20) NOT NULL DEFAULT 'member'
                  CHECK (role IN ('leader', 'member')),
    joined_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (group_id, student_id),
    CONSTRAINT class_assignment_group_members_one_group_per_student
        UNIQUE (assignment_id, student_id)
);

CREATE INDEX IF NOT EXISTS class_assignment_group_members_group_idx
    ON class_assignment_group_members (group_id);
CREATE INDEX IF NOT EXISTS class_assignment_group_members_student_idx
    ON class_assignment_group_members (student_id);

CREATE TABLE IF NOT EXISTS class_assignment_group_submissions (
    assignment_id UUID NOT NULL
                  REFERENCES class_assignments (id) ON DELETE CASCADE,
    group_id      UUID NOT NULL UNIQUE
                  REFERENCES class_assignment_groups (id) ON DELETE CASCADE,
    submission_id UUID NOT NULL UNIQUE
                  REFERENCES class_assignment_submissions (id) ON DELETE CASCADE,
    submitted_by  UUID REFERENCES users (id) ON DELETE SET NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (assignment_id, group_id)
);

CREATE TABLE IF NOT EXISTS class_assignment_peer_reviews (
    id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    assignment_id      UUID NOT NULL
                       REFERENCES class_assignments (id) ON DELETE CASCADE,
    submission_id      UUID NOT NULL
                       REFERENCES class_assignment_submissions (id) ON DELETE CASCADE,
    reviewer_student_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    -- Internal only (staff reporting + no-self-review); never exposed
    -- to the reviewer. For group submissions this is the uploader.
    reviewee_student_id UUID REFERENCES users (id) ON DELETE SET NULL,
    status             VARCHAR(20) NOT NULL DEFAULT 'assigned'
                       CHECK (status IN ('assigned', 'completed')),
    -- [{criterionId, criterion, score, points}] like rubric_scores (025).
    rubric_scores      JSONB
                       CHECK (rubric_scores IS NULL OR jsonb_typeof(rubric_scores) = 'array'),
    total_score        NUMERIC(8, 2)
                       CHECK (total_score IS NULL OR total_score >= 0),
    comment            TEXT,
    allocated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at       TIMESTAMPTZ,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT class_assignment_peer_reviews_unique_allocation
        UNIQUE (assignment_id, reviewer_student_id, submission_id),
    CONSTRAINT class_assignment_peer_reviews_no_self_review
        CHECK (reviewee_student_id IS NULL
               OR reviewer_student_id <> reviewee_student_id)
);

CREATE INDEX IF NOT EXISTS class_assignment_peer_reviews_assignment_idx
    ON class_assignment_peer_reviews (assignment_id);
CREATE INDEX IF NOT EXISTS class_assignment_peer_reviews_reviewer_idx
    ON class_assignment_peer_reviews (assignment_id, reviewer_student_id);
CREATE INDEX IF NOT EXISTS class_assignment_peer_reviews_submission_idx
    ON class_assignment_peer_reviews (submission_id);
