import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { formatDate, formatDateTime, formatFileSize, formatPercentage, localDateKey } from "../lib/format.ts";

test("formatDate handles valid, empty and invalid input", () => {
  assert.match(formatDate("2026-12-16T09:00:00.000Z"), /16 Dec 2026|17 Dec 2026/);
  assert.equal(formatDate(null), "-");
  assert.equal(formatDate(undefined), "-");
  assert.equal(formatDate(""), "-");
  assert.equal(formatDate("not-a-date"), "-");
});

test("formatDateTime includes date and time, dash for empty", () => {
  const out = formatDateTime("2026-12-16T09:30:00.000Z");
  assert.match(out, /Dec 2026, \d{2}:\d{2}/);
  assert.equal(formatDateTime(null), "-");
});

test("formatFileSize scales B -> KB -> MB", () => {
  assert.equal(formatFileSize(0), "0 B");
  assert.equal(formatFileSize(512), "512 B");
  assert.equal(formatFileSize(1024), "1.0 KB");
  assert.equal(formatFileSize(1536), "1.5 KB");
  assert.equal(formatFileSize(1024 * 1024), "1.0 MB");
  assert.equal(formatFileSize(5 * 1024 * 1024), "5.0 MB");
});

test("formatPercentage rounds to whole percent", () => {
  assert.equal(formatPercentage(0), "0%");
  assert.equal(formatPercentage(82.4), "82%");
  assert.equal(formatPercentage(82.6), "83%");
  assert.equal(formatPercentage(100), "100%");
});

test("formatDate treats date-only strings as local calendar dates", () => {
  assert.equal(formatDate("2026-12-16"), "16 Dec 2026");
  assert.equal(formatDate("2026-02-31"), "-");
  assert.equal(formatDate("2026-13-01"), "-");
});

test("formatFileSize / formatPercentage guard invalid numbers", () => {
  assert.equal(formatFileSize(-5), "-");
  assert.equal(formatFileSize(Number.NaN), "-");
  assert.equal(formatFileSize(2 * 1024 * 1024 * 1024), "2.0 GB");
  assert.equal(formatPercentage(Number.NaN), "-");
});

test("localDateKey uses local calendar fields", () => {
  assert.equal(localDateKey(new Date(2026, 11, 16, 23, 59)), "2026-12-16");
  assert.equal(localDateKey(new Date(2026, 0, 5)), "2026-01-05");
});
