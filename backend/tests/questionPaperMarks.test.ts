import { test } from "node:test";
import assert from "node:assert/strict";
import {
  allocateQuestionMarks,
  allocateSectionsForMaximumMarks,
  balanceSectionsToMaximumMarks,
  effectiveSectionMarks,
  marksMismatchError,
  scaleWeightsToMaximumMarks,
  totalEffectiveMarks,
  totalPrintedMarks,
} from "../src/utils/questionPaperMarks";

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);

test("allocateQuestionMarks sums exactly for 100 / 75 / 50 / custom", () => {
  for (const maximumMarks of [100, 75, 50, 63, 37, 30, 20, 7, 1]) {
    const marks = allocateQuestionMarks(maximumMarks);
    assert.equal(sum(marks), maximumMarks, `total for ${maximumMarks}`);
    assert.ok(marks.every((m) => Number.isInteger(m) && m > 0));
  }
  // Familiar patterns stay familiar.
  assert.deepEqual(allocateQuestionMarks(100), [
    2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 16, 16, 16, 16, 16,
  ]);
  assert.equal(sum(allocateQuestionMarks(75)), 75);
  assert.equal(sum(allocateQuestionMarks(50)), 50);
});

test("allocateSectionsForMaximumMarks effective total is exact", () => {
  for (const maximumMarks of [100, 75, 50, 63, 41]) {
    const sections = allocateSectionsForMaximumMarks(maximumMarks);
    assert.equal(totalEffectiveMarks(sections), maximumMarks);
    assert.equal(totalPrintedMarks(sections), maximumMarks);
  }
});

test("answer-any effective marks are not the printed marks (100 -> 50 bug)", () => {
  const sections = [
    {
      sectionName: "Part A",
      questionCount: 10,
      marksPerQuestion: 10,
      answerRule: "answer_any",
      answerAnyCount: 5,
      internalChoice: false,
    },
  ];
  assert.equal(totalPrintedMarks(sections), 100);
  assert.equal(totalEffectiveMarks(sections), 50);
  assert.match(marksMismatchError(100, sections) ?? "", /50 effective marks/);
  assert.equal(marksMismatchError(50, sections), null);
});

test("internal choice (either/or) main questions count once", () => {
  const partB = {
    sectionName: "Part B",
    questionCount: 5,
    marksPerQuestion: 16,
    answerRule: "answer_all",
    answerAnyCount: null,
    internalChoice: true,
  };
  assert.equal(effectiveSectionMarks(partB), 80);
});

test("balanceSectionsToMaximumMarks auto-balances 50-pattern to 100/75/custom", () => {
  const fiftyPattern = [
    { sectionName: "Part A", questionCount: 10, marksPerQuestion: 2, answerRule: "answer_all", answerAnyCount: null, internalChoice: false },
    { sectionName: "Part B", questionCount: 5, marksPerQuestion: 6, answerRule: "answer_all", answerAnyCount: null, internalChoice: false },
  ];
  assert.equal(totalEffectiveMarks(fiftyPattern), 50);
  for (const maximumMarks of [100, 75, 50, 63, 80]) {
    const balanced = balanceSectionsToMaximumMarks(maximumMarks, fiftyPattern);
    assert.equal(
      totalEffectiveMarks(balanced),
      maximumMarks,
      `balanced total for ${maximumMarks}`
    );
  }
  // Exact pattern is returned unchanged in shape.
  const unchanged = balanceSectionsToMaximumMarks(50, fiftyPattern);
  assert.deepEqual(
    unchanged.map((s) => [s.questionCount, s.marksPerQuestion]),
    [
      [10, 2],
      [5, 6],
    ]
  );
  // Input is not mutated.
  assert.equal(fiftyPattern[1].questionCount, 5);
});

test("balanceSectionsToMaximumMarks trims excess and handles empty sections", () => {
  const hundredPattern = allocateSectionsForMaximumMarks(100);
  for (const maximumMarks of [75, 50, 63]) {
    assert.equal(
      totalEffectiveMarks(balanceSectionsToMaximumMarks(maximumMarks, hundredPattern)),
      maximumMarks
    );
  }
  assert.equal(totalEffectiveMarks(balanceSectionsToMaximumMarks(75, [])), 75);
  assert.throws(() => balanceSectionsToMaximumMarks(0, []), RangeError);
  assert.throws(() => allocateQuestionMarks(12.5), RangeError);
});

test("scaleWeightsToMaximumMarks sums exactly (unit / CO weights)", () => {
  for (const maximumMarks of [100, 75, 50, 63]) {
    const scaled = scaleWeightsToMaximumMarks(maximumMarks, {
      CO1: 40,
      CO2: 40,
      CO3: 20,
    });
    assert.equal(sum(Object.values(scaled)), maximumMarks);
  }
  assert.deepEqual(scaleWeightsToMaximumMarks(75, { CO1: 50, CO2: 50 }), {
    CO1: 38,
    CO2: 37,
  });
});
