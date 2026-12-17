/**
 * resetToken.ts — pure helpers for single-use, expiring account tokens
 * (password reset + email verification).
 *
 * Security model:
 * - The raw token is a high-entropy random value that only ever travels in
 *   the email link. It is NEVER stored in the database and NEVER returned
 *   in an API response.
 * - Only the SHA-256 hash of the token is stored, so a database leak does
 *   not hand out usable reset links. (SHA-256 is appropriate here — unlike
 *   passwords, these tokens are already 256-bit random values, so a slow
 *   KDF such as bcrypt adds nothing.)
 * - Comparisons use crypto.timingSafeEqual.
 *
 * Every function except generateResetToken's default randomness is pure and
 * deterministic, so worker F can unit-test them without a database.
 */

import { createHash, randomBytes, timingSafeEqual } from "crypto";

/** Default password-reset link lifetime: 60 minutes. */
export const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000;

/** Default email-verification link lifetime: 24 hours. */
export const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;

/** 32 random bytes = 256 bits of entropy, encoded as 43 base64url chars. */
export const RESET_TOKEN_BYTES = 32;

const BASE64URL_REGEX = /^[A-Za-z0-9_-]+$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;

/**
 * Generate a fresh raw token (base64url, URL-safe, no padding).
 * `random` is injectable for deterministic tests.
 */
export function generateResetToken(
  byteLength: number = RESET_TOKEN_BYTES,
  random: (size: number) => Buffer = randomBytes
): string {
  if (!Number.isInteger(byteLength) || byteLength < 16) {
    throw new Error("Token byte length must be an integer of at least 16");
  }
  return random(byteLength).toString("base64url");
}

/** Hash a raw token for storage. Returns lowercase hex SHA-256. */
export function hashResetToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** True when the value looks like a token we could have issued. */
export function isValidResetTokenFormat(token: unknown): token is string {
  return (
    typeof token === "string" &&
    token.length >= 32 &&
    token.length <= 128 &&
    BASE64URL_REGEX.test(token)
  );
}

/**
 * Constant-time check of a presented raw token against its stored hash.
 * Returns false (never throws) for malformed input.
 */
export function verifyResetToken(
  token: unknown,
  storedHash: unknown
): boolean {
  if (!isValidResetTokenFormat(token)) {
    return false;
  }
  if (typeof storedHash !== "string" || !SHA256_HEX_REGEX.test(storedHash)) {
    return false;
  }
  const presented = Buffer.from(hashResetToken(token), "hex");
  const stored = Buffer.from(storedHash, "hex");
  if (presented.length !== stored.length) {
    return false;
  }
  return timingSafeEqual(presented, stored);
}

/** Expiry instant for a token issued at `now` with the given TTL. */
export function getResetTokenExpiry(
  now: Date = new Date(),
  ttlMs: number = PASSWORD_RESET_TTL_MS
): Date {
  return new Date(now.getTime() + ttlMs);
}

/**
 * True when `expiresAt` is at or before `now` (or unparseable — a token
 * with a broken expiry must fail closed).
 */
export function isResetTokenExpired(
  expiresAt: Date | string | number,
  now: Date = new Date()
): boolean {
  const expiryMs =
    expiresAt instanceof Date
      ? expiresAt.getTime()
      : new Date(expiresAt).getTime();
  if (Number.isNaN(expiryMs)) {
    return true;
  }
  return expiryMs <= now.getTime();
}

export interface TokenPair {
  /** Raw token — email it, never store it, never return it via the API. */
  token: string;
  /** SHA-256 hash — this is what goes in the database. */
  tokenHash: string;
  expiresAt: Date;
}

/** Create a raw token + its storage hash + expiry in one step. */
export function createTokenPair(
  now: Date = new Date(),
  ttlMs: number = PASSWORD_RESET_TTL_MS,
  random: (size: number) => Buffer = randomBytes
): TokenPair {
  const token = generateResetToken(RESET_TOKEN_BYTES, random);
  return {
    token,
    tokenHash: hashResetToken(token),
    expiresAt: getResetTokenExpiry(now, ttlMs),
  };
}

/* Generic aliases — the same primitives back email-verification tokens. */
export const generateToken = generateResetToken;
export const hashToken = hashResetToken;
export const verifyToken = verifyResetToken;
export const isTokenExpired = isResetTokenExpired;
