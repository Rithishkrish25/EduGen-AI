import { test } from "node:test";
import assert from "node:assert/strict";
import {
  DEFAULT_PEER_GROUP_SETTINGS,
  allocatePeerReviews,
  anonymousFileName,
  anonymousLabel,
  isMissingRelationError,
  normalizeGroupName,
  summarizePeerScores,
  validatePeerGroupSettingsPatch,
} from "../src/utils/peerGroup";

function unitsFor(ids: string[]) {
  return ids.map((id) => ({ submissionId: `sub-${id}`, ownerId: id }));
}

test("allocation: no self-review, each submission gets k, load balanced", () => {
  const ids = ["a", "b", "c", "d", "e", "f"];
  const allocations = allocatePeerReviews({
    units: unitsFor(ids),
    reviewerIds: ids,
    reviewsPerSubmission: 2,
    seed: 42,
  });
  assert.equal(allocations.length, 12);
  for (const allocation of allocations) {
    assert.notEqual(allocation.reviewerId, allocation.revieweeId);
  }
  const perSubmission = new Map<string, number>();
  const perReviewer = new Map<string, number>();
  for (const allocation of allocations) {
    perSubmission.set(
      allocation.submissionId,
      (perSubmission.get(allocation.submissionId) ?? 0) + 1
    );
    perReviewer.set(
      allocation.reviewerId,
      (perReviewer.get(allocation.reviewerId) ?? 0) + 1
    );
  }
  assert.deepEqual([...perSubmission.values()], [2, 2, 2, 2, 2, 2]);
  // Balanced: everyone reviews exactly 2.
  assert.deepEqual([...perReviewer.values()].sort(), [2, 2, 2, 2, 2, 2]);
  // No duplicate reviewer for the same submission.
  const pairs = new Set(
    allocations.map((a) => `${a.submissionId}|${a.reviewerId}`)
  );
  assert.equal(pairs.size, allocations.length);
});

test("allocation: deterministic for a given seed", () => {
  const ids = ["a", "b", "c", "d", "e"];
  const first = allocatePeerReviews({
    units: unitsFor(ids),
    reviewerIds: ids,
    reviewsPerSubmission: 2,
    seed: 7,
  });
  const second = allocatePeerReviews({
    units: unitsFor(ids),
    reviewerIds: ids,
    reviewsPerSubmission: 2,
    seed: 7,
  });
  assert.deepEqual(first, second);
});

test("allocation: group members never review their own group submission", () => {
  const allocations = allocatePeerReviews({
    units: [
      {
        submissionId: "sub-g1",
        ownerId: "a",
        excludedReviewerIds: ["a", "b", "c"],
      },
      {
        submissionId: "sub-g2",
        ownerId: "d",
        excludedReviewerIds: ["d", "e", "f"],
      },
    ],
    reviewerIds: ["a", "b", "c", "d", "e", "f"],
    reviewsPerSubmission: 2,
    seed: 3,
  });
  assert.equal(allocations.length, 4);
  for (const allocation of allocations) {
    if (allocation.submissionId === "sub-g1") {
      assert.ok(["d", "e", "f"].includes(allocation.reviewerId));
    } else {
      assert.ok(["a", "b", "c"].includes(allocation.reviewerId));
    }
  }
});

test("allocation: top-up honours existing allocations", () => {
  const ids = ["a", "b", "c", "d"];
  const first = allocatePeerReviews({
    units: unitsFor(ids),
    reviewerIds: ids,
    reviewsPerSubmission: 1,
    seed: 11,
  });
  assert.equal(first.length, 4);
  const topUp = allocatePeerReviews({
    units: unitsFor(ids),
    reviewerIds: ids,
    reviewsPerSubmission: 2,
    existing: first.map((a) => ({
      submissionId: a.submissionId,
      reviewerId: a.reviewerId,
    })),
    seed: 11,
  });
  assert.equal(topUp.length, 4);
  const allPairs = new Set(
    [...first, ...topUp].map((a) => `${a.submissionId}|${a.reviewerId}`)
  );
  assert.equal(allPairs.size, 8);
  // Re-running with everything allocated creates nothing.
  const none = allocatePeerReviews({
    units: unitsFor(ids),
    reviewerIds: ids,
    reviewsPerSubmission: 2,
    existing: [...first, ...topUp].map((a) => ({
      submissionId: a.submissionId,
      reviewerId: a.reviewerId,
    })),
    seed: 11,
  });
  assert.equal(none.length, 0);
});

test("allocation: small pools degrade gracefully", () => {
  // k larger than the eligible pool: everyone else reviews, no crash.
  const allocations = allocatePeerReviews({
    units: unitsFor(["a", "b", "c"]),
    reviewerIds: ["a", "b", "c"],
    reviewsPerSubmission: 10,
    seed: 5,
  });
  assert.equal(allocations.length, 6); // 2 reviewers per submission max
  assert.equal(
    allocatePeerReviews({
      units: unitsFor(["a"]),
      reviewerIds: ["a"],
      reviewsPerSubmission: 2,
    }).length,
    0
  );
  assert.equal(
    allocatePeerReviews({ units: [], reviewerIds: ["a"], reviewsPerSubmission: 2 })
      .length,
    0
  );
});

test("settings patch validation", () => {
  const ok = validatePeerGroupSettingsPatch(
    {
      peerReviewEnabled: true,
      reviewsPerSubmission: 3,
      peerReviewDeadline: "2026-12-25T23:59:00.000Z",
      groupMode: "self_signup",
      maxGroupSize: 5,
    },
    DEFAULT_PEER_GROUP_SETTINGS
  );
  assert.equal(ok.ok, true);
  assert.equal(ok.settings.peerReviewEnabled, true);
  assert.equal(ok.settings.groupMode, "self_signup");
  assert.equal(ok.settings.maxGroupSize, 5);

  for (const bad of [
    { peerReviewEnabled: "yes" },
    { reviewsPerSubmission: 0 },
    { reviewsPerSubmission: 2.5 },
    { reviewsPerSubmission: 11 },
    { peerReviewDeadline: "not-a-date" },
    { groupMode: "random" },
    { maxGroupSize: 1 },
    { maxGroupSize: 21 },
  ]) {
    const result = validatePeerGroupSettingsPatch(
      bad,
      DEFAULT_PEER_GROUP_SETTINGS
    );
    assert.equal(result.ok, false, JSON.stringify(bad));
    assert.deepEqual(result.settings, DEFAULT_PEER_GROUP_SETTINGS);
  }

  const cleared = validatePeerGroupSettingsPatch(
    { peerReviewDeadline: null },
    { ...DEFAULT_PEER_GROUP_SETTINGS, peerReviewDeadline: "2026-12-25T00:00:00.000Z" }
  );
  assert.equal(cleared.ok, true);
  assert.equal(cleared.settings.peerReviewDeadline, null);
});

test("group name normalization", () => {
  assert.equal(normalizeGroupName("  Team   Alpha "), "Team Alpha");
  assert.equal(normalizeGroupName(""), null);
  assert.equal(normalizeGroupName("   "), null);
  assert.equal(normalizeGroupName(42), null);
  assert.equal(normalizeGroupName("x".repeat(121)), null);
});

test("anonymity helpers mask identity", () => {
  assert.equal(
    anonymousFileName("Aarav_Sharma_ML_Report.pdf"),
    "anonymous-submission.pdf"
  );
  assert.equal(anonymousFileName("slides.PPTX"), "anonymous-submission.pptx");
  assert.equal(anonymousFileName("noextension"), "anonymous-submission");
  assert.equal(anonymousLabel(0), "Anonymous submission A");
  assert.equal(anonymousLabel(2), "Anonymous submission C");
  assert.equal(anonymousLabel(30), "Anonymous submission 31");
});

test("peer score summary", () => {
  assert.deepEqual(
    summarizePeerScores([
      { status: "completed", totalScore: 18 },
      { status: "completed", totalScore: 16 },
      { status: "assigned", totalScore: null },
    ]),
    { reviewCount: 3, completedCount: 2, averageScore: 17 }
  );
  assert.deepEqual(summarizePeerScores([]), {
    reviewCount: 0,
    completedCount: 0,
    averageScore: null,
  });
});

test("missing-relation detection for deploy-before-migration", () => {
  assert.equal(isMissingRelationError({ code: "42P01" }), true);
  assert.equal(isMissingRelationError({ code: "23505" }), false);
  assert.equal(isMissingRelationError(new Error("boom")), false);
  assert.equal(isMissingRelationError(null), false);
});
