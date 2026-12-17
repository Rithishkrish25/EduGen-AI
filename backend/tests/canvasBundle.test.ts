import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildManifestCsv,
  buildSubmissionZipEntryName,
  csvField,
  dedupeZipEntryNames,
  isAnnouncementStatus,
  markPossibleDuplicates,
  normalizeCommentBody,
  onlineClassWindow,
  parseCalendarRange,
  reminderWindowFor,
  sanitizeZipSegment,
  sha256Hex,
  sortCalendarEvents,
  submissionsLookIdentical,
  CalendarEvent,
} from "../src/utils/canvasBundle";

/* ---------------- announcements / comments ---------------- */

test("isAnnouncementStatus accepts draft/published only", () => {
  assert.equal(isAnnouncementStatus("draft"), true);
  assert.equal(isAnnouncementStatus("published"), true);
  assert.equal(isAnnouncementStatus("closed"), false);
  assert.equal(isAnnouncementStatus(undefined), false);
});

test("normalizeCommentBody enforces 1-2000 trimmed chars", () => {
  assert.equal(normalizeCommentBody("  hello  "), "hello");
  assert.equal(normalizeCommentBody(""), null);
  assert.equal(normalizeCommentBody("   "), null);
  assert.equal(normalizeCommentBody("x".repeat(2000))?.length, 2000);
  assert.equal(normalizeCommentBody("x".repeat(2001)), null);
  assert.equal(normalizeCommentBody(42), null);
  assert.equal(normalizeCommentBody(undefined), null);
});

/* ---------------- duplicate detection ---------------- */

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

test("sha256Hex matches the known digest of 'abc'", () => {
  assert.equal(
    sha256Hex(Buffer.from("abc")),
    "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
  );
});

test("submissionsLookIdentical: equal hashes flag, different hashes do not", () => {
  const base = { fileName: "report.pdf", fileSize: 100 };
  assert.equal(
    submissionsLookIdentical(
      { ...base, studentId: "s1", fileHash: HASH_A },
      { ...base, studentId: "s2", fileHash: HASH_A }
    ),
    true
  );
  // Same name+size but proven-different content -> not a duplicate.
  assert.equal(
    submissionsLookIdentical(
      { ...base, studentId: "s1", fileHash: HASH_A },
      { ...base, studentId: "s2", fileHash: HASH_B }
    ),
    false
  );
  // Hash equality wins even when names differ (renamed copy).
  assert.equal(
    submissionsLookIdentical(
      { studentId: "s1", fileName: "a.pdf", fileSize: 100, fileHash: HASH_A },
      { studentId: "s2", fileName: "b.pdf", fileSize: 100, fileHash: HASH_A }
    ),
    true
  );
});

test("submissionsLookIdentical: null hash falls back to name+size", () => {
  const base = { fileName: "report.pdf", fileSize: 100 };
  assert.equal(
    submissionsLookIdentical(
      { ...base, studentId: "s1", fileHash: null },
      { ...base, studentId: "s2", fileHash: null }
    ),
    true
  );
  // One old row (null) vs one new row: fallback still applies.
  assert.equal(
    submissionsLookIdentical(
      { ...base, studentId: "s1", fileHash: null },
      { ...base, studentId: "s2", fileHash: HASH_A }
    ),
    true
  );
  assert.equal(
    submissionsLookIdentical(
      { ...base, studentId: "s1", fileHash: null },
      { fileName: "other.pdf", fileSize: 100, studentId: "s2", fileHash: null }
    ),
    false
  );
  assert.equal(
    submissionsLookIdentical(
      { ...base, studentId: "s1", fileHash: null },
      { fileName: "report.pdf", fileSize: 101, studentId: "s2", fileHash: null }
    ),
    false
  );
});

test("submissionsLookIdentical: same student is never a duplicate", () => {
  const entry = {
    studentId: "s1",
    fileName: "report.pdf",
    fileSize: 100,
    fileHash: HASH_A,
  };
  assert.equal(submissionsLookIdentical(entry, { ...entry }), false);
});

test("markPossibleDuplicates flags both sides, leaves unique files alone", () => {
  const flagged = markPossibleDuplicates([
    { studentId: "s1", fileName: "a.pdf", fileSize: 1, fileHash: HASH_A },
    { studentId: "s2", fileName: "b.pdf", fileSize: 1, fileHash: HASH_A },
    { studentId: "s3", fileName: "c.pdf", fileSize: 2, fileHash: HASH_B },
  ]);
  assert.deepEqual(
    flagged.map((entry) => entry.possibleDuplicate),
    [true, true, false]
  );
});

/* ---------------- ZIP naming + manifest ---------------- */

test("sanitizeZipSegment strips traversal and unsafe characters", () => {
  assert.equal(sanitizeZipSegment("../../etc/passwd"), "_.._etc_passwd");
  assert.equal(sanitizeZipSegment("a/b\\c:d*e?f"), "a_b_c_d_e_f");
  assert.equal(sanitizeZipSegment("  spaced   name.pdf "), "spaced name.pdf");
  assert.equal(sanitizeZipSegment(""), "file");
  assert.equal(sanitizeZipSegment("..."), "file");
});

test("buildSubmissionZipEntryName prefixes register number and name", () => {
  assert.equal(
    buildSubmissionZipEntryName({
      registerNumber: "953624243082",
      studentName: "Rithish Krishna A",
      fileName: "report.pdf",
    }),
    "953624243082_Rithish Krishna A_report.pdf"
  );
  assert.equal(
    buildSubmissionZipEntryName({
      registerNumber: null,
      studentName: "Meena",
      fileName: "slides.pptx",
    }),
    "Meena_slides.pptx"
  );
});

test("dedupeZipEntryNames suffixes collisions before the extension", () => {
  assert.deepEqual(
    dedupeZipEntryNames(["a_report.pdf", "b_report.pdf", "a_report.pdf", "x", "x"]),
    ["a_report.pdf", "b_report.pdf", "a_report (2).pdf", "x", "x (2)"]
  );
});

test("csvField quotes commas, quotes and newlines", () => {
  assert.equal(csvField("plain"), "plain");
  assert.equal(csvField("a,b"), '"a,b"');
  assert.equal(csvField('say "hi"'), '"say ""hi"""');
  assert.equal(csvField(null), "");
  assert.equal(csvField(42), "42");
  assert.equal(csvField(true), "true");
});

test("buildManifestCsv emits header + escaped rows", () => {
  const csv = buildManifestCsv([
    {
      zipEntryName: "1_Meena, K_report.pdf",
      registerNumber: "1",
      studentName: "Meena, K",
      email: "meena@example.com",
      fileName: "report.pdf",
      fileSize: 123,
      submittedAt: "2026-12-16T10:00:00.000Z",
      isLate: false,
      status: "submitted",
      marks: null,
      possibleDuplicate: true,
      includedInZip: true,
    },
  ]);
  const lines = csv.trimEnd().split("\r\n");
  assert.equal(lines.length, 2);
  assert.match(lines[0], /^zip_entry_name,register_number,/);
  assert.match(lines[1], /"Meena, K"/);
  assert.match(lines[1], /,true,true$/);
});

/* ---------------- calendar ---------------- */

test("parseCalendarRange defaults to current month +/- one month", () => {
  const range = parseCalendarRange(undefined, undefined, new Date("2026-12-16T12:00:00Z"));
  assert.ok(range);
  assert.equal(range.from.toISOString(), "2026-11-01T00:00:00.000Z");
  assert.equal(range.to.toISOString(), "2027-01-31T23:59:59.999Z");
});

test("parseCalendarRange honours explicit bounds, date-only to is inclusive", () => {
  const range = parseCalendarRange("2026-12-01", "2026-12-31");
  assert.ok(range);
  assert.equal(range.from.toISOString(), "2026-12-01T00:00:00.000Z");
  assert.equal(range.to.toISOString(), "2026-12-31T23:59:59.999Z");

  const instant = parseCalendarRange(
    "2026-12-01T00:00:00.000Z",
    "2026-12-15T00:00:00.000Z"
  );
  assert.equal(instant?.to.toISOString(), "2026-12-15T00:00:00.000Z");
});

test("parseCalendarRange rejects invalid, reversed and oversized ranges", () => {
  assert.equal(parseCalendarRange("not-a-date", undefined), null);
  assert.equal(parseCalendarRange(undefined, "2026-13-40"), null);
  assert.equal(parseCalendarRange("2026-12-31", "2026-12-01"), null);
  assert.equal(parseCalendarRange("2025-01-01", "2027-01-01"), null);
});

test("onlineClassWindow combines date+time at IST offset", () => {
  const window = onlineClassWindow("2026-12-20", "10:00:00", 60);
  assert.deepEqual(window, {
    startAt: "2026-12-20T04:30:00.000Z",
    endAt: "2026-12-20T05:30:00.000Z",
  });
  assert.equal(onlineClassWindow("20-12-2026", "10:00:00", 60), null);
  assert.equal(onlineClassWindow("2026-12-20", "ten", 60), null);
});

test("sortCalendarEvents orders by start, then end, then title", () => {
  const event = (partial: Partial<CalendarEvent>): CalendarEvent => ({
    id: "x",
    type: "assignment",
    title: "T",
    subjectCode: "CS",
    subjectName: "Subject",
    startAt: "2026-12-20T00:00:00.000Z",
    endAt: null,
    href: "",
    status: "",
    ...partial,
  });
  const sorted = sortCalendarEvents([
    event({ id: "late", startAt: "2026-12-21T00:00:00.000Z" }),
    event({ id: "b", title: "Beta" }),
    event({ id: "a", title: "Alpha" }),
    event({ id: "early", startAt: "2026-12-19T00:00:00.000Z" }),
  ]);
  assert.deepEqual(
    sorted.map((entry) => entry.id),
    ["early", "a", "b", "late"]
  );
});

/* ---------------- deadline reminders ---------------- */

test("reminderWindowFor: 24h window is (2h, 24h] remaining", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");
  const at = (hours: number) =>
    new Date(now.getTime() + hours * 60 * 60 * 1000);
  assert.equal(reminderWindowFor(at(24), now), 24);
  assert.equal(reminderWindowFor(at(12), now), 24);
  assert.equal(reminderWindowFor(at(2.5), now), 24);
  assert.equal(reminderWindowFor(at(24.01), now), null);
  assert.equal(reminderWindowFor(at(48), now), null);
});

test("reminderWindowFor: 2h window is (0, 2h] remaining", () => {
  const now = new Date("2026-12-16T12:00:00.000Z");
  const at = (hours: number) =>
    new Date(now.getTime() + hours * 60 * 60 * 1000);
  assert.equal(reminderWindowFor(at(2), now), 2);
  assert.equal(reminderWindowFor(at(0.5), now), 2);
  assert.equal(reminderWindowFor(at(0), now), null);
  assert.equal(reminderWindowFor(at(-1), now), null);
});

test("reminderWindowFor accepts ISO strings and rejects garbage", () => {
  assert.equal(
    reminderWindowFor("2026-12-17T12:00:00.000Z", "2026-12-16T12:00:00.000Z"),
    24
  );
  assert.equal(reminderWindowFor("not-a-date", new Date()), null);
});
