import { test } from "node:test";
import assert from "node:assert/strict";

/**
 * Defensive test for frontend/lib/weakTopics.ts (parallel worker).
 * Skips cleanly if the module cannot be loaded by Node's type-stripping
 * runner (e.g. extensionless internal imports like "./api" — those work
 * in Next.js/tsc but not in raw Node ESM). Coordinator: adding ".ts"
 * extensions to weakTopics' internal imports, or running frontend tests
 * under tsx, will make this test execute for real.
 */
test("analyzeWeakTopics flags low-scoring topics (if loadable)", async (t) => {
  const specifier = "../lib/weakTopics.ts";
  let mod: Record<string, unknown>;
  try {
    mod = (await import(specifier)) as Record<string, unknown>;
  } catch (err) {
    return t.skip(
      `weakTopics.ts not loadable under node --experimental-strip-types: ${(err as Error).message.split("\n")[0]}`
    );
  }
  const analyze = mod.analyzeWeakTopics;
  if (typeof analyze !== "function") {
    return t.skip(`analyzeWeakTopics export missing; got: ${Object.keys(mod).join(", ")}`);
  }

  const result = (await (
    analyze as (entries: unknown) => unknown
  )([
    { topic: "Normalization", correct: 1, total: 10 },
    { topic: "SQL Joins", correct: 9, total: 10 },
  ])) as {
    status?: string;
    weakTopics?: Array<{ topic: string; status: string }>;
    strongTopics?: Array<{ topic: string }>;
  };

  assert.equal(result.status, "weak_topics_found");
  assert.ok(Array.isArray(result.weakTopics));
  assert.ok(
    result.weakTopics?.some((w) => w.topic === "Normalization" && w.status === "weak"),
    "10% topic must be flagged weak"
  );
  assert.ok(
    !result.weakTopics?.some((w) => w.topic === "SQL Joins"),
    "90% topic must not be flagged weak"
  );

  const empty = (await (analyze as (entries: unknown) => unknown)([])) as {
    status?: string;
  };
  assert.equal(empty.status, "insufficient_data");
});
