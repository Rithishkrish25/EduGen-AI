/**
 * rateLimit.ts — dependency-free, in-memory rate limiting for auth routes.
 *
 * Design notes:
 * - Fixed-window counters in a Map. Pure limiter logic (createRateLimiter)
 *   is exported separately from the Express middleware so it can be unit
 *   tested with an injected clock — no timers, no I/O.
 * - Keys combine client IP + normalised email for credential endpoints, so
 *   one attacker cannot lock out / brute-force many accounts from one IP
 *   without also hitting the broader IP-only limiter stacked in the routes.
 * - In-memory means limits are per-process. That is the honest ₹0 tradeoff
 *   for a single-instance deployment; move to Redis/a shared store before
 *   running multiple backend replicas. A restart resets counters.
 * - Behind a proxy (Vercel/Render/etc.) `req.ip` is only the real client
 *   IP when Express `trust proxy` is configured — see the coordinator
 *   mount notes. Without it every user shares the proxy's bucket.
 */

import { NextFunction, Request, RequestHandler, Response } from "express";

/* ------------------------------------------------------------------ */
/* Pure limiter logic (testable)                                       */
/* ------------------------------------------------------------------ */

export interface RateLimiterOptions {
  /** Window length in milliseconds. */
  windowMs: number;
  /** Maximum allowed hits per key inside one window. */
  max: number;
  /** Safety cap on tracked keys (oldest evicted first). Default 10_000. */
  maxKeys?: number;
}

export interface RateLimitResult {
  allowed: boolean;
  /** Hits recorded for this key in the current window (incl. this one). */
  count: number;
  limit: number;
  remaining: number;
  /** Epoch ms when the current window resets. */
  resetAt: number;
  /** Milliseconds until the caller may retry (0 when allowed). */
  retryAfterMs: number;
}

interface WindowEntry {
  count: number;
  resetAt: number;
}

export interface RateLimiter {
  /** Record one hit for `key` at `now` and report whether it is allowed. */
  check(key: string, now?: number): RateLimitResult;
  /** Forget one key (e.g. after a successful login). */
  reset(key: string): void;
  /** Drop every expired window. Returns how many were removed. */
  prune(now?: number): number;
  /** Number of keys currently tracked. */
  size(): number;
  readonly windowMs: number;
  readonly max: number;
}

export function createRateLimiter(options: RateLimiterOptions): RateLimiter {
  const { windowMs, max } = options;
  const maxKeys = options.maxKeys ?? 10_000;
  if (!Number.isFinite(windowMs) || windowMs <= 0) {
    throw new Error("rateLimit windowMs must be a positive number");
  }
  if (!Number.isInteger(max) || max <= 0) {
    throw new Error("rateLimit max must be a positive integer");
  }

  const windows = new Map<string, WindowEntry>();

  function prune(now: number): number {
    let removed = 0;
    for (const [key, entry] of windows) {
      if (entry.resetAt <= now) {
        windows.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  return {
    windowMs,
    max,

    check(key: string, now: number = Date.now()): RateLimitResult {
      let entry = windows.get(key);

      if (!entry || entry.resetAt <= now) {
        // Opportunistic cleanup so the map cannot grow without bound.
        if (windows.size >= maxKeys) {
          prune(now);
          while (windows.size >= maxKeys) {
            const oldest = windows.keys().next().value;
            if (oldest === undefined) break;
            windows.delete(oldest);
          }
        }
        entry = { count: 0, resetAt: now + windowMs };
        windows.set(key, entry);
      }

      entry.count += 1;
      const allowed = entry.count <= max;

      return {
        allowed,
        count: entry.count,
        limit: max,
        remaining: Math.max(0, max - entry.count),
        resetAt: entry.resetAt,
        retryAfterMs: allowed ? 0 : Math.max(0, entry.resetAt - now),
      };
    },

    reset(key: string): void {
      windows.delete(key);
    },

    prune(now: number = Date.now()): number {
      return prune(now);
    },

    size(): number {
      return windows.size;
    },
  };
}

/**
 * Build a limiter key from an IP and (optionally) an email.
 * Email is trimmed + lowercased so casing tricks cannot dodge the limit.
 * Pure — exported for tests.
 */
export function rateLimitKey(ip: string, email?: unknown): string {
  const safeIp = typeof ip === "string" && ip.trim() ? ip.trim() : "unknown";
  if (typeof email === "string" && email.trim()) {
    return `${safeIp}|${email.trim().toLowerCase()}`;
  }
  return safeIp;
}

/* ------------------------------------------------------------------ */
/* Express middleware                                                  */
/* ------------------------------------------------------------------ */

export interface RateLimitMiddlewareOptions extends RateLimiterOptions {
  /**
   * "ip-email" (default): bucket per IP + body email — right for login,
   * register, forgot-password. "ip": bucket per IP only — stack this in
   * front of the ip-email limiter to cap total abuse from one address.
   */
  keyBy?: "ip" | "ip-email";
  /** Friendly 429 message. Never reveal which factor tripped the limit. */
  message?: string;
  /** Inject a limiter (tests / sharing one bucket across routes). */
  limiter?: RateLimiter;
}

function clientIp(req: Request): string {
  return req.ip || req.socket?.remoteAddress || "unknown";
}

export function rateLimit(
  options: RateLimitMiddlewareOptions
): RequestHandler {
  const limiter = options.limiter ?? createRateLimiter(options);
  const keyBy = options.keyBy ?? "ip-email";
  const message =
    options.message ??
    "Too many attempts. Please wait a few minutes and try again.";

  return (req: Request, res: Response, next: NextFunction) => {
    const email =
      keyBy === "ip-email"
        ? (req.body as { email?: unknown } | undefined)?.email
        : undefined;
    const result = limiter.check(rateLimitKey(clientIp(req), email));

    res.setHeader("RateLimit-Limit", String(result.limit));
    res.setHeader("RateLimit-Remaining", String(result.remaining));
    res.setHeader(
      "RateLimit-Reset",
      String(Math.max(0, Math.ceil((result.resetAt - Date.now()) / 1000)))
    );

    if (!result.allowed) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil(result.retryAfterMs / 1000)
      );
      res.setHeader("Retry-After", String(retryAfterSeconds));
      res.status(429).json({
        success: false,
        message,
        retryAfterSeconds,
      });
      return;
    }

    next();
  };
}

/* ------------------------------------------------------------------ */
/* Prebuilt limiters for the auth routes                               */
/* ------------------------------------------------------------------ */

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

/** Login: 10 tries / 15 min per IP+email, 50 / 15 min per IP overall. */
export const loginRateLimit = rateLimit({
  windowMs: 15 * MINUTE,
  max: 10,
  message: "Too many sign-in attempts. Please wait a few minutes and try again.",
});
export const loginIpRateLimit = rateLimit({
  windowMs: 15 * MINUTE,
  max: 50,
  keyBy: "ip",
  message: "Too many sign-in attempts. Please wait a few minutes and try again.",
});

/** Register: 5 / hour per IP+email, 20 / hour per IP overall. */
export const registerRateLimit = rateLimit({
  windowMs: HOUR,
  max: 5,
  message: "Too many registration attempts. Please wait and try again later.",
});
export const registerIpRateLimit = rateLimit({
  windowMs: HOUR,
  max: 20,
  keyBy: "ip",
  message: "Too many registration attempts. Please wait and try again later.",
});

/** Forgot password: 5 / hour per IP+email, 20 / hour per IP overall. */
export const forgotPasswordRateLimit = rateLimit({
  windowMs: HOUR,
  max: 5,
  message: "Too many password reset requests. Please wait and try again later.",
});
export const forgotPasswordIpRateLimit = rateLimit({
  windowMs: HOUR,
  max: 20,
  keyBy: "ip",
  message: "Too many password reset requests. Please wait and try again later.",
});

/** Reset / verify token submission: 10 / hour per IP (token is the secret). */
export const resetPasswordRateLimit = rateLimit({
  windowMs: HOUR,
  max: 10,
  keyBy: "ip",
  message: "Too many attempts. Please wait and try again later.",
});

/** Resend verification: same shape as forgot-password. */
export const verificationRateLimit = rateLimit({
  windowMs: HOUR,
  max: 5,
  message: "Too many verification requests. Please wait and try again later.",
});

/**
 * Optional generous global API limiter for the coordinator to mount in
 * app.ts. Deliberately high so normal dashboard/AI polling never trips it.
 */
export const globalApiRateLimit = rateLimit({
  windowMs: 15 * MINUTE,
  max: 600,
  keyBy: "ip",
  message: "Too many requests. Please slow down and try again shortly.",
});

/** First-admin setup: strict — 5/hour per IP+email, 10/hour per IP. */
export const setupAdminRateLimit = rateLimit({
  windowMs: HOUR,
  max: 5,
  message: "Too many setup attempts. Please wait and try again later.",
});
export const setupAdminIpRateLimit = rateLimit({
  windowMs: HOUR,
  max: 10,
  keyBy: "ip",
  message: "Too many setup attempts. Please wait and try again later.",
});
/** Setup-status probe (login page): 60 / 15 min per IP. */
export const setupStatusRateLimit = rateLimit({
  windowMs: 15 * MINUTE,
  max: 60,
  keyBy: "ip",
  message: "Too many requests. Please wait a few minutes and try again.",
});
