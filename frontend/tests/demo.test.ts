import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_USERS, getDemoUser, isDemoActive, demoResponse, FRIENDLY_SERVER_MESSAGE } from "../lib/demo.ts";

test("DEMO_USERS has exactly the three roles, clearly labelled demo", () => {
  assert.deepEqual(Object.keys(DEMO_USERS).sort(), ["admin", "staff", "student"]);
  for (const [role, user] of Object.entries(DEMO_USERS)) {
    assert.equal(user.role, role);
    assert.match(user.email, /@demo\.edugen\.ai$/);
    assert.match(user.fullName, /\(Demo\)/);
    assert.equal(user.isActive, true);
  }
  assert.equal(DEMO_USERS.student.year, 3);
  assert.equal(DEMO_USERS.staff.year, null);
});

test("demo session helpers are safe with no window (SSR / node)", () => {
  assert.equal(typeof window, "undefined");
  assert.equal(getDemoUser(), null);
  assert.equal(isDemoActive(), false);
});

test("demoResponse: health + auth/me shapes", () => {
  const health = demoResponse("/health") as { success: boolean };
  assert.equal(health.success, true);
  const me = demoResponse("/auth/me") as { success: boolean; user: { role: string } };
  assert.equal(me.success, true);
  assert.equal(me.user.role, "student"); // falls back to demo student in node
});

test("demoResponse: collections return paginated sample data", () => {
  const depts = demoResponse("/admin/departments") as {
    success: boolean;
    items?: unknown[];
    departments?: unknown[];
  };
  assert.equal(depts.success, true);
  const rows = depts.items ?? depts.departments ?? [];
  assert.ok(Array.isArray(rows) && rows.length > 0);
});

test("demoResponse: unknown path still returns a success envelope, never throws", () => {
  const out = demoResponse("/some/unknown/path?x=1") as { success: boolean };
  assert.equal(typeof out, "object");
  assert.equal(typeof out.success, "boolean");
});

test("demo class-assignment seed submissions are never future-dated", () => {
  const now = Date.now();
  const list = demoResponse("/staff/class-assignments") as {
    assignments: { id: string; mySubmission: { submittedAt: string } | null }[];
  };
  assert.ok(list.assignments.length > 0);
  for (const assignment of list.assignments) {
    if (assignment.mySubmission) {
      assert.ok(
        Date.parse(assignment.mySubmission.submittedAt) <= now,
        `${assignment.id} demo-student submission is in the future`
      );
    }
    const detail = demoResponse(`/staff/class-assignments/${assignment.id}`) as {
      roster: {
        submittedAt: string | null;
        submission: { gradedAt: string | null } | null;
      }[];
    };
    for (const row of detail.roster) {
      if (row.submittedAt) assert.ok(Date.parse(row.submittedAt) <= now);
      if (row.submission?.gradedAt)
        assert.ok(Date.parse(row.submission.gradedAt) <= now);
    }
  }
});

test("friendly server message is honest, no raw internal error", () => {
  assert.doesNotMatch(FRIENDLY_SERVER_MESSAGE, /internal server error/i);
  // Real mode is the default (NEXT_PUBLIC_DEMO_MODE unset in tests):
  // waking-up message with a retry, never a demo fallback.
  assert.match(FRIENDLY_SERVER_MESSAGE, /waking up/i);
  assert.doesNotMatch(FRIENDLY_SERVER_MESSAGE, /Demo Mode/);
});
