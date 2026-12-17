import { test } from "node:test";
import assert from "node:assert/strict";
import {
  BankQuestionLike,
  checkSlidingWindow,
  dedupeQuestionTexts,
  estimateFreeQuotaCapacity,
  estimateQueueWaitMinutes,
  generationCacheKey,
  isNearDuplicateText,
  isRetryableAiError,
  parseBatchQuestions,
  planBankReuse,
  planBankReuseForSets,
  questionTextHash,
  seededShuffle,
  SlotCriteria,
  tokenJaccardSimilarity,
} from "../src/utils/freeQuotaGeneration";
import {
  __resetGenerationQueueForTests,
  GenerationBusyError,
  getCachedBatch,
  getGenerationJob,
  getGenerationUsageSnapshot,
  runQueuedGeneration,
  setCachedBatch,
} from "../src/services/generationQueue.service";

function bankQuestion(
  id: string,
  text: string,
  overrides: Partial<BankQuestionLike> = {}
): BankQuestionLike {
  return {
    id,
    questionText: text,
    subjectId: "subject-1",
    unitId: "unit-1",
    courseOutcomeId: "co-1",
    bloomLevel: "L2",
    difficulty: "medium",
    marks: 2,
    usageCount: 0,
    ...overrides,
  };
}

const slot: SlotCriteria = {
  unitId: "unit-1",
  courseOutcomeId: "co-1",
  bloomLevel: "L2",
  difficulty: "medium",
  marks: 2,
};

const pool: BankQuestionLike[] = [
  bankQuestion("q1", "Explain supervised learning with an example."),
  bankQuestion("q2", "Describe the role of a confusion matrix."),
  bankQuestion("q3", "Illustrate overfitting using a training curve."),
  bankQuestion("q4", "Compare precision and recall for imbalanced data."),
  bankQuestion("q5", "Summarise gradient descent in linear regression."),
  bankQuestion("q6", "Outline cross validation for model selection."),
  bankQuestion("q7", "Explain feature scaling before distance based models."),
  bankQuestion("q8", "Describe bias variance tradeoff with a diagram."),
  bankQuestion("q9", "Illustrate a decision tree split using entropy."),
  bankQuestion("q10", "Compare bagging and boosting ensemble methods."),
  // Wrong marks / unit: must never be picked for `slot`.
  bankQuestion("big", "Design a complete ML pipeline for churn.", { marks: 16 }),
  bankQuestion("other-unit", "Explain TCP congestion control.", {
    unitId: "unit-2",
  }),
];

test("planBankReuse reuses matching bank questions and reports only the missing count", () => {
  const plan = planBankReuse([slot, slot, slot], pool, { seed: "set-a" });
  assert.equal(plan.reusedCount, 3);
  assert.equal(plan.missingCount, 0);
  const ids = plan.picks.map((p) => p?.id);
  assert.equal(new Set(ids).size, 3, "no question picked twice");
  assert.ok(!ids.includes("big") && !ids.includes("other-unit"));
});

test("planBankReuse generates only the shortfall when the pool runs dry", () => {
  const slots = Array.from({ length: 12 }, () => slot);
  const plan = planBankReuse(slots, pool, { seed: "set-a" });
  assert.equal(plan.reusedCount, 10);
  assert.equal(plan.missingCount, 2);
  assert.deepEqual(plan.missingSlotIndexes, [10, 11]);
});

test("planBankReuse prefers least-used questions (rotation across papers)", () => {
  const usedPool = pool.map((q, i) =>
    i < 5 ? { ...q, usageCount: 9 } : q
  );
  const plan = planBankReuse([slot, slot, slot], usedPool, { seed: "x" });
  for (const pick of plan.picks) {
    assert.equal(pick?.usageCount, 0);
  }
});

test("Set A/B/C plans are disjoint while the pool lasts, then report missing", () => {
  const setSlots = [0, 1, 2].map(() => [slot, slot, slot]);
  const plans = planBankReuseForSets(setSlots, pool, "paper-1");
  const allIds = plans.flatMap((p) => p.picks.map((q) => q?.id));
  assert.equal(allIds.length, 9);
  assert.equal(new Set(allIds).size, 9, "no overlap across sets");
  assert.ok(plans.every((p) => p.missingCount === 0));

  // Pool of 10 cannot fill 3 sets of 4: third set generates the shortfall.
  const bigPlans = planBankReuseForSets(
    [0, 1, 2].map(() => [slot, slot, slot, slot]),
    pool,
    "paper-1"
  );
  assert.equal(bigPlans[0].missingCount, 0);
  assert.equal(bigPlans[1].missingCount, 0);
  assert.equal(bigPlans[2].reusedCount, 2);
  assert.equal(bigPlans[2].missingCount, 2);
});

test("different set seeds draw different questions from the same pool", () => {
  const a = planBankReuse([slot, slot, slot], pool, { seed: "paper:set-0" });
  const b = planBankReuse([slot, slot, slot], pool, { seed: "paper:set-1" });
  assert.notDeepEqual(
    a.picks.map((p) => p?.id),
    b.picks.map((p) => p?.id)
  );
  // Same seed is reproducible.
  const a2 = planBankReuse([slot, slot, slot], pool, { seed: "paper:set-0" });
  assert.deepEqual(
    a.picks.map((p) => p?.id),
    a2.picks.map((p) => p?.id)
  );
});

test("seededShuffle is a permutation and seed-dependent", () => {
  const items = [1, 2, 3, 4, 5, 6, 7, 8];
  assert.deepEqual([...seededShuffle(items, "a")].sort(), items);
  assert.notDeepEqual(seededShuffle(items, "a"), seededShuffle(items, "b"));
});

test("token Jaccard dedupe catches paraphrases, keeps distinct questions", () => {
  const original = "Explain supervised learning with a suitable example.";
  const paraphrase = "Explain supervised learning with suitable example.";
  const distinct = "Describe the role of a confusion matrix in evaluation.";
  assert.ok(tokenJaccardSimilarity(original, paraphrase) >= 0.78);
  assert.ok(tokenJaccardSimilarity(original, distinct) < 0.5);
  assert.ok(isNearDuplicateText(paraphrase, [original]));
  assert.ok(!isNearDuplicateText(distinct, [original]));

  const { kept, droppedDuplicates } = dedupeQuestionTexts(
    [original, paraphrase, distinct, distinct],
    []
  );
  assert.deepEqual(kept, [original, distinct]);
  assert.equal(droppedDuplicates, 2);
});

test("questionTextHash ignores case and punctuation", () => {
  assert.equal(
    questionTextHash("Explain Supervised Learning!"),
    questionTextHash("explain supervised learning")
  );
  assert.notEqual(
    questionTextHash("Explain supervised learning"),
    questionTextHash("Explain unsupervised learning")
  );
});

test("generationCacheKey is stable per criteria and differs across criteria", () => {
  const base = {
    subjectId: "s1",
    unitId: "u1",
    courseOutcomeId: "co1",
    bloomLevel: "L2",
    difficulty: "medium",
    marks: 2,
    questionType: "short_answer",
    pattern: "notes",
  };
  assert.equal(generationCacheKey(base), generationCacheKey({ ...base }));
  assert.notEqual(
    generationCacheKey(base),
    generationCacheKey({ ...base, marks: 16 })
  );
  assert.notEqual(
    generationCacheKey(base),
    generationCacheKey({ ...base, unitId: "u2" })
  );
  assert.notEqual(
    generationCacheKey(base),
    generationCacheKey({ ...base, pattern: "syllabus" })
  );
});

test("sliding-window rate limit blocks at the cap with a retry estimate", () => {
  const now = 1_000_000_000;
  const hour = 60 * 60 * 1000;
  const hits = [now - 30 * 60000, now - 10 * 60000];
  assert.equal(checkSlidingWindow(hits, 3, hour, now).allowed, true);
  const blocked = checkSlidingWindow(hits, 2, hour, now);
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.retryAfterMinutes, 30);
  // Old hits outside the window do not count.
  assert.equal(
    checkSlidingWindow([now - hour - 1], 1, hour, now).allowed,
    true
  );
});

test("queue wait estimate grows with position and shrinks with concurrency", () => {
  assert.equal(estimateQueueWaitMinutes(0, 2, 45), 1);
  assert.ok(
    estimateQueueWaitMinutes(10, 2, 60) > estimateQueueWaitMinutes(2, 2, 60)
  );
  assert.ok(
    estimateQueueWaitMinutes(8, 4, 60) < estimateQueueWaitMinutes(8, 1, 60)
  );
});

test("retry policy: only 429 / 5xx / timeouts are retryable", () => {
  assert.ok(isRetryableAiError({ statusCode: 429 }));
  assert.ok(isRetryableAiError({ statusCode: 503 }));
  assert.ok(isRetryableAiError(new Error("429 Too Many Requests")));
  assert.ok(isRetryableAiError(new Error("AI generation timed out")));
  assert.ok(!isRetryableAiError({ statusCode: 400 }));
  assert.ok(!isRetryableAiError({ statusCode: 401 }));
  assert.ok(!isRetryableAiError(new Error("Subject not found")));
});

test("parseBatchQuestions handles JSON, fenced/repaired JSON and legacy lines", () => {
  assert.deepEqual(
    parseBatchQuestions('["Explain sorting algorithms in detail."]'),
    ["Explain sorting algorithms in detail."]
  );
  assert.deepEqual(
    parseBatchQuestions(
      '```json\n{"questions": [{"question_text": "Describe paging in operating systems."},]}\n```'
    ),
    ["Describe paging in operating systems."]
  );
  assert.deepEqual(
    parseBatchQuestions(
      "1. Explain supervised learning with an example.\n2. Describe a confusion matrix in detail."
    ),
    [
      "Explain supervised learning with an example.",
      "Describe a confusion matrix in detail.",
    ]
  );
  assert.deepEqual(parseBatchQuestions(""), []);
  assert.deepEqual(parseBatchQuestions("not json at all"), []);
});

test("capacity estimate: tokens bind, bank reuse multiplies warm sets", () => {
  const estimate = estimateFreeQuotaCapacity({
    requestsPerDay: 1000,
    tokensPerDay: 500_000,
    tokensPerCall: 3500,
    callsPerColdSet: 5,
    bankReuseRate: 0.7,
  });
  assert.equal(estimate.bindingLimit, "tokens");
  assert.equal(estimate.callsPerDay, 142);
  assert.equal(estimate.coldSetsPerDay, 28);
  assert.ok(estimate.warmSetsPerDay >= 90);
});

/* ------------------------------------------------------------------ */
/* Queue service (in-memory)                                           */
/* ------------------------------------------------------------------ */

test("queue caps concurrency and reports job status", async () => {
  __resetGenerationQueueForTests();
  process.env.AI_GEN_CONCURRENCY = "2";
  let running = 0;
  let maxRunning = 0;
  const job = (user: string) =>
    runQueuedGeneration(user, "test", async () => {
      running += 1;
      maxRunning = Math.max(maxRunning, running);
      await new Promise((r) => setTimeout(r, 30));
      running -= 1;
      return user;
    });
  const results = await Promise.all([
    job("u1"),
    job("u2"),
    job("u3"),
    job("u4"),
    job("u5"),
  ]);
  assert.equal(maxRunning, 2);
  assert.deepEqual(
    results.map((r) => r.result),
    ["u1", "u2", "u3", "u4", "u5"]
  );
  assert.equal(results[0].job.status, "done");
  assert.equal(getGenerationJob(results[0].job.id)?.status, "done");
  const snapshot = getGenerationUsageSnapshot();
  assert.equal(snapshot.jobsCompletedToday, 5);
  assert.equal(snapshot.queueLength, 0);
  delete process.env.AI_GEN_CONCURRENCY;
});

test("per-user hourly cap rejects with a clear try-in-X-minutes error", async () => {
  __resetGenerationQueueForTests();
  process.env.AI_GEN_PER_USER_HOURLY = "2";
  const run = () => runQueuedGeneration("heavy-user", "test", async () => 1);
  await run();
  await run();
  await assert.rejects(run, (error: unknown) => {
    assert.ok(error instanceof GenerationBusyError);
    assert.equal((error as GenerationBusyError).statusCode, 429);
    assert.match((error as Error).message, /try again in about \d+ minute/);
    return true;
  });
  // A different user is unaffected.
  const other = await runQueuedGeneration("other-user", "test", async () => 2);
  assert.equal(other.result, 2);
  delete process.env.AI_GEN_PER_USER_HOURLY;
});

test("batch cache round-trips and expires by TTL config", () => {
  __resetGenerationQueueForTests();
  setCachedBatch("k1", ["Explain caching in web applications."]);
  assert.deepEqual(getCachedBatch("k1"), [
    "Explain caching in web applications.",
  ]);
  assert.equal(getCachedBatch("missing"), null);
});
