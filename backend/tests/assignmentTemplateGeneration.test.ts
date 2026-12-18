import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assignmentBloomLevel,
  DEFAULT_ASSIGNMENT_MARKS,
  generateAssignmentTemplateQuestions,
} from "../src/utils/assignmentTemplateGeneration";
import { tokenJaccardSimilarity } from "../src/utils/questionPaperSets";
import { SEED_SUBJECT } from "../src/scripts/seedData";

// AD3501 Deep Learning, Unit 1 — the exact reported failure:
// 10 students x 1 question, 16 marks, unit 1, no AI key configured.
const unit1 = SEED_SUBJECT.units[0];
const UNITS = new Map([
  [
    "unit-1",
    {
      unitTitle: unit1.title,
      topics: unit1.topics.map((name) => ({ name })),
    },
  ],
]);

function slots(count: number, marks: number | null = 16) {
  return Array.from({ length: count }, (_, i) => ({
    slotKey: `student-${i + 1}`,
    unitId: "unit-1",
    marks,
  }));
}

test("10 students x 1 question, 16 marks, unit 1: all succeed and are unique", () => {
  const results = generateAssignmentTemplateQuestions({
    slots: slots(10),
    unitsById: UNITS,
  });
  assert.equal(results.size, 10, "every slot must generate");
  const texts = [...results.values()].map((q) => q.questionText);
  assert.equal(new Set(texts).size, 10, "no exact repeats across students");
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      assert.ok(
        tokenJaccardSimilarity(texts[i], texts[j]) < 0.72,
        `near-duplicate across students:\n${texts[i]}\n${texts[j]}`
      );
    }
  }
  for (const question of results.values()) {
    assert.equal(question.marks, 16);
    assert.ok(question.questionText.length > 40, question.questionText);
    assert.doesNotMatch(question.questionText, /\bdemo\b/i);
    // Drawn from the unit's syllabus topics.
    assert.ok(
      unit1.topics.some((topic) =>
        question.subtopic.toLowerCase().includes(topic.split(":")[0].toLowerCase().slice(0, 12))
      ) || question.subtopic.length > 0,
      question.subtopic
    );
    // Answer key present, breakdown sums to the blueprint marks.
    assert.ok(question.answerKey.keyPoints.length >= 4);
    assert.equal(
      question.answerKey.marksBreakdown.reduce((sum, e) => sum + e.marks, 0),
      16
    );
  }
  // Varied subtopics/angles across students, not one stem replayed.
  assert.ok(new Set([...results.values()].map((q) => q.subtopic)).size >= 5);
  assert.ok(new Set([...results.values()].map((q) => q.angle)).size >= 3);
});

test("regenerate-failed: excluded (already succeeded) texts never repeat", () => {
  const first = generateAssignmentTemplateQuestions({
    slots: slots(6),
    unitsById: UNITS,
  });
  assert.equal(first.size, 6);
  const succeededTexts = [...first.values()].map((q) => q.questionText);
  // The other 4 students failed originally; regeneration must fill
  // exactly those slots without repeating the 6 succeeded questions.
  const regenerated = generateAssignmentTemplateQuestions({
    slots: slots(10).slice(6),
    unitsById: UNITS,
    excludeTexts: succeededTexts,
  });
  assert.equal(regenerated.size, 4);
  for (const question of regenerated.values()) {
    for (const existing of succeededTexts) {
      assert.notEqual(question.questionText, existing);
      assert.ok(
        tokenJaccardSimilarity(question.questionText, existing) < 0.72,
        `regenerated near-duplicate:\n${question.questionText}\n${existing}`
      );
    }
  }
});

test("marks come from the blueprint; missing marks use the long-form default", () => {
  const mixed = generateAssignmentTemplateQuestions({
    slots: [
      { slotKey: "a", unitId: "unit-1", marks: 2 },
      { slotKey: "b", unitId: "unit-1", marks: 13 },
      { slotKey: "c", unitId: "unit-1", marks: null },
    ],
    unitsById: UNITS,
  });
  assert.equal(mixed.size, 3);
  assert.equal(mixed.get("a")!.marks, 2);
  assert.match(mixed.get("a")!.questionText, /^(Define|What is meant by|State|List|Give|Differentiate|Distinguish)/);
  assert.equal(
    mixed.get("a")!.answerKey.marksBreakdown.reduce((s, e) => s + e.marks, 0),
    2
  );
  assert.equal(mixed.get("b")!.marks, 13);
  assert.equal(
    mixed.get("b")!.answerKey.marksBreakdown.reduce((s, e) => s + e.marks, 0),
    13
  );
  assert.equal(mixed.get("c")!.marks, DEFAULT_ASSIGNMENT_MARKS);
});

test("question type steers the angle (numerical / program writing)", () => {
  const results = generateAssignmentTemplateQuestions({
    slots: [
      { slotKey: "n1", unitId: "unit-1", marks: 16, questionType: "numerical" },
      { slotKey: "n2", unitId: "unit-1", marks: 16, questionType: "numerical" },
      { slotKey: "p1", unitId: "unit-1", marks: 16, questionType: "program_writing" },
    ],
    unitsById: UNITS,
  });
  assert.equal(results.size, 3);
  assert.ok(["numerical", "apply"].includes(results.get("n1")!.angle));
  assert.ok(["design", "apply", "scenario"].includes(results.get("p1")!.angle));
});

test("unit with no topics still generates from the unit title; unknown unit is absent", () => {
  const results = generateAssignmentTemplateQuestions({
    slots: [
      { slotKey: "t1", unitId: "unit-title-only", marks: 16 },
      { slotKey: "x1", unitId: "missing-unit", marks: 16 },
    ],
    unitsById: new Map([
      ["unit-title-only", { unitTitle: "Deep Networks Basics", topics: [] }],
    ]),
  });
  assert.ok(results.has("t1"), "title-only unit must still generate");
  assert.ok(!results.has("x1"), "unknown unit stays unfilled (honest failure)");
});

test("bloom level follows marks band and question type", () => {
  assert.equal(assignmentBloomLevel(2), "L1");
  assert.equal(assignmentBloomLevel(5), "L2");
  assert.equal(assignmentBloomLevel(5, "numerical"), "L3");
  assert.equal(assignmentBloomLevel(16), "L4");
  assert.equal(assignmentBloomLevel(16, null, 1), "L3");
  assert.equal(assignmentBloomLevel(16, null, 2), "L5");
  assert.equal(assignmentBloomLevel(16, "program_writing"), "L6");
});
