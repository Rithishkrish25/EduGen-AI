-- Uploaded file bytes live in PostgreSQL so they survive redeploys on
-- ephemeral-disk hosts (Render free /tmp is wiped on every deploy).
-- Keyed by the stored file name already recorded on documents,
-- class_assignment_submissions and subject_resources rows.
CREATE TABLE IF NOT EXISTS stored_files (
    storage_key VARCHAR(255) PRIMARY KEY,
    file_data BYTEA NOT NULL,
    mime_type VARCHAR(255),
    file_size BIGINT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);
