/* eslint-disable @typescript-eslint/no-explicit-any -- demo payloads are untyped JSON envelopes */
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoResponse } from "../lib/demo.ts";

/**
 * Peer review + group assignments demo-mode contract tests, served by
 * demoResponse() via lib/demoPeerGroup.ts. Tests share the module-level
 * demo stores and run in order: seed assertions first, then mutations.
 * The ML report assignment is seeded with peer review ON + self
 * sign-up groups; the DV assignment starts with both features off.
 */

const ML = "demo-ca-ml-report";
const DV = "demo-ca-dv-dashboard";

function call(path: string, method = "GET", body?: Record<string, unknown>) {
  return demoResponse(path, {
    method,
    body: body ? JSON.stringify(body) : undefined,
  }) as Record<string, any>;
}

test("seed: staff overview shows peer review on, groups and ungrouped", () => {
  const overview = call(`/staff/class-assignments/${ML}/peer-group`);
  assert.equal(overview.success, true);
  assert.equal(overview.available, true);
  assert.equal(overview.settings.peerReviewEnabled, true);
  assert.equal(overview.settings.reviewsPerSubmission, 2);
  assert.equal(overview.settings.groupMode, "self_signup");
  assert.equal(overview.groups.length, 3);
  const alpha = overview.groups.find((g: any) => g.name === "Team Alpha");
  assert.equal(alpha.memberCount, 3);
  assert.ok(alpha.submission, "Team Alpha has a group submission");
  assert.equal(alpha.submission.submittedByName, "Aarav Sharma");
  const gamma = overview.groups.find((g: any) => g.name === "Team Gamma");
  assert.equal(gamma.submission, null);
  assert.equal(gamma.isFull, false);
  // 10 roster students, 8 grouped.
  assert.equal(overview.ungroupedStudents.length, 2);
  assert.ok(overview.peer.allocatedCount > 0);
  assert.ok(overview.peer.completedCount > 0);
});

test("seed: student overview hides classmates' register numbers and marks", () => {
  const overview = call(`/student/class-assignments/${ML}/peer-group`);
  assert.equal(overview.myGroupId, "demo-group-alpha");
  for (const group of overview.groups) {
    for (const member of group.members) {
      assert.equal(member.registerNumber, null);
    }
  }
  const beta = overview.groups.find((g: any) => g.name === "Team Beta");
  assert.equal(beta.submission.fileName, "Group submission");
  assert.equal(beta.submission.marks, null);
  assert.equal(beta.submission.submittedByName, null);
  assert.ok(overview.peer.assignedToMe >= 1);
  assert.ok(overview.peer.receivedCount >= 1);
  assert.ok(overview.peer.receivedAverageScore > 0);
});

test("seed: student peer reviews are anonymous (no reviewee identity)", () => {
  const result = call(`/student/class-assignments/${ML}/peer-reviews`);
  assert.equal(result.settings.peerReviewEnabled, true);
  assert.equal(result.rubric.length, 4);
  assert.ok(result.reviews.length >= 1);
  const serialized = JSON.stringify(result.reviews);
  for (const name of ["Priya", "Karthik", "Sneha", "Vikram", "Ananya", "Divya"]) {
    assert.ok(!serialized.includes(name), `leaked ${name}`);
  }
  for (const review of result.reviews) {
    assert.match(review.label, /^Anonymous submission /);
    assert.match(review.anonymousFileName, /^anonymous-submission\./);
    assert.equal(review.status, "assigned");
  }
  assert.ok(result.received.length >= 1);
  assert.ok(!JSON.stringify(result.received).includes("reviewer"));
});

test("seed: staff peer reviews show reviewer, reviewee and scores", () => {
  const result = call(`/staff/class-assignments/${ML}/peer-reviews`);
  assert.ok(result.reviews.length > 0);
  for (const review of result.reviews) {
    assert.ok(review.reviewerName);
    assert.ok(review.revieweeName);
    assert.notEqual(review.reviewerId, review.revieweeId);
  }
  const completed = result.reviews.filter(
    (r: any) => r.status === "completed"
  );
  assert.ok(completed.length > 0);
  assert.ok(completed.every((r: any) => r.totalScore > 0));
  assert.ok(result.perSubmission.length > 0);
  assert.ok(
    result.perSubmission.some((row: any) => row.averageScore !== null)
  );
});

test("student submits a peer review with rubric scores", () => {
  const before = call(`/student/class-assignments/${ML}/peer-reviews`);
  const task = before.reviews[0];
  const rubricScores = before.rubric.map((criterion: any) => ({
    criterion: criterion.criterion,
    score: criterion.points - 1,
    points: criterion.points,
  }));
  const result = call(
    `/student/class-assignments/${ML}/peer-reviews/${task.id}`,
    "POST",
    { rubricScores, comment: "Solid work overall." }
  );
  assert.equal(result.success, true);
  assert.equal(result.review.status, "completed");
  assert.equal(
    result.review.totalScore,
    before.maxMarks - before.rubric.length
  );
  const after = call(`/student/class-assignments/${ML}/peer-group`);
  assert.ok(after.peer.completedByMe >= 1);
});

test("defaults: other assignments start with both features off", () => {
  const overview = call(`/staff/class-assignments/${DV}/peer-group`);
  assert.equal(overview.settings.peerReviewEnabled, false);
  assert.equal(overview.settings.groupMode, "none");
  assert.deepEqual(overview.groups, []);
  const allocate = call(
    `/staff/class-assignments/${DV}/peer-reviews/allocate`,
    "POST",
    {}
  );
  assert.equal(allocate.success, false);
});

test("staff enables peer review + staff-assigned groups, allocates top-up", () => {
  const settings = call(
    `/staff/class-assignments/${DV}/peer-group/settings`,
    "PATCH",
    {
      peerReviewEnabled: true,
      reviewsPerSubmission: 2,
      groupMode: "staff_assigned",
      maxGroupSize: 3,
    }
  );
  assert.equal(settings.success, true);
  assert.equal(settings.settings.groupMode, "staff_assigned");

  const created = call(`/staff/class-assignments/${DV}/groups`, "POST", {
    name: "Dashboard Crew",
    memberIds: ["demo-student", "demo-student-2"],
  });
  assert.equal(created.success, true);
  assert.equal(created.group.memberCount, 2);

  // Duplicate group name and double-grouping are rejected.
  const duplicate = call(`/staff/class-assignments/${DV}/groups`, "POST", {
    name: "dashboard crew",
  });
  assert.equal(duplicate.success, false);
  const doubleGrouped = call(`/staff/class-assignments/${DV}/groups`, "POST", {
    name: "Other Crew",
    memberIds: ["demo-student"],
  });
  assert.equal(doubleGrouped.success, false);

  const allocated = call(
    `/staff/class-assignments/${DV}/peer-reviews/allocate`,
    "POST",
    {}
  );
  assert.equal(allocated.success, true);
  assert.ok(allocated.createdCount > 0);
  // Top-up: allocating again creates nothing new.
  const again = call(
    `/staff/class-assignments/${DV}/peer-reviews/allocate`,
    "POST",
    {}
  );
  assert.equal(again.createdCount, 0);
  assert.equal(again.allocatedCount, allocated.allocatedCount);

  // No self-review in the staff view either.
  const reviews = call(`/staff/class-assignments/${DV}/peer-reviews`);
  for (const review of reviews.reviews) {
    assert.notEqual(review.reviewerId, review.revieweeId);
  }
});

test("group membership rules: full group, leave after submission", () => {
  // Demo student is in Team Alpha (submitted) on ML: cannot join/leave.
  const join = call(
    `/student/class-assignments/${ML}/groups/demo-group-gamma/join`,
    "POST",
    {}
  );
  assert.equal(join.success, false);
  const leave = call(
    `/student/class-assignments/${ML}/groups/demo-group-alpha/leave`,
    "POST",
    {}
  );
  assert.equal(leave.success, false);
  // Staff cannot delete a group that has submitted.
  const remove = call(
    `/staff/class-assignments/${ML}/groups/demo-group-alpha`,
    "DELETE"
  );
  assert.equal(remove.success, false);
});

test("group submit replaces the group's one submission", () => {
  const form = new FormData();
  form.append(
    "file",
    new File(["demo"], "Alpha_Final_Report.pdf", { type: "application/pdf" })
  );
  const result = demoResponse(`/student/class-assignments/${ML}/group-submit`, {
    method: "POST",
    body: form,
  }) as Record<string, any>;
  assert.equal(result.success, true);
  assert.equal(result.submission.fileName, "Alpha_Final_Report.pdf");
  assert.equal(result.submission.groupName, "Team Alpha");
  const overview = call(`/staff/class-assignments/${ML}/peer-group`);
  const alpha = overview.groups.find((g: any) => g.name === "Team Alpha");
  assert.equal(alpha.submission.fileName, "Alpha_Final_Report.pdf");
  assert.equal(alpha.submission.marks, null);
});
