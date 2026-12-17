import { test } from "node:test";
import assert from "node:assert/strict";
import {
  averagePercentage,
  completionSummary,
  computeMastery,
  masteryDistribution,
  masteryLevel,
  moduleCompletionAggregate,
  validateInboxThreadInput,
  validateMessageBody,
  validateModuleInput,
  validateModuleItemInput,
  validateOrderedIds,
  validateOutcomeLinkInput,
} from "../src/utils/canvasExtra";

const UUID = "11111111-1111-4111-8111-111111111111";
const UUID2 = "22222222-2222-4222-8222-222222222222";

/* Mastery maths */

test("masteryLevel bands incl. boundaries and no evidence", () => {
  assert.equal(masteryLevel(null), "no_evidence");
  assert.equal(masteryLevel(0), "beginning");
  assert.equal(masteryLevel(49.9), "beginning");
  assert.equal(masteryLevel(50), "developing");
  assert.equal(masteryLevel(69.9), "developing");
  assert.equal(masteryLevel(70), "proficient");
  assert.equal(masteryLevel(84.9), "proficient");
  assert.equal(masteryLevel(85), "mastered");
  assert.equal(masteryLevel(100), "mastered");
});

test("computeMastery weights per-assessment percentages, not raw marks", () => {
  // 90/100 assignment + 5/10 quiz, equal weight -> (90 + 50) / 2 = 70,
  // NOT 95/110 = 86.4 (the big assignment must not swamp the quiz).
  const result = computeMastery([
    { earned: 90, possible: 100, weight: 1 },
    { earned: 5, possible: 10, weight: 1 },
  ]);
  assert.equal(result.percentage, 70);
  assert.equal(result.level, "proficient");
  assert.equal(result.evidenceCount, 2);
  assert.equal(result.earned, 95);
  assert.equal(result.possible, 110);
});

test("computeMastery honours link weights and clamps earned", () => {
  const weighted = computeMastery([
    { earned: 10, possible: 10, weight: 3 },
    { earned: 0, possible: 10, weight: 1 },
  ]);
  assert.equal(weighted.percentage, 75);
  const clamped = computeMastery([{ earned: 25, possible: 20, weight: 1 }]);
  assert.equal(clamped.percentage, 100);
  assert.equal(clamped.earned, 20);
});

test("computeMastery ignores invalid evidence; empty = no_evidence", () => {
  assert.deepEqual(computeMastery([]), {
    percentage: null,
    level: "no_evidence",
    evidenceCount: 0,
    earned: 0,
    possible: 0,
  });
  const result = computeMastery([
    { earned: 5, possible: 0, weight: 1 },
    { earned: 5, possible: 10, weight: 0 },
    { earned: Number.NaN, possible: 10, weight: 1 },
  ]);
  assert.equal(result.percentage, null);
  assert.equal(result.evidenceCount, 0);
});

test("averagePercentage and masteryDistribution", () => {
  assert.equal(averagePercentage([80, null, 60]), 70);
  assert.equal(averagePercentage([null, null]), null);
  assert.deepEqual(
    masteryDistribution(["mastered", "mastered", "beginning", "no_evidence"]),
    {
      no_evidence: 1,
      beginning: 1,
      developing: 0,
      proficient: 0,
      mastered: 2,
    }
  );
});

/* Validation */

test("validateOutcomeLinkInput accepts defaults, rejects bad weight/type", () => {
  const ok = validateOutcomeLinkInput({
    courseOutcomeId: UUID,
    assessmentType: "quiz",
    assessmentId: UUID2,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.value.weight, 1);
  assert.equal(
    validateOutcomeLinkInput({
      courseOutcomeId: UUID,
      assessmentType: "exam",
      assessmentId: UUID2,
    }).ok,
    false
  );
  assert.equal(
    validateOutcomeLinkInput({
      courseOutcomeId: UUID,
      assessmentType: "quiz",
      assessmentId: UUID2,
      weight: 0,
    }).ok,
    false
  );
  assert.equal(
    validateOutcomeLinkInput({
      courseOutcomeId: UUID,
      assessmentType: "quiz",
      assessmentId: UUID2,
      weight: 11,
    }).ok,
    false
  );
  assert.equal(
    validateOutcomeLinkInput({
      courseOutcomeId: "demo-co-1",
      assessmentType: "quiz",
      assessmentId: UUID2,
    }).ok,
    false
  );
});

test("validateModuleInput create vs patch", () => {
  const created = validateModuleInput({ title: "  Week 1  " }, false);
  assert.equal(created.ok, true);
  if (created.ok) {
    assert.equal(created.value.title, "Week 1");
    assert.equal(created.value.status, "draft");
    assert.equal(created.value.description, null);
  }
  assert.equal(validateModuleInput({ title: " " }, false).ok, false);
  assert.equal(
    validateModuleInput({ title: "x", status: "live" }, false).ok,
    false
  );
  const patch = validateModuleInput({ status: "published" }, true);
  assert.equal(patch.ok, true);
  assert.equal(validateModuleInput({}, true).ok, false);
});

test("validateModuleItemInput target + required default", () => {
  const ok = validateModuleItemInput({
    itemType: "resource",
    targetId: UUID,
  });
  assert.equal(ok.ok, true);
  if (ok.ok) assert.equal(ok.value.isRequired, true);
  assert.equal(
    validateModuleItemInput({ itemType: "page", targetId: UUID }).ok,
    false
  );
  assert.equal(
    validateModuleItemInput({ itemType: "quiz", targetId: "x" }).ok,
    false
  );
  assert.equal(
    validateModuleItemInput({
      itemType: "quiz",
      targetId: UUID,
      isRequired: "yes",
    }).ok,
    false
  );
});

test("validateOrderedIds rejects duplicates and non-uuids", () => {
  assert.equal(validateOrderedIds({ orderedIds: [UUID, UUID2] }).ok, true);
  assert.equal(validateOrderedIds({ orderedIds: [UUID, UUID] }).ok, false);
  assert.equal(validateOrderedIds({ orderedIds: [] }).ok, false);
  assert.equal(validateOrderedIds({ orderedIds: ["a"] }).ok, false);
});

test("inbox validation trims and enforces limits", () => {
  const ok = validateInboxThreadInput({
    recipientId: UUID,
    title: "  Doubt in Unit 2 ",
    body: "  Please explain recursion. ",
  });
  assert.equal(ok.ok, true);
  if (ok.ok) {
    assert.equal(ok.value.title, "Doubt in Unit 2");
    assert.equal(ok.value.subjectId, null);
  }
  assert.equal(
    validateInboxThreadInput({ recipientId: UUID, title: "x", body: " " }).ok,
    false
  );
  assert.equal(
    validateInboxThreadInput({
      recipientId: UUID,
      subjectId: "nope",
      title: "x",
      body: "y",
    }).ok,
    false
  );
  assert.equal(validateMessageBody({ body: "hello" }).ok, true);
  assert.equal(validateMessageBody({ body: "x".repeat(5001) }).ok, false);
});

/* Completion */

test("completionSummary counts required items only", () => {
  assert.deepEqual(
    completionSummary([
      { isRequired: true, completed: true },
      { isRequired: true, completed: false },
      { isRequired: false, completed: false },
    ]),
    { completed: 1, total: 2, percentage: 50 }
  );
  assert.deepEqual(completionSummary([]), {
    completed: 0,
    total: 0,
    percentage: 0,
  });
});

test("moduleCompletionAggregate average + fully completed", () => {
  // 4 required items; students completed 4, 2, 0 -> avg 50%, 1 finished.
  assert.deepEqual(moduleCompletionAggregate([4, 2, 0], 4), {
    eligibleStudents: 3,
    fullyCompletedStudents: 1,
    averagePercentage: 50,
  });
  assert.deepEqual(moduleCompletionAggregate([], 4), {
    eligibleStudents: 0,
    fullyCompletedStudents: 0,
    averagePercentage: 0,
  });
  assert.deepEqual(moduleCompletionAggregate([0, 0], 0), {
    eligibleStudents: 2,
    fullyCompletedStudents: 0,
    averagePercentage: 0,
  });
});
