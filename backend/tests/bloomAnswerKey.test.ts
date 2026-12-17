import { test, before } from "node:test";
import assert from "node:assert/strict";

process.env.DATABASE_URL ??=
  "postgresql://test:test@localhost:5432/edugen_test";
process.env.JWT_SECRET ??= "test-secret";
process.env.FRONTEND_URL ??= "http://localhost:3000";

type Generation = typeof import("../src/services/questionPaperGeneration.service");
type AnswerKeyService = typeof import("../src/services/answerKey.service");
let generation: Generation;
let answerKeys: AnswerKeyService;
const keyTable = new Map<string, unknown>();

before(async () => {
  const { pool } = await import("../src/config/database");
  (pool as unknown as { query: unknown }).query = async (
    sql: string,
    params: unknown[] = []
  ) => {
    if (sql.includes("SELECT question_paper_question_id FROM answer_keys")) {
      return {
        rows: (params[0] as string[])
          .filter((id) => keyTable.has(id))
          .map((id) => ({ question_paper_question_id: id })),
      };
    }
    if (sql.includes("INSERT INTO answer_keys")) {
      keyTable.set(params[0] as string, params);
      return { rows: [{ id: "key-1" }] };
    }
    throw new Error(`Unexpected SQL in test: ${sql}`);
  };
  generation = await import("../src/services/questionPaperGeneration.service");
  answerKeys = await import("../src/services/answerKey.service");
});

test("Part B Bloom: Q11/Q15 = L2, Q12-Q14 = L3 (validator match)", () => {
  for (const fn of [
    generation.regulation2021BloomForQuestion,
    generation.regulation2025BloomForQuestion,
  ]) {
    assert.equal(fn(11), "L2");
    assert.equal(fn(12), "L3");
    assert.equal(fn(13), "L3");
    assert.equal(fn(14), "L3");
    assert.equal(fn(15), "L2");
    // Part A L1/L2 only
    for (let q = 1; q <= 10; q += 1) {
      assert.ok(["L1", "L2"].includes(fn(q)), `Q${q}`);
    }
  }
});

test("ensureAnswerKeysForPaper creates missing keys, keeps existing", async () => {
  const questions = [1, 2, 3].map((n) => ({
    id: `00000000-0000-4000-8000-00000000000${n}`,
    question_text: `Explain concept ${n} in detail`,
    marks: n === 1 ? 2 : 16,
  })) as never[];
  const created = await answerKeys.ensureAnswerKeysForPaper(questions);
  assert.equal(created, 3);
  assert.equal(keyTable.size, 3);
  // Second run: coverage already 100%, nothing overwritten.
  assert.equal(await answerKeys.ensureAnswerKeysForPaper(questions), 0);
});
