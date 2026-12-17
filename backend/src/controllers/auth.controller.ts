import { randomUUID } from "crypto";
import { CookieOptions, NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import {
  ConflictError,
  adminExists,
  createEmailVerificationToken,
  createFirstAdmin,
  createPasswordResetToken,
  consumePasswordResetToken,
  findUserByEmail,
  findUserById,
  normalizeEmail,
  registerStaff,
  registerStudent,
  toSafeProfile,
  verifyEmailToken,
} from "../services/auth.service";
import {
  getDepartmentById,
  listDepartments,
} from "../services/department.service";
import {
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "../services/mail.service";
import { listActiveSemestersForCurrentYear } from "../services/semester.service";
import { signAuthToken } from "../utils/jwt";
import { hashPassword, verifyPassword } from "../utils/password";
import { PASSWORD_RESET_TTL_MS } from "../utils/resetToken";
import { validateSetupAdminInput } from "../utils/setupAdminValidation";
import {
  isNonEmptyString,
  isPositiveInteger,
  isUuid,
  isValidEmail,
} from "../utils/validation";

const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;
const MAX_EMAIL_LENGTH = 254;
const MAX_NAME_LENGTH = 150;
const MAX_ID_LENGTH = 50;
const COOKIE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/**
 * Identical response whether or not the email belongs to an account —
 * forgot-password / resend-verification must never enumerate users.
 */
const FORGOT_PASSWORD_MESSAGE =
  "If an account exists for that email, a password reset link has been sent. Please check your inbox.";
const RESEND_VERIFICATION_MESSAGE =
  "If an account exists for that email and still needs verification, a verification link has been sent.";

function baseCookieOptions(): CookieOptions {
  return {
    httpOnly: true,
    secure: true,
    sameSite: "none",
    path: "/",
  };
}

/** Request body as a plain object; anything else (array/string/null) → {}. */
function bodyRecord(req: Request): Record<string, unknown> {
  const body: unknown = req.body;
  if (body !== null && typeof body === "object" && !Array.isArray(body)) {
    return body as Record<string, unknown>;
  }
  return {};
}

function isAcceptableEmail(value: unknown): value is string {
  return (
    isValidEmail(value) && value.trim().length <= MAX_EMAIL_LENGTH
  );
}

function passwordProblem(password: unknown): string | null {
  if (typeof password !== "string" || password.length < MIN_PASSWORD_LENGTH) {
    return `Password must be at least ${MIN_PASSWORD_LENGTH} characters`;
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    return `Password must be at most ${MAX_PASSWORD_LENGTH} characters`;
  }
  return null;
}

function frontendUrl(path: string): string {
  return `${env.frontendUrl.replace(/\/+$/, "")}${path}`;
}

/**
 * Best-effort verification email. Fire-and-forget with every failure
 * swallowed: registration/resend must succeed (and respond identically)
 * whether or not SMTP is configured or migration 020 is applied yet.
 * The raw token only ever goes into the emailed link.
 */
function queueVerificationEmail(user: {
  id: string;
  email: string;
  fullName: string;
}): void {
  void (async () => {
    try {
      const { token } = await createEmailVerificationToken(user.id);
      await sendVerificationEmail({
        to: user.email,
        fullName: user.fullName,
        verifyUrl: frontendUrl(
          `/verify-email?token=${encodeURIComponent(token)}`
        ),
        expiresInHours: 24,
      });
    } catch {
      /* scaffolding only — never fail or delay the request */
    }
  })();
}

/**
 * GET /api/auth/setup-status — does an admin exist yet? The login /
 * setup page uses this to decide whether to show first-admin setup.
 * Reveals only that boolean, nothing about the account.
 */
export async function getSetupStatus(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const exists = await adminExists();
    res.json({
      success: true,
      adminExists: exists,
      setupRequired: !exists,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /api/auth/setup-admin — create the FIRST admin on a fresh
 * deployment. 409 once any admin exists (the service check is
 * race-safe). On success the admin is signed in immediately (same
 * cookie as login) so setup flows straight into the dashboard.
 */
export async function postSetupAdmin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const validation = validateSetupAdminInput(bodyRecord(req));
    if (!validation.ok) {
      res.status(400).json({ success: false, message: validation.message });
      return;
    }
    const user = await createFirstAdmin(validation.input);
    const token = signAuthToken(user.id);
    res.cookie(env.cookieName, token, {
      ...baseCookieOptions(),
      maxAge: COOKIE_MAX_AGE_MS,
    });
    res.status(201).json({
      success: true,
      user,
      mustChangePassword: user.mustChangePassword,
      emailVerified: user.emailVerified,
      message: "Admin account created. You are signed in.",
    });
  } catch (error) {
    if (error instanceof ConflictError) {
      res.status(409).json({ success: false, message: error.message });
      return;
    }
    next(error);
  }
}

export async function postRegisterStudent(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const {
      fullName,
      email,
      password,
      departmentId,
      year,
      semester,
      registerNumber,
    } = bodyRecord(req);

    if (!isNonEmptyString(fullName) || fullName.trim().length > MAX_NAME_LENGTH) {
      res
        .status(400)
        .json({ success: false, message: "Full name is required" });
      return;
    }

    if (!isAcceptableEmail(email)) {
      res
        .status(400)
        .json({ success: false, message: "A valid email is required" });
      return;
    }

    const problem = passwordProblem(password);
    if (problem) {
      res.status(400).json({ success: false, message: problem });
      return;
    }

    if (!isUuid(departmentId)) {
      res.status(400).json({
        success: false,
        message: "A valid department is required",
      });
      return;
    }

    if (!isPositiveInteger(year) || year > 10) {
      res.status(400).json({
        success: false,
        message: "A valid year is required",
      });
      return;
    }

    if (!isPositiveInteger(semester) || semester > 20) {
      res.status(400).json({
        success: false,
        message: "A valid semester is required",
      });
      return;
    }

    if (
      !isNonEmptyString(registerNumber) ||
      registerNumber.trim().length > MAX_ID_LENGTH
    ) {
      res.status(400).json({
        success: false,
        message: "Register number is required",
      });
      return;
    }

    const department = await getDepartmentById(departmentId);

    if (!department) {
      res.status(400).json({
        success: false,
        message: "Selected department was not found",
      });
      return;
    }

    const validSemesters = await listActiveSemestersForCurrentYear();

    if (!validSemesters.some((s) => s.semester_number === semester)) {
      res.status(400).json({
        success: false,
        message: "Selected semester is not currently valid",
      });
      return;
    }

    const user = await registerStudent({
      fullName: fullName.trim(),
      email: normalizeEmail(email),
      password: password as string,
      departmentId: department.id,
      departmentName: department.name,
      year,
      semester,
      registerNumber: registerNumber.trim(),
    });

    queueVerificationEmail(user);

    res.status(201).json({
      success: true,
      user,
    });
  } catch (error) {
    if (error instanceof ConflictError) {
      res.status(409).json({
        success: false,
        message: error.message,
      });
      return;
    }

    next(error);
  }
}

export async function postRegisterStaff(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { fullName, email, password, departmentId, employeeId } =
      bodyRecord(req);

    if (!isNonEmptyString(fullName) || fullName.trim().length > MAX_NAME_LENGTH) {
      res
        .status(400)
        .json({ success: false, message: "Full name is required" });
      return;
    }

    if (!isAcceptableEmail(email)) {
      res
        .status(400)
        .json({ success: false, message: "A valid email is required" });
      return;
    }

    const problem = passwordProblem(password);
    if (problem) {
      res.status(400).json({ success: false, message: problem });
      return;
    }

    if (!isUuid(departmentId)) {
      res.status(400).json({
        success: false,
        message: "A valid department is required",
      });
      return;
    }

    if (
      !isNonEmptyString(employeeId) ||
      employeeId.trim().length > MAX_ID_LENGTH
    ) {
      res.status(400).json({
        success: false,
        message: "Employee ID is required",
      });
      return;
    }

    const department = await getDepartmentById(departmentId);

    if (!department) {
      res.status(400).json({
        success: false,
        message: "Selected department was not found",
      });
      return;
    }

    const user = await registerStaff({
      fullName: fullName.trim(),
      email: normalizeEmail(email),
      password: password as string,
      departmentId: department.id,
      departmentName: department.name,
      employeeId: employeeId.trim(),
    });

    queueVerificationEmail(user);

    res.status(201).json({
      success: true,
      user,
      message:
        "Registration submitted. Your account requires Admin approval before you can sign in.",
    });
  } catch (error) {
    if (error instanceof ConflictError) {
      res.status(409).json({
        success: false,
        message: error.message,
      });
      return;
    }

    next(error);
  }
}

/**
 * Lazily-built dummy bcrypt hash. Comparing against it when the email is
 * unknown keeps login timing similar for existing vs non-existing
 * accounts (blunts timing-based user enumeration).
 */
let dummyHashPromise: Promise<string> | null = null;
function dummyPasswordHash(): Promise<string> {
  if (!dummyHashPromise) {
    dummyHashPromise = hashPassword(randomUUID());
  }
  return dummyHashPromise;
}

export async function postLogin(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { email, password } = bodyRecord(req);

    if (
      !isAcceptableEmail(email) ||
      typeof password !== "string" ||
      !password ||
      password.length > MAX_PASSWORD_LENGTH
    ) {
      res.status(400).json({
        success: false,
        message: "Email and password are required",
      });
      return;
    }

    const user = await findUserByEmail(normalizeEmail(email));

    if (!user) {
      await verifyPassword(password, await dummyPasswordHash()).catch(
        () => false
      );
      res.status(401).json({
        success: false,
        message: "Invalid email or password",
      });
      return;
    }

    const passwordMatches = await verifyPassword(
      password,
      user.password_hash
    );

    if (!passwordMatches) {
      res.status(401).json({
        success: false,
        message: "Invalid email or password",
      });
      return;
    }

    if (!user.is_active) {
      res.status(401).json({
        success: false,
        message:
          user.role === "staff"
            ? "Your Staff account is awaiting Admin approval."
            : "This account has been deactivated",
      });
      return;
    }

    const token = signAuthToken(user.id);

    res.cookie(env.cookieName, token, {
      ...baseCookieOptions(),
      maxAge: COOKIE_MAX_AGE_MS,
    });

    const profile = toSafeProfile(user);
    res.json({
      success: true,
      user: profile,
      // Top-level mirrors so the login page can redirect to
      // /change-password without digging into the profile. Email
      // verification is scaffolding only and never blocks sign-in.
      mustChangePassword: profile.mustChangePassword,
      emailVerified: profile.emailVerified,
    });
  } catch (error) {
    next(error);
  }
}

export function postLogout(_req: Request, res: Response) {
  res.clearCookie(env.cookieName, baseCookieOptions());

  res.json({
    success: true,
    message: "Logged out successfully",
  });
}

export async function getMe(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    if (!req.user) {
      res.status(401).json({
        success: false,
        message: "Not authenticated",
      });
      return;
    }

    const user = await findUserById(req.user.id);

    if (!user || !user.is_active) {
      res.status(401).json({
        success: false,
        message: "Not authenticated",
      });
      return;
    }

    const profile = toSafeProfile(user);
    res.json({
      success: true,
      user: profile,
      mustChangePassword: profile.mustChangePassword,
      emailVerified: profile.emailVerified,
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /auth/forgot-password { email }
 * Always the same 200 response — unknown email, malformed body, missing
 * SMTP and even a missing migration all look identical to the caller.
 * The raw token is only ever sent by email, never returned here.
 */
export async function postForgotPassword(
  req: Request,
  res: Response
) {
  const { email } = bodyRecord(req);

  if (isAcceptableEmail(email)) {
    try {
      const user = await findUserByEmail(normalizeEmail(email));
      if (user) {
        const { token } = await createPasswordResetToken(user.id);
        // Fire-and-forget so mail latency cannot leak account existence.
        void sendPasswordResetEmail({
          to: user.email,
          fullName: user.full_name,
          resetUrl: frontendUrl(
            `/reset-password?token=${encodeURIComponent(token)}`
          ),
          expiresInMinutes: Math.round(PASSWORD_RESET_TTL_MS / 60000),
        }).catch(() => undefined);
      }
    } catch {
      /* identical generic response regardless of internal failure */
    }
  }

  res.json({ success: true, message: FORGOT_PASSWORD_MESSAGE });
}

/**
 * POST /auth/reset-password { token, password }
 * Single-use: redeeming invalidates this and every other outstanding
 * reset link for the account. Existing JWT sessions are stateless and
 * remain valid until they expire (24h cookie) — see coordinator notes.
 */
export async function postResetPassword(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { token, password } = bodyRecord(req);

    const problem = passwordProblem(password);
    if (problem) {
      res.status(400).json({ success: false, message: problem });
      return;
    }

    if (typeof token !== "string" || !token) {
      res.status(400).json({
        success: false,
        message:
          "This reset link is invalid or has expired. Please request a new one.",
      });
      return;
    }

    let userId: string | null = null;
    try {
      userId = await consumePasswordResetToken(token, password as string);
    } catch {
      // e.g. migration 020 not applied yet — same client-facing answer
      // as an invalid token, no internal detail leaked.
      userId = null;
    }

    if (!userId) {
      res.status(400).json({
        success: false,
        message:
          "This reset link is invalid or has expired. Please request a new one.",
      });
      return;
    }

    // Sign this browser out; the user signs in with the new password.
    res.clearCookie(env.cookieName, baseCookieOptions());
    res.json({
      success: true,
      message:
        "Your password has been reset. Please sign in with your new password.",
    });
  } catch (error) {
    next(error);
  }
}

/** POST /auth/verify-email { token } — scaffolding, never blocks login. */
export async function postVerifyEmail(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const { token } = bodyRecord(req);

    let userId: string | null = null;
    if (typeof token === "string" && token) {
      try {
        userId = await verifyEmailToken(token);
      } catch {
        userId = null;
      }
    }

    if (!userId) {
      res.status(400).json({
        success: false,
        message:
          "This verification link is invalid or has expired. Please request a new one.",
      });
      return;
    }

    res.json({
      success: true,
      message: "Your email has been verified. Thank you!",
    });
  } catch (error) {
    next(error);
  }
}

/**
 * POST /auth/resend-verification { email }
 * Same no-enumeration contract as forgot-password.
 */
export async function postResendVerification(
  req: Request,
  res: Response
) {
  const { email } = bodyRecord(req);

  if (isAcceptableEmail(email)) {
    try {
      const user = await findUserByEmail(normalizeEmail(email));
      if (user && !user.email_verified) {
        queueVerificationEmail({
          id: user.id,
          email: user.email,
          fullName: user.full_name,
        });
      }
    } catch {
      /* identical generic response regardless of internal failure */
    }
  }

  res.json({ success: true, message: RESEND_VERIFICATION_MESSAGE });
}

export async function getRegistrationOptions(
  _req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const [departmentsResult, semesters] = await Promise.all([
      listDepartments({
        isActive: true,
        page: 1,
        limit: 200,
        offset: 0,
      }),
      listActiveSemestersForCurrentYear(),
    ]);

    res.json({
      success: true,
      departments: departmentsResult.items.map((department) => ({
        id: department.id,
        name: department.name,
        code: department.code,
      })),
      semesters: semesters.map((semester) => ({
        id: semester.id,
        semesterNumber: semester.semester_number,
        name: semester.name,
      })),
    });
  } catch (error) {
    next(error);
  }
}
