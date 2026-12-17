/**
 * Real mode is the default. Demo Mode (sample data, browser-local
 * accounts, mock API interception) is available ONLY when
 * NEXT_PUBLIC_DEMO_MODE is explicitly set to "true" at build time.
 * Unset, "false", or any other value means every account and every
 * API call goes to the real backend at NEXT_PUBLIC_API_BASE_URL.
 */
export function isDemoModeValue(value: string | undefined | null): boolean {
  return value === "true";
}

// Direct comparison (not via isDemoModeValue) so Next.js inlines the
// env value at build time and dead-code-eliminates demo UI/logic
// from real-mode bundles.
export const DEMO_MODE_ENABLED: boolean =
  process.env.NEXT_PUBLIC_DEMO_MODE === "true";

/**
 * Friendly message when the real backend cannot be reached. The API
 * runs on free hosting (Render), so the first request after idle can
 * take up to a minute while the server wakes up — say that plainly
 * instead of falling back to demo data.
 */
export const SERVER_WAKING_MESSAGE =
  "The server is waking up — free hosting can take up to a minute on the first request. Please wait a few seconds and try again.";

/** True when a sign-in error means "staff account awaiting approval". */
export function isPendingApprovalMessage(message: string): boolean {
  return /awaiting admin approval|pending.*approval|waiting for admin approval|requires admin approval/i.test(
    message
  );
}

export interface AdminSetupStatus {
  adminExists: boolean;
}

/**
 * Parses GET /auth/setup-status responses defensively (the endpoint
 * is new). Returns null when the shape is unrecognised so callers can
 * gracefully fall back to showing the setup form / sign-in hint.
 */
export function parseAdminSetupStatus(data: unknown): AdminSetupStatus | null {
  if (!data || typeof data !== "object") return null;
  const record = data as Record<string, unknown>;
  if (typeof record.adminExists === "boolean") {
    return { adminExists: record.adminExists };
  }
  if (typeof record.hasAdmin === "boolean") {
    return { adminExists: record.hasAdmin };
  }
  if (typeof record.setupRequired === "boolean") {
    return { adminExists: !record.setupRequired };
  }
  if (typeof record.needsSetup === "boolean") {
    return { adminExists: !record.needsSetup };
  }
  if (typeof record.adminCount === "number") {
    return { adminExists: record.adminCount > 0 };
  }
  return null;
}
