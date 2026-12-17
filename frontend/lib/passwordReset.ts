/**
 * passwordReset.ts — forgot/reset password + email verification client.
 *
 * Kept separate from lib/api.ts and lib/demo.ts (coordinator-owned):
 * - Demo Mode is handled here directly via isDemoActive(): no network
 *   call is made and the returned message honestly says nothing was
 *   sent or changed, because demo accounts have no real password.
 * - Otherwise it fetches the real API with credentials included, exactly
 *   like lib/api.ts does. Server messages are surfaced as-is (the backend
 *   already returns enumeration-safe, friendly text); raw 5xx/network
 *   failures are mapped to a friendly message, never shown raw.
 */

import { API_BASE_URL, ApiError } from "./api";
import { isDemoActive } from "./demo";

export interface PasswordResetResult {
  success: boolean;
  message: string;
  /** True when answered locally by Demo Mode — nothing reached a server. */
  demo?: boolean;
}

const DEMO_FORGOT_MESSAGE =
  "Demo Mode: no email was sent. Demo accounts have no real password to reset — sign in with a Demo Mode workspace from the login page instead.";

const DEMO_RESET_MESSAGE =
  "Demo Mode: no password was changed. This reset link cannot be used for a demo account — sign in with a Demo Mode workspace from the login page instead.";

const DEMO_VERIFY_MESSAGE =
  "Demo Mode: nothing was verified. Demo accounts do not need email verification.";

const FRIENDLY_FAILURE_MESSAGE =
  "The server could not be reached just now. Please try again shortly, or contact your institution admin for help.";

async function postAuth(
  path: string,
  body: Record<string, string>
): Promise<PasswordResetResult> {
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(FRIENDLY_FAILURE_MESSAGE, 0);
  }

  const data = (await response.json().catch(() => null)) as {
    success?: boolean;
    message?: string;
  } | null;

  if (!response.ok) {
    const serverMessage =
      data && typeof data.message === "string" ? data.message : "";
    const isServerFailure =
      response.status >= 500 || /internal server error/i.test(serverMessage);
    throw new ApiError(
      isServerFailure
        ? FRIENDLY_FAILURE_MESSAGE
        : serverMessage || "Something went wrong. Please try again.",
      response.status
    );
  }

  return {
    success: data?.success ?? true,
    message: data?.message ?? "Done.",
  };
}

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Request a password-reset email. The backend always answers with the
 * same message whether or not the account exists (no enumeration), so
 * the UI can show the returned message verbatim.
 */
export async function requestPasswordReset(
  email: string
): Promise<PasswordResetResult> {
  if (isDemoActive()) {
    return { success: true, demo: true, message: DEMO_FORGOT_MESSAGE };
  }
  return postAuth("/auth/forgot-password", { email: normalizeEmail(email) });
}

/** Redeem a reset token from the emailed link with a new password. */
export async function resetPassword(
  token: string,
  password: string
): Promise<PasswordResetResult> {
  if (isDemoActive()) {
    return { success: true, demo: true, message: DEMO_RESET_MESSAGE };
  }
  return postAuth("/auth/reset-password", { token, password });
}

/** Redeem an email-verification token (scaffolding; login never blocks). */
export async function verifyEmail(
  token: string
): Promise<PasswordResetResult> {
  if (isDemoActive()) {
    return { success: true, demo: true, message: DEMO_VERIFY_MESSAGE };
  }
  return postAuth("/auth/verify-email", { token });
}

/** Ask for a fresh verification email (same generic response always). */
export async function resendVerificationEmail(
  email: string
): Promise<PasswordResetResult> {
  if (isDemoActive()) {
    return { success: true, demo: true, message: DEMO_VERIFY_MESSAGE };
  }
  return postAuth("/auth/resend-verification", {
    email: normalizeEmail(email),
  });
}
