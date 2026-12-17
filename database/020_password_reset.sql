-- 020_password_reset.sql
-- Password reset + email-verification scaffolding (worker B, security/auth).
--
-- What this adds:
--   password_reset_tokens       hashed, expiring, single-use reset tokens
--   email_verification_tokens   hashed, expiring, single-use verify tokens
--   users.email_verified        existing accounts default to TRUE (they were
--                               created before verification existed); the
--                               column default is then flipped to FALSE so
--                               NEW registrations start unverified. Login
--                               is NOT blocked for unverified users.
--   users.email_verified_at     when verification completed (NULL = pending)
--   users.must_change_password  IF NOT EXISTS only — migration
--                               022_must_change_password.sql owns this
--                               column; repeating it here idempotently
--                               keeps 020 safe to apply on its own.
--
-- Token storage rules (enforced by backend/src/utils/resetToken.ts +
-- backend/src/services/auth.service.ts):
--   - Only the SHA-256 hash of a token is stored (token_hash), never the
--     raw token that travels in the email link.
--   - used_at IS NULL + expires_at > NOW()  =>  token is still redeemable.
--   - Issuing a new token invalidates the user's previous unused tokens;
--     redeeming one invalidates all the others.
--
-- Idempotency: every statement uses IF NOT EXISTS / guarded DO blocks, so
-- running this file twice is safe. Note the email_verified default flip is
-- also idempotent (setting DEFAULT FALSE twice changes nothing, and rows
-- already present keep their stored value).
--
-- Do not run automatically. Apply manually via psql, as with every other
-- migration in this project:
--   psql -h <host> -U <user> -d <db> -f 020_password_reset.sql
--
-- Until this migration is applied the backend degrades honestly:
-- forgot-password still returns its generic no-enumeration response and
-- login/register keep working (verification flags read as verified).

CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- ---------------------------------------------------------------------------
-- Step 1: users columns (email verification + must-change-password)
-- ---------------------------------------------------------------------------
-- Existing rows receive TRUE here: accounts created before verification
-- existed must not suddenly become "unverified".
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS email_verified_at TIMESTAMPTZ DEFAULT NULL;

-- From now on NEW registrations start unverified (scaffolding only —
-- nothing blocks login; verification is completed via the emailed link).
ALTER TABLE users
  ALTER COLUMN email_verified SET DEFAULT FALSE;

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS must_change_password BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS users_email_verified_idx
  ON users (email_verified)
  WHERE email_verified = FALSE;

-- ---------------------------------------------------------------------------
-- Step 2: password_reset_tokens
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS password_reset_tokens_token_hash_idx
  ON password_reset_tokens (token_hash);

CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx
  ON password_reset_tokens (user_id, used_at, expires_at);

-- ---------------------------------------------------------------------------
-- Step 3: email_verification_tokens
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS email_verification_tokens (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    UUID NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at    TIMESTAMPTZ DEFAULT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS email_verification_tokens_token_hash_idx
  ON email_verification_tokens (token_hash);

CREATE INDEX IF NOT EXISTS email_verification_tokens_user_idx
  ON email_verification_tokens (user_id, used_at, expires_at);
