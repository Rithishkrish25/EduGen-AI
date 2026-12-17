/**
 * Pure validation for POST /api/auth/setup-admin (first-admin setup).
 * Kept DB-free so it can be unit-tested; the controller maps a
 * problem string to HTTP 400.
 */

import { isNonEmptyString, isValidEmail } from "./validation";

export const SETUP_ADMIN_MIN_PASSWORD_LENGTH = 8;
export const SETUP_ADMIN_MAX_PASSWORD_LENGTH = 128;
export const SETUP_ADMIN_MAX_NAME_LENGTH = 150;
export const SETUP_ADMIN_MAX_EMAIL_LENGTH = 254;

export interface SetupAdminInput {
  fullName: string;
  email: string;
  password: string;
}

export type SetupAdminValidation =
  | { ok: true; input: SetupAdminInput }
  | { ok: false; message: string };

export function validateSetupAdminInput(
  body: unknown
): SetupAdminValidation {
  const record: Record<string, unknown> =
    body !== null && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const { fullName, email, password } = record;

  if (
    !isNonEmptyString(fullName) ||
    fullName.trim().length > SETUP_ADMIN_MAX_NAME_LENGTH
  ) {
    return { ok: false, message: "Full name is required" };
  }
  if (
    !isValidEmail(email) ||
    (email as string).trim().length > SETUP_ADMIN_MAX_EMAIL_LENGTH
  ) {
    return { ok: false, message: "A valid email is required" };
  }
  if (
    typeof password !== "string" ||
    password.length < SETUP_ADMIN_MIN_PASSWORD_LENGTH
  ) {
    return {
      ok: false,
      message: `Password must be at least ${SETUP_ADMIN_MIN_PASSWORD_LENGTH} characters`,
    };
  }
  if (password.length > SETUP_ADMIN_MAX_PASSWORD_LENGTH) {
    return {
      ok: false,
      message: `Password must be at most ${SETUP_ADMIN_MAX_PASSWORD_LENGTH} characters`,
    };
  }
  return {
    ok: true,
    input: {
      fullName: fullName.trim(),
      email: (email as string).trim().toLowerCase(),
      password,
    },
  };
}
