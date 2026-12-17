import { test } from "node:test";
import assert from "node:assert/strict";
import { parsePagination, buildPaginatedResult } from "../src/utils/pagination";
import { cosineSimilarity } from "../src/utils/similarity";
import {
  BLOOM_LEVELS,
  BLOOM_NAMES,
  buildBloomLevelInstruction,
} from "../src/utils/bloomTaxonomy";

test("parsePagination defaults and clamps", () => {
  assert.deepEqual(parsePagination({}), { page: 1, limit: 20, offset: 0 });
  assert.deepEqual(parsePagination({ page: "3", limit: "10" }), {
    page: 3,
    limit: 10,
    offset: 20,
  });
  assert.equal(parsePagination({ limit: "500" }).limit, 100); // max cap
  assert.equal(parsePagination({ page: "-2" }).page, 1);
  assert.equal(parsePagination({ page: "abc", limit: "xyz" }).page, 1);
  assert.equal(parsePagination({ limit: "0" }).limit, 20);
});

test("buildPaginatedResult computes totalPages (min 1)", () => {
  const r = buildPaginatedResult([1, 2], 45, { page: 2, limit: 20, offset: 20 });
  assert.equal(r.totalPages, 3);
  assert.equal(r.total, 45);
  assert.equal(buildPaginatedResult([], 0, { page: 1, limit: 20, offset: 0 }).totalPages, 1);
});

test("cosineSimilarity: identical=1, orthogonal=0, opposite=-1, degenerate=0", () => {
  assert.ok(Math.abs(cosineSimilarity([1, 2, 3], [1, 2, 3]) - 1) < 1e-9);
  assert.equal(cosineSimilarity([1, 0], [0, 1]), 0);
  assert.ok(Math.abs(cosineSimilarity([1, 0], [-1, 0]) + 1) < 1e-9);
  assert.equal(cosineSimilarity([], []), 0);
  assert.equal(cosineSimilarity([1, 2], [1]), 0);
  assert.equal(cosineSimilarity([0, 0], [1, 1]), 0);
});

test("bloom taxonomy levels and instruction text", () => {
  assert.deepEqual(BLOOM_LEVELS, ["L1", "L2", "L3", "L4", "L5", "L6"]);
  assert.equal(BLOOM_NAMES.L1, "Remember");
  assert.equal(BLOOM_NAMES.L6, "Create");
  const text = buildBloomLevelInstruction("L4");
  assert.match(text, /L4 \(Analyze\)/);
});
