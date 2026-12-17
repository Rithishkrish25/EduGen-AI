import { NextFunction, Request, Response } from "express";
import { env } from "../config/env";
import { findUserById } from "../services/auth.service";
import { UserRole } from "../types";
import { verifyAuthToken } from "../utils/jwt";

/**
 * Authenticated request user, extended with the security flags from
 * migration 020/022. The base shape lives in types/index.ts (not owned
 * by this worker), so the extra fields are attached via this interface.
 * mustChangePassword is NOT enforced here — blocking every route would
 * also block /auth/change-password and /auth/me; the frontend redirects
 * to /change-password after login instead.
 */
export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  emailVerified: boolean;
  mustChangePassword: boolean;
}

const MAX_TOKEN_LENGTH = 4096;

export async function authenticate(
  req: Request,
  res: Response,
  next: NextFunction
) {
  try {
    const token: unknown = req.cookies?.[env.cookieName];

    if (
      typeof token !== "string" ||
      !token ||
      token.length > MAX_TOKEN_LENGTH
    ) {
      res.status(401).json({ success: false, message: "Authentication required" });
      return;
    }

    const payload = verifyAuthToken(token);
    if (!payload || typeof payload.sub !== "string" || !payload.sub) {
      res.status(401).json({ success: false, message: "Authentication required" });
      return;
    }

    const user = await findUserById(payload.sub);

    if (!user || !user.is_active) {
      res.status(401).json({ success: false, message: "Authentication required" });
      return;
    }

    const authenticatedUser: AuthenticatedUser = {
      id: user.id,
      role: user.role,
      emailVerified: user.email_verified,
      mustChangePassword: user.must_change_password,
    };
    req.user = authenticatedUser;
    next();
  } catch {
    res.status(401).json({ success: false, message: "Authentication required" });
  }
}

export function requireRole(...roles: UserRole[]) {
  return (req: Request, res: Response, next: NextFunction) => {
    if (!req.user) {
      res.status(401).json({ success: false, message: "Authentication required" });
      return;
    }

    if (!roles.includes(req.user.role)) {
      res.status(403).json({
        success: false,
        message: "You do not have access to this resource",
      });
      return;
    }

    next();
  };
}
