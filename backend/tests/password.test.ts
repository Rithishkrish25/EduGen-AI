import { test } from "node:test";
import assert from "node:assert/strict";
import { hashPassword, verifyPassword } from "../src/utils/password";

test("hashPassword produces a bcrypt hash, never the plain password", async () => {
  const hash = await hashPassword("CorrectHorse1!");
  assert.notEqual(hash, "CorrectHorse1!");
  assert.match(hash, /^\$2[aby]\$10\$/);
});

test("verifyPassword accepts the correct password", async () => {
  const hash = await hashPassword("CorrectHorse1!");
  assert.equal(await verifyPassword("CorrectHorse1!", hash), true);
});

test("verifyPassword rejects a wrong password", async () => {
  const hash = await hashPassword("CorrectHorse1!");
  assert.equal(await verifyPassword("WrongHorse1!", hash), false);
  assert.equal(await verifyPassword("", hash), false);
});

test("hashing the same password twice gives different salts/hashes", async () => {
  const [a, b] = await Promise.all([
    hashPassword("same-password"),
    hashPassword("same-password"),
  ]);
  assert.notEqual(a, b);
  assert.equal(await verifyPassword("same-password", a), true);
  assert.equal(await verifyPassword("same-password", b), true);
});
