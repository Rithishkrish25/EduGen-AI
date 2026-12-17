import { test } from "node:test";
import assert from "node:assert/strict";
import {
  assignSubtopicAngles,
  buildSubtopicCoverage,
  clearSubtopicExpansionCache,
  computeCrossSetOverlap,
  CROSS_SET_SIMILARITY_THRESHOLD,
  CrossSetQuestionTracker,
  expandUnitSubtopics,
  inferQuestionAngle,
  insufficientUniqueQuestionsMessage,
  QUESTION_ANGLES,
  splitSyllabusList,
  subtopicExpansionCacheSize,
  tokenJaccardSimilarity,
  variationPromptGuidance,
} from "../src/utils/questionPaperSets";
import { planBankReuseForSets } from "../src/utils/freeQuotaGeneration";

test("cross-set tracker rejects shared id, exact normalised text and paraphrase", () => {
  const tracker = new CrossSetQuestionTracker();
  assert.equal(
    tracker.add({
      questionBankId: "bank-1",
      text: "Explain supervised learning with a suitable example.",
    }),
    null
  );

  // Same bank id, different wording: still a repeat across sets.
  assert.equal(
    tracker.conflictFor({
      questionBankId: "bank-1",
      text: "Describe classification using labelled training data.",
    })?.reason,
    "shared_question_id"
  );

  // Exact after normalisation (case/punctuation only).
  assert.equal(
    tracker.conflictFor({
      questionBankId: "bank-2",
      text: "EXPLAIN supervised learning, with a suitable example!",
    })?.reason,
    "exact_normalized_text"
  );

  // Paraphrase: verb swapped, same content words -> token-Jaccard repeat.
  const paraphrase = "Describe supervised learning with suitable example.";
  assert.ok(
    tokenJaccardSimilarity(
      paraphrase,
      "Explain supervised learning with a suitable example."
    ) >= CROSS_SET_SIMILARITY_THRESHOLD
  );
  assert.equal(
    tracker.conflictFor({ questionBankId: "bank-3", text: paraphrase })
      ?.reason,
    "near_duplicate_similarity"
  );

  // Changed values only is still a repeat; changed angle+context is not.
  const numerical = new CrossSetQuestionTracker();
  numerical.add({
    text: "Calculate precision for a classifier with 40 true positives and 10 false positives.",
  });
  assert.ok(
    numerical.conflictFor({
      text: "Calculate precision for a classifier with 55 true positives and 15 false positives.",
    }),
    "value-only change must be rejected"
  );
  assert.equal(
    numerical.conflictFor({
      text: "Design an evaluation dashboard for a hospital triage model and justify the metrics shown to clinicians.",
    }),
    null
  );
});

test("computeCrossSetOverlap reports 0 for disjoint sets and counts every repeat kind", () => {
  const disjoint = computeCrossSetOverlap([
    {
      setName: "Set A",
      questions: [
        { questionBankId: "a1", text: "Define supervised learning and state its purpose." },
        { questionBankId: "a2", text: "Calculate recall from a confusion matrix with given counts." },
      ],
    },
    {
      setName: "Set B",
      questions: [
        { questionBankId: "b1", text: "Compare bagging and boosting for imbalanced churn data." },
        { questionBankId: "b2", text: "Design a feature pipeline for hospital readmission prediction." },
      ],
    },
    {
      setName: "Set C",
      questions: [
        { questionBankId: "c1", text: "Justify using cross validation when labelled data is scarce." },
      ],
    },
  ]);
  assert.equal(disjoint.overlapCount, 0);
  assert.equal(disjoint.disjoint, true);
  assert.deepEqual(disjoint.comparedSets, ["Set A", "Set B", "Set C"]);
  assert.equal(disjoint.pairs.length, 3);
  assert.match(disjoint.message, /cross-set overlap = 0/);

  const overlapping = computeCrossSetOverlap([
    {
      setName: "Set A",
      questions: [
        { questionBankId: "shared", text: "Define overfitting in machine learning models." },
        { questionBankId: "a2", text: "Explain gradient descent in linear regression training." },
        { questionBankId: "a3", text: "Describe the role of a confusion matrix in evaluation." },
      ],
    },
    {
      setName: "Set B",
      questions: [
        { questionBankId: "shared", text: "State what overfitting means for a model." },
        { questionBankId: "b2", text: "EXPLAIN gradient descent in linear regression training!" },
        { questionBankId: "b3", text: "Describe role of confusion matrix in evaluation." },
      ],
    },
  ]);
  assert.equal(overlapping.disjoint, false);
  assert.equal(overlapping.overlapCount, 3);
  assert.deepEqual(overlapping.pairs[0].sharedQuestionIds, ["shared"]);
  assert.equal(overlapping.pairs[0].exactTextMatches, 1);
  assert.equal(overlapping.pairs[0].nearDuplicateMatches, 1);
  assert.match(overlapping.message, /Do not approve/);
});

test("bank reuse across sets stays disjoint and reports shortfall instead of repeating", () => {
  const slot = {
    unitId: "unit-1",
    courseOutcomeId: "co-1",
    bloomLevel: "L2",
    difficulty: "medium",
    marks: 2,
  };
  const pool = [
    "Define supervised learning with labelled examples.",
    "Describe a confusion matrix for binary classification.",
    "Illustrate overfitting using training and validation curves.",
    "Compare precision and recall under class imbalance.",
  ].map((text, index) => ({
    id: `q${index + 1}`,
    questionText: text,
    subjectId: "subject-1",
    unitId: "unit-1",
    courseOutcomeId: "co-1",
    bloomLevel: "L2",
    difficulty: "medium",
    marks: 2,
    usageCount: 0,
  }));

  // 2 sets x 3 slots from a 4-question pool: Set B must generate 2 new
  // questions (missing), never reuse Set A's.
  const plans = planBankReuseForSets(
    [
      [slot, slot, slot],
      [slot, slot, slot],
    ],
    pool,
    "paper-disjoint"
  );
  const pickedIds = plans.flatMap((plan) =>
    plan.picks.filter(Boolean).map((pick) => pick!.id)
  );
  assert.equal(new Set(pickedIds).size, pickedIds.length);
  assert.equal(plans[0].missingCount, 0);
  assert.equal(plans[1].missingCount, 2);

  const message = insufficientUniqueQuestionsMessage({
    setName: "Set B",
    missingCount: 2,
    slotLabels: ["Q4 (2 marks)", "Q5 (2 marks)"],
  });
  assert.match(message, /strictly disjoint/);
  assert.match(message, /No repeated question was substituted/);
  assert.match(message, /Set B/);
});

test("few syllabus topics expand into many cached subtopics", () => {
  clearSubtopicExpansionCache();
  const expanded = expandUnitSubtopics({
    unitId: "unit-1",
    unitTitle: "Machine Learning Foundations",
    unitDescription: "Supervised learning, unsupervised learning, model evaluation and feature engineering",
    topics: [
      {
        id: "topic-1",
        name: "Supervised Learning",
        description: "Classification, regression, decision trees and ensemble methods",
      },
      { id: "topic-2", name: "Model Evaluation", description: null },
    ],
    materialHeadings: ["Bias-variance trade-off"],
    targetCount: 24,
  });

  assert.ok(expanded.length >= 24, `expected >=24 subtopics, got ${expanded.length}`);
  assert.equal(
    new Set(expanded.map((entry) => entry.subtopic.toLowerCase())).size,
    expanded.length,
    "subtopics are distinct"
  );
  // Syllabus structure is used first.
  assert.ok(expanded.some((entry) => entry.subtopic === "Classification"));
  assert.ok(expanded.some((entry) => entry.subtopic === "Bias-variance trade-off"));
  assert.ok(
    expanded.some((entry) => entry.source === "keyword_expansion"),
    "facet expansion fills the gap"
  );
  assert.ok(expanded.every((entry) => entry.unitId === "unit-1"));

  // Cached: same input reuses the plan.
  const sizeAfterFirst = subtopicExpansionCacheSize();
  const again = expandUnitSubtopics({
    unitId: "unit-1",
    unitTitle: "Machine Learning Foundations",
    unitDescription: "Supervised learning, unsupervised learning, model evaluation and feature engineering",
    topics: [
      {
        id: "topic-1",
        name: "Supervised Learning",
        description: "Classification, regression, decision trees and ensemble methods",
      },
      { id: "topic-2", name: "Model Evaluation", description: null },
    ],
    materialHeadings: ["Bias-variance trade-off"],
    targetCount: 24,
  });
  assert.deepEqual(again, expanded);
  assert.equal(subtopicExpansionCacheSize(), sizeAfterFirst);

  // No topics at all: unit title alone still expands.
  const bare = expandUnitSubtopics({
    unitId: "unit-9",
    unitTitle: "Operating Systems",
    targetCount: 10,
  });
  assert.ok(bare.length >= 10);
  assert.ok(bare.every((entry) => entry.subtopic.includes("Operating Systems") || entry.topic === "Operating Systems"));

  assert.deepEqual(splitSyllabusList("Paging, segmentation, virtual memory and thrashing"), [
    "Paging",
    "segmentation",
    "virtual memory",
    "thrashing",
  ]);
});

test("slot assignment spreads subtopics/angles and shifts across sets", () => {
  const expansion = expandUnitSubtopics({
    unitId: "unit-1",
    unitTitle: "Machine Learning Foundations",
    topics: [{ id: "topic-1", name: "Supervised Learning" }],
    targetCount: 24,
  });
  const slots = Array.from({ length: 14 }, () => ({
    unitId: "unit-1",
    courseOutcomeId: "co-1",
    bloomLevel: "L2",
    marks: 2,
  }));
  const byUnit = new Map([["unit-1", expansion]]);

  const setA = assignSubtopicAngles(slots, byUnit, { offset: 0 });
  assert.equal(setA.length, 14);
  assert.ok(
    new Set(setA.map((a) => a.subtopic)).size >= 10,
    "many distinct subtopics from one topic"
  );
  assert.deepEqual(
    [...new Set(setA.map((a) => a.angle))].sort(),
    [...QUESTION_ANGLES].sort(),
    "all varied angles are used"
  );
  assert.equal(
    new Set(setA.map((a) => `${a.subtopic}|${a.angle}`)).size,
    14,
    "no repeated subtopic+angle combination"
  );

  // Set B (offset by Set A's question count) targets different combos.
  const setB = assignSubtopicAngles(slots, byUnit, { offset: setA.length });
  const combosA = new Set(setA.map((a) => `${a.subtopic}|${a.angle}`));
  const sharedCombos = setB.filter((a) => combosA.has(`${a.subtopic}|${a.angle}`));
  assert.equal(sharedCombos.length, 0, "Set B combinations differ from Set A");
});

test("coverage matrix is unit x subtopic x CO x Bloom x angle", () => {
  const coverage = buildSubtopicCoverage([
    { unitId: "unit-1", subtopic: "Classification", angle: "define", courseOutcomeId: "co-1", bloomLevel: "L1" },
    { unitId: "unit-1", subtopic: "Classification", angle: "numerical", courseOutcomeId: "co-1", bloomLevel: "L3" },
    { unitId: "unit-1", subtopic: "Regression", angle: "compare", courseOutcomeId: "co-2", bloomLevel: "L2" },
    { unitId: "unit-2", subtopic: "Paging", angle: "scenario", courseOutcomeId: "co-2", bloomLevel: "L4" },
    { unitId: "unit-2", subtopic: "Paging", angle: "scenario", courseOutcomeId: "co-2", bloomLevel: "L4" },
  ]);
  assert.equal(coverage.totalQuestions, 5);
  assert.equal(coverage.distinctSubtopics, 3);
  assert.equal(coverage.distinctAngles, 4);
  assert.deepEqual(coverage.subtopicsByUnit["unit-1"], ["Classification", "Regression"]);
  const pagingCell = coverage.matrix.find((cell) => cell.subtopic === "Paging");
  assert.equal(pagingCell?.count, 2);
  assert.equal(pagingCell?.courseOutcomeId, "co-2");
  assert.equal(pagingCell?.bloomLevel, "L4");
  assert.equal(pagingCell?.angle, "scenario");
});

test("variation prompt + angle inference cover every angle", () => {
  const guidance = variationPromptGuidance(
    QUESTION_ANGLES.map((angle) => ({ subtopic: "Classification", angle }))
  );
  for (const angle of QUESTION_ANGLES) {
    assert.match(guidance, new RegExp(`Angle: ${angle}`));
  }
  assert.match(guidance, /fresh values AND a fresh context/);
  assert.equal(inferQuestionAngle("Design a caching layer for the portal."), "design");
  assert.equal(inferQuestionAngle("Compare paging and segmentation."), "compare");
  assert.equal(inferQuestionAngle("Justify the choice of B-tree indexing."), "justify");
  assert.equal(inferQuestionAngle("Calculate the page fault rate for 20 references."), "numerical");
  assert.equal(inferQuestionAngle("Define virtual memory."), "define");
});
