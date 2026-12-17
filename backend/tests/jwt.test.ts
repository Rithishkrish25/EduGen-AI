import { test, before } from "node:test";
import assert from "node:assert/strict";

// env.ts validates required vars at import time, so set dummy (non-secret)
// values BEFORE importing the jwt util. Dynamic import guarantees order.
process.env.FRONTEND_URL ??= "http://localhost:3000";
process.env.DATABASE_URL ??= "postgres://test:test@localhost:5432/test";
process.env.OLLAMA_BASE_URL ??= "http://localhost:11434";
process.env.OLLAMA_MODEL ??= "test-model";
process.env.OLLAMA_EMBED_MODEL ??= "test-embed";
process.env.JWT_SECRET = "test-only-secret-not-a-real-credential";
process.env.JWT_EXPIRES_IN = "1h";

type JwtUtil = typeof import("../src/utils/jwt");
let jwtUtil: JwtUtil;
let jsonwebtoken: typeof import("jsonwebtoken");

before(async () => {
  jwtUtil = await import("../src/utils/jwt");
  jsonwebtoken = (await import("jsonwebtoken")).default as never;
});

test("signAuthToken + verifyAuthToken round-trips the user id as sub", () => {
  const token = jwtUtil.signAuthToken("user-123");
  const payload = jwtUtil.verifyAuthToken(token);
  assert.equal(payload.sub, "user-123");
});

test("signed token carries an expiry about 1h ahead", () => {
  const token = jwtUtil.signAuthToken("user-123");
  const payload = jwtUtil.verifyAuthToken(token) as { iat: number; exp: number };
  assert.ok(payload.exp > payload.iat);
  assert.ok(Math.abs(payload.exp - payload.iat - 3600) <= 2);
});

test("verifyAuthToken rejects an expired token", () => {
  const expired = jsonwebtoken.sign(
    { sub: "user-123", exp: Math.floor(Date.now() / 1000) - 60 },
    process.env.JWT_SECRET as string
  );
  assert.throws(
    () => jwtUtil.verifyAuthToken(expired),
    (err: Error) => err.name === "TokenExpiredError"
  );
});

test("verifyAuthToken rejects a token signed with another secret", () => {
  const foreign = jsonwebtoken.sign({ sub: "user-123" }, "some-other-secret");
  assert.throws(() => jwtUtil.verifyAuthToken(foreign));
});

test("verifyAuthToken rejects a tampered / malformed token", () => {
  const token = jwtUtil.signAuthToken("user-123");
  const [head, , sig] = token.split(".");
  const forgedBody = Buffer.from(JSON.stringify({ sub: "admin" })).toString("base64url");
  assert.throws(() => jwtUtil.verifyAuthToken(`${head}.${forgedBody}.${sig}`));
  assert.throws(() => jwtUtil.verifyAuthToken("not-a-token"));
  assert.throws(() => jwtUtil.verifyAuthToken(""));
});
