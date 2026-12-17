-- 022_must_change_password.sql
-- Bulk account creation (admin) issues generated temporary passwords.
-- Accounts created that way must set their own password on first sign-in.
--
-- Additive only: existing rows default to FALSE (no forced change), so
-- current users are unaffected. Bulk-created rows are inserted with TRUE
-- by backend/src/services/bulkAccounts.service.ts, and cleared to FALSE
-- by the change-password handler once the user sets a new password.
--
-- Apply manually (psql) like every other migration in this project.
-- The bulk-accounts service also checks for this column at runtime and
-- still creates accounts (without the flag) if the migration has not
-- been applied yet, so deploying code before this migration is safe --
-- but the forced-change behaviour only works once this is applied.

ALTER TABLE users
    ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

-- Partial index: only the (small) set of accounts still on a temporary
-- password is ever queried by this flag.
CREATE INDEX IF NOT EXISTS users_must_change_password_idx
    ON users (must_change_password)
    WHERE must_change_password = TRUE;
