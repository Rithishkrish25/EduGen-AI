import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_MODE_ENABLED, SERVER_WAKING_MESSAGE, isDemoModeValue, isPendingApprovalMessage, parseAdminSetupStatus } from "../lib/mode.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { FRIENDLY_SERVER_MESSAGE, getDemoUser, isDemoActive } from "../lib/demo.ts";

test("real mode is the default: only explicit 'true' enables demo", () => {
  assert.equal(isDemoModeValue(undefined), false);
  assert.equal(isDemoModeValue(null), false);
  assert.equal(isDemoModeValue(""), false);
  assert.equal(isDemoModeValue("false"), false);
  assert.equal(isDemoModeValue("1"), false);
  assert.equal(isDemoModeValue("TRUE"), false);
  assert.equal(isDemoModeValue("true"), true);
  // Test env does not set NEXT_PUBLIC_DEMO_MODE.
  assert.equal(DEMO_MODE_ENABLED, false);
});

test("real mode: no demo session is active, so no mock interception", () => {
  assert.equal(getDemoUser(), null);
  assert.equal(isDemoActive(), false);
});

test("real mode friendly error: server waking up, no demo fallback", () => {
  assert.equal(FRIENDLY_SERVER_MESSAGE, SERVER_WAKING_MESSAGE);
  assert.match(FRIENDLY_SERVER_MESSAGE, /waking up/i);
  assert.match(FRIENDLY_SERVER_MESSAGE, /try again/i);
  assert.doesNotMatch(FRIENDLY_SERVER_MESSAGE, /demo/i);
  assert.doesNotMatch(FRIENDLY_SERVER_MESSAGE, /internal server error/i);
});

test("pending-approval sign-in errors are recognised", () => {
  assert.equal(
    isPendingApprovalMessage("Your Staff account is awaiting Admin approval."),
    true
  );
  assert.equal(
    isPendingApprovalMessage(
      "Registration submitted. Your account requires Admin approval before you can sign in."
    ),
    true
  );
  assert.equal(isPendingApprovalMessage("Invalid email or password"), false);
});

test("admin setup-status parsing is defensive", () => {
  assert.deepEqual(parseAdminSetupStatus({ adminExists: true }), {
    adminExists: true,
  });
  assert.deepEqual(parseAdminSetupStatus({ adminExists: false }), {
    adminExists: false,
  });
  assert.deepEqual(parseAdminSetupStatus({ setupRequired: true }), {
    adminExists: false,
  });
  assert.deepEqual(parseAdminSetupStatus({ needsSetup: false }), {
    adminExists: true,
  });
  assert.deepEqual(parseAdminSetupStatus({ adminCount: 1 }), {
    adminExists: true,
  });
  assert.equal(parseAdminSetupStatus(null), null);
  assert.equal(parseAdminSetupStatus({ success: true }), null);
  assert.equal(parseAdminSetupStatus("nope"), null);
});
