-- Staff-added subjects need admin approval before use.
-- Existing subjects (incl. seeded AD3501) default to 'approved'.
ALTER TABLE subjects
    ADD COLUMN IF NOT EXISTS approval_status VARCHAR(20) NOT NULL DEFAULT 'approved',
    ADD COLUMN IF NOT EXISTS rejection_reason TEXT,
    ADD COLUMN IF NOT EXISTS reviewed_by UUID REFERENCES users (id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint WHERE conname = 'subjects_approval_status_check'
    ) THEN
        ALTER TABLE subjects
            ADD CONSTRAINT subjects_approval_status_check
            CHECK (approval_status IN ('approved', 'pending_approval', 'rejected'));
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS subjects_approval_status_idx
    ON subjects (approval_status);

-- A staff member asking to be assigned to an already-existing approved
-- subject (instead of creating a duplicate) also goes through admin approval.
CREATE TABLE IF NOT EXISTS subject_assignment_requests (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    staff_id UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    subject_id UUID NOT NULL REFERENCES subjects (id) ON DELETE CASCADE,
    status VARCHAR(20) NOT NULL DEFAULT 'pending_approval'
        CHECK (status IN ('pending_approval', 'approved', 'rejected')),
    rejection_reason TEXT,
    reviewed_by UUID REFERENCES users (id) ON DELETE SET NULL,
    reviewed_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE UNIQUE INDEX IF NOT EXISTS subject_assignment_requests_pending_unique_idx
    ON subject_assignment_requests (staff_id, subject_id)
    WHERE status = 'pending_approval';

CREATE INDEX IF NOT EXISTS subject_assignment_requests_status_idx
    ON subject_assignment_requests (status);
CREATE INDEX IF NOT EXISTS subject_assignment_requests_staff_idx
    ON subject_assignment_requests (staff_id);
