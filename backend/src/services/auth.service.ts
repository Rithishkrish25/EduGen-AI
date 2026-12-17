import { pool } from "../config/database";
import { SafeUserProfile, UserRow } from "../types";
import { ConflictError, isUniqueViolation } from "../utils/errors";
import { hashPassword } from "../utils/password";
import {
  EMAIL_VERIFICATION_TTL_MS,
  PASSWORD_RESET_TTL_MS,
  createTokenPair,
  hashResetToken,
  isResetTokenExpired,
  isValidResetTokenFormat,
  verifyResetToken,
} from "../utils/resetToken";

export { ConflictError };

const USER_COLUMNS =
  "id, full_name, email, password_hash, role, department, department_id, year, semester, register_number, employee_id, is_active, created_at, updated_at";

/**
 * UserRow plus the security flags added by database/020_password_reset.sql
 * (and 022 for must_change_password). The flags live outside types/index.ts
 * so this worker does not need to edit shared type definitions.
 */
export interface AuthUserRow extends UserRow {
  email_verified: boolean;
  must_change_password: boolean;
}

export interface SafeProfileWithAuthFlags extends SafeUserProfile {
  emailVerified: boolean;
  mustChangePassword: boolean;
}

type SafeProfileSource = Pick<
  UserRow,
  | "id"
  | "full_name"
  | "email"
  | "role"
  | "department"
  | "year"
  | "semester"
  | "register_number"
  | "employee_id"
  | "is_active"
> &
  Partial<Pick<AuthUserRow, "email_verified" | "must_change_password">>;

export function toSafeProfile(
  row: SafeProfileSource
): SafeProfileWithAuthFlags {
  return {
    id: row.id,
    fullName: row.full_name,
    email: row.email,
    role: row.role,
    department: row.department,
    year: row.year,
    semester: row.semester,
    registerNumber: row.register_number,
    employeeId: row.employee_id,
    isActive: row.is_active,
    // Rows fetched before migration 020 (or by other services) have no
    // flag columns: existing accounts count as verified, and nobody is
    // forced into a password change by a missing column.
    emailVerified: row.email_verified ?? true,
    mustChangePassword: row.must_change_password ?? false,
  };
}

/** Canonical email form used for storage, lookup and rate-limit keys. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

function mapUniqueViolation(error: unknown): never {
  if (isUniqueViolation(error)) {
    if (error.constraint?.includes("email")) {
      throw new ConflictError("An account with this email already exists");
    }
    if (error.constraint?.includes("register_number")) {
      throw new ConflictError(
        "An account with this register number already exists"
      );
    }
    if (error.constraint?.includes("employee_id")) {
      throw new ConflictError(
        "An account with this employee ID already exists"
      );
    }
    throw new ConflictError("Account already exists");
  }

  throw error;
}

/* ------------------------------------------------------------------ */
/* Security flags (migration-tolerant)                                 */
/* ------------------------------------------------------------------ */

interface FlagColumns {
  emailVerified: boolean;
  emailVerifiedAt: boolean;
  mustChangePassword: boolean;
}

let flagColumnsCheck: Promise<FlagColumns> | null = null;

function detectFlagColumns(): Promise<FlagColumns> {
  if (!flagColumnsCheck) {
    flagColumnsCheck = pool
      .query<{ column_name: string }>(
        `SELECT column_name FROM information_schema.columns
          WHERE table_name = 'users'
            AND column_name IN ('email_verified', 'email_verified_at', 'must_change_password')`
      )
      .then((result) => {
        const present = new Set(result.rows.map((row) => row.column_name));
        const flags: FlagColumns = {
          emailVerified: present.has("email_verified"),
          emailVerifiedAt: present.has("email_verified_at"),
          mustChangePassword: present.has("must_change_password"),
        };
        if (!flags.emailVerified || !flags.mustChangePassword) {
          // Migration not (fully) applied yet — re-check on the next call
          // so applying it does not require a backend restart.
          flagColumnsCheck = null;
        }
        return flags;
      })
      .catch(() => {
        flagColumnsCheck = null;
        return { emailVerified: false, emailVerifiedAt: false, mustChangePassword: false };
      });
  }
  return flagColumnsCheck;
}

async function attachAuthFlags(row: UserRow): Promise<AuthUserRow> {
  const fallback: AuthUserRow = {
    ...row,
    email_verified: true,
    must_change_password: false,
  };
  try {
    const columns = await detectFlagColumns();
    if (!columns.emailVerified && !columns.mustChangePassword) {
      return fallback;
    }
    const selected = [
      columns.emailVerified ? "email_verified" : "TRUE AS email_verified",
      columns.mustChangePassword
        ? "must_change_password"
        : "FALSE AS must_change_password",
    ].join(", ");
    const result = await pool.query<{
      email_verified: boolean;
      must_change_password: boolean;
    }>(`SELECT ${selected} FROM users WHERE id = $1`, [row.id]);
    const flags = result.rows[0];
    if (!flags) {
      return fallback;
    }
    return {
      ...row,
      email_verified: flags.email_verified ?? true,
      must_change_password: flags.must_change_password ?? false,
    };
  } catch {
    // Flags must never break sign-in; defaults above are the safe reading
    // for pre-migration accounts.
    return fallback;
  }
}

/* ------------------------------------------------------------------ */
/* Registration + lookup                                               */
/* ------------------------------------------------------------------ */

/* ------------------------------------------------------------------ */
/* First-admin setup (fresh deployment, no admin yet)                  */
/* ------------------------------------------------------------------ */

/** True when at least one admin account exists (any active state). */
export async function adminExists(): Promise<boolean> {
  const result = await pool.query(
    "SELECT 1 FROM users WHERE role = 'admin' LIMIT 1"
  );
  return Boolean(result.rows[0]);
}

export interface SetupAdminServiceInput {
  fullName: string;
  email: string;
  password: string;
}

/**
 * Create the first admin. Race-safe: an advisory transaction lock
 * serializes concurrent setup attempts, and the existence check runs
 * inside the same transaction as the insert. Throws ConflictError
 * (HTTP 409) when an admin already exists or the email is taken.
 */
export async function createFirstAdmin(
  input: SetupAdminServiceInput
): Promise<SafeProfileWithAuthFlags> {
  const passwordHash = await hashPassword(input.password);
  const email = normalizeEmail(input.email);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('edugen_setup_admin'))"
    );
    const existing = await client.query(
      "SELECT 1 FROM users WHERE role = 'admin' LIMIT 1"
    );
    if (existing.rows[0]) {
      throw new ConflictError(
        "An admin account already exists. Sign in with that account."
      );
    }
    const result = await client.query<UserRow>(
      `INSERT INTO users (full_name, email, password_hash, role, is_active)
       VALUES ($1, $2, $3, 'admin', TRUE)
       RETURNING ${USER_COLUMNS}`,
      [input.fullName.trim(), email, passwordHash]
    );
    await client.query("COMMIT");
    return toSafeProfile(result.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (error instanceof ConflictError) throw error;
    return mapUniqueViolation(error);
  } finally {
    client.release();
  }
}

export interface StudentRegistrationInput {
  fullName: string;
  email: string;
  password: string;
  departmentId: string;
  departmentName: string;
  year: number;
  semester: number;
  registerNumber: string;
}

export async function registerStudent(
  input: StudentRegistrationInput
): Promise<SafeProfileWithAuthFlags> {
  const passwordHash = await hashPassword(input.password);
  const email = normalizeEmail(input.email);

  try {
    const result = await pool.query<UserRow>(
      `INSERT INTO users (full_name, email, password_hash, role, department, department_id, year, semester, register_number)
       VALUES ($1, $2, $3, 'student', $4, $5, $6, $7, $8)
       RETURNING ${USER_COLUMNS}`,
      [
        input.fullName.trim(),
        email,
        passwordHash,
        input.departmentName,
        input.departmentId,
        input.year,
        input.semester,
        input.registerNumber.trim(),
      ]
    );
    return toSafeProfile(await attachAuthFlags(result.rows[0]));
  } catch (error) {
    return mapUniqueViolation(error);
  }
}

export interface StaffRegistrationInput {
  fullName: string;
  email: string;
  password: string;
  departmentId: string;
  departmentName: string;
  employeeId: string;
}

export async function registerStaff(
  input: StaffRegistrationInput
): Promise<SafeProfileWithAuthFlags> {
  const passwordHash = await hashPassword(input.password);
  const email = normalizeEmail(input.email);

  try {
    const result = await pool.query<UserRow>(
      `INSERT INTO users (full_name, email, password_hash, role, department, department_id, employee_id, is_active)
       VALUES ($1, $2, $3, 'staff', $4, $5, $6, FALSE)
       RETURNING ${USER_COLUMNS}`,
      [
        input.fullName.trim(),
        email,
        passwordHash,
        input.departmentName,
        input.departmentId,
        input.employeeId.trim(),
      ]
    );
    return toSafeProfile(await attachAuthFlags(result.rows[0]));
  } catch (error) {
    return mapUniqueViolation(error);
  }
}

export async function findUserByEmail(
  email: string
): Promise<AuthUserRow | null> {
  // lower(email) also matches any legacy rows stored with mixed casing.
  const result = await pool.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE lower(email) = $1`,
    [normalizeEmail(email)]
  );
  const row = result.rows[0];
  return row ? attachAuthFlags(row) : null;
}

export async function findUserById(
  id: string
): Promise<AuthUserRow | null> {
  const result = await pool.query<UserRow>(
    `SELECT ${USER_COLUMNS} FROM users WHERE id = $1`,
    [id]
  );
  const row = result.rows[0];
  return row ? attachAuthFlags(row) : null;
}

/* ------------------------------------------------------------------ */
/* Single-use account tokens (password reset + email verification)     */
/* ------------------------------------------------------------------ */

type TokenTable = "password_reset_tokens" | "email_verification_tokens";

export interface IssuedToken {
  /** Raw token for the email link only — never store or return via API. */
  token: string;
  expiresAt: Date;
}

async function issueToken(
  table: TokenTable,
  userId: string,
  ttlMs: number
): Promise<IssuedToken> {
  const { token, tokenHash, expiresAt } = createTokenPair(new Date(), ttlMs);
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // A fresh link invalidates every earlier unused link for this user.
    await client.query(
      `UPDATE ${table} SET used_at = NOW()
        WHERE user_id = $1 AND used_at IS NULL`,
      [userId]
    );
    await client.query(
      `INSERT INTO ${table} (user_id, token_hash, expires_at)
       VALUES ($1, $2, $3)`,
      [userId, tokenHash, expiresAt]
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
  return { token, expiresAt };
}

interface TokenRow {
  id: string;
  user_id: string;
  token_hash: string;
  expires_at: string;
  used_at: string | null;
}

async function findTokenRow(
  table: TokenTable,
  rawToken: string
): Promise<TokenRow | null> {
  if (!isValidResetTokenFormat(rawToken)) {
    return null;
  }
  const result = await pool.query<TokenRow>(
    `SELECT id, user_id, token_hash, expires_at, used_at
       FROM ${table} WHERE token_hash = $1`,
    [hashResetToken(rawToken)]
  );
  const row = result.rows[0];
  if (!row) {
    return null;
  }
  // Defence in depth: constant-time compare + expiry + single-use checks
  // in code, not just in the WHERE clause.
  if (!verifyResetToken(rawToken, row.token_hash)) {
    return null;
  }
  if (row.used_at !== null || isResetTokenExpired(row.expires_at)) {
    return null;
  }
  return row;
}

/** Issue a password-reset token (60-minute, single-use). */
export async function createPasswordResetToken(
  userId: string
): Promise<IssuedToken> {
  return issueToken("password_reset_tokens", userId, PASSWORD_RESET_TTL_MS);
}

/**
 * Redeem a password-reset token and set the new bcrypt password.
 * Returns the user id on success, null for any invalid/expired/used token
 * (callers must not distinguish the reason to the client).
 */
export async function consumePasswordResetToken(
  rawToken: string,
  newPassword: string
): Promise<string | null> {
  const row = await findTokenRow("password_reset_tokens", rawToken);
  if (!row) {
    return null;
  }

  const passwordHash = await hashPassword(newPassword);
  const columns = await detectFlagColumns();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Claim the token atomically — a concurrent redemption loses here.
    const claimed = await client.query(
      `UPDATE password_reset_tokens SET used_at = NOW()
        WHERE id = $1 AND used_at IS NULL AND expires_at > NOW()
        RETURNING id`,
      [row.id]
    );
    if (claimed.rowCount === 0) {
      await client.query("ROLLBACK");
      return null;
    }
    await client.query(
      columns.mustChangePassword
        ? `UPDATE users
              SET password_hash = $1, must_change_password = FALSE,
                  updated_at = NOW()
            WHERE id = $2`
        : `UPDATE users
              SET password_hash = $1, updated_at = NOW()
            WHERE id = $2`,
      [passwordHash, row.user_id]
    );
    // Any other outstanding reset links for this account die too.
    await client.query(
      `UPDATE password_reset_tokens SET used_at = NOW()
        WHERE user_id = $1 AND used_at IS NULL`,
      [row.user_id]
    );
    await client.query("COMMIT");
    return row.user_id;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

/** Issue an email-verification token (24-hour, single-use). */
export async function createEmailVerificationToken(
  userId: string
): Promise<IssuedToken> {
  return issueToken(
    "email_verification_tokens",
    userId,
    EMAIL_VERIFICATION_TTL_MS
  );
}

/**
 * Redeem an email-verification token. Returns the user id on success,
 * null for any invalid/expired/used token. Never blocks login either way.
 */
export async function verifyEmailToken(
  rawToken: string
): Promise<string | null> {
  const row = await findTokenRow("email_verification_tokens", rawToken);
  if (!row) {
    return null;
  }

  const columns = await detectFlagColumns();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const claimed = await client.query(
      `UPDATE email_verification_tokens SET used_at = NOW()
        WHERE id = $1 AND used_at IS NULL AND expires_at > NOW()
        RETURNING id`,
      [row.id]
    );
    if (claimed.rowCount === 0) {
      await client.query("ROLLBACK");
      return null;
    }
    if (columns.emailVerified) {
      await client.query(
        columns.emailVerifiedAt
          ? `UPDATE users
                SET email_verified = TRUE, email_verified_at = NOW(),
                    updated_at = NOW()
              WHERE id = $1`
          : `UPDATE users
                SET email_verified = TRUE, updated_at = NOW()
              WHERE id = $1`,
        [row.user_id]
      );
    }
    await client.query(
      `UPDATE email_verification_tokens SET used_at = NOW()
        WHERE user_id = $1 AND used_at IS NULL`,
      [row.user_id]
    );
    await client.query("COMMIT");
    return row.user_id;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}
