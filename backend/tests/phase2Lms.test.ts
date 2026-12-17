import { test } from "node:test";
import assert from "node:assert/strict";
import {
  attendancePercentage,
  classAveragePercentage,
  gpaFromPercentage,
  gradeTotals,
  isValidDateOnlyString,
  normalizeRubric,
  normalizeRubricScores,
  summarizeAttendance,
  validateAttendanceRecords,
  validateResourceFile,
  validateResourceLink,
  validateRubric,
  validateRubricScores,
} from "../src/utils/phase2Lms";
import { MAX_SUBMISSION_FILE_SIZE_BYTES } from "../src/utils/classAssignment";

const STUDENT = "11111111-1111-4111-8111-111111111111";
const STUDENT2 = "22222222-2222-4222-8222-222222222222";

/* Attendance */

test("attendancePercentage counts present + late as attended, 1 decimal", () => {
  assert.equal(attendancePercentage({ present: 8, late: 1, total: 10 }), 90);
  assert.equal(attendancePercentage({ present: 2, late: 0, total: 3 }), 66.7);
  assert.equal(attendancePercentage({ present: 0, late: 0, total: 5 }), 0);
  assert.equal(attendancePercentage({ present: 0, late: 0, total: 0 }), 0);
});

test("summarizeAttendance counts marked vs roster total", () => {
  assert.deepEqual(
    summarizeAttendance(["present", "absent", "late", null, "present"]),
    { present: 2, absent: 1, late: 1, total: 5, marked: 4 }
  );
  assert.deepEqual(summarizeAttendance([]), {
    present: 0,
    absent: 0,
    late: 0,
    total: 0,
    marked: 0,
  });
});

test("isValidDateOnlyString accepts real dates only", () => {
  assert.equal(isValidDateOnlyString("2026-12-16"), true);
  assert.equal(isValidDateOnlyString("2024-02-29"), true);
  assert.equal(isValidDateOnlyString("2026-02-29"), false);
  assert.equal(isValidDateOnlyString("2026-13-01"), false);
  assert.equal(isValidDateOnlyString("16-12-2026"), false);
  assert.equal(isValidDateOnlyString("2026-12-16T00:00:00Z"), false);
  assert.equal(isValidDateOnlyString(undefined), false);
});

test("validateAttendanceRecords accepts a valid roster payload", () => {
  const check = validateAttendanceRecords([
    { studentId: STUDENT, status: "present" },
    { studentId: STUDENT2, status: "late" },
  ]);
  assert.equal(check.ok, true);
  assert.equal(check.records.length, 2);
});

test("validateAttendanceRecords rejects bad shape/status/duplicates", () => {
  assert.equal(validateAttendanceRecords([]).ok, false);
  assert.equal(validateAttendanceRecords("nope").ok, false);
  assert.equal(
    validateAttendanceRecords([{ studentId: "x", status: "present" }]).ok,
    false
  );
  assert.equal(
    validateAttendanceRecords([{ studentId: STUDENT, status: "holiday" }]).ok,
    false
  );
  assert.equal(
    validateAttendanceRecords([
      { studentId: STUDENT, status: "present" },
      { studentId: STUDENT, status: "absent" },
    ]).ok,
    false
  );
});

/* Gradebook */

test("gradeTotals sums graded items, percentage 1 decimal", () => {
  assert.deepEqual(
    gradeTotals([
      { marks: 18, maxMarks: 20 },
      { marks: 7.5, maxMarks: 10 },
    ]),
    { total: 25.5, maxTotal: 30, percentage: 85 }
  );
  assert.deepEqual(gradeTotals([]), {
    total: 0,
    maxTotal: 0,
    percentage: 0,
  });
  assert.equal(gradeTotals([{ marks: 1, maxMarks: 3 }]).percentage, 33.3);
});

test("gpaFromPercentage is min(10, percentage/10) at 2 decimals", () => {
  assert.equal(gpaFromPercentage(85), 8.5);
  assert.equal(gpaFromPercentage(100), 10);
  assert.equal(gpaFromPercentage(105), 10);
  assert.equal(gpaFromPercentage(66.7), 6.67);
  assert.equal(gpaFromPercentage(0), 0);
});

test("classAveragePercentage averages only students with graded work", () => {
  assert.equal(
    classAveragePercentage([
      { percentage: 80, maxTotal: 20 },
      { percentage: 60, maxTotal: 20 },
      { percentage: 0, maxTotal: 0 },
    ]),
    70
  );
  assert.equal(classAveragePercentage([]), 0);
  assert.equal(
    classAveragePercentage([{ percentage: 0, maxTotal: 0 }]),
    0
  );
});

/* Rubrics */

test("validateRubric accepts criteria summing to maxMarks, generates ids", () => {
  const check = validateRubric(
    [
      { criterion: "Content", points: 10 },
      { criterion: "Presentation", points: 5 },
    ],
    15
  );
  assert.equal(check.ok, true);
  assert.equal(check.rubric.length, 2);
  assert.ok(check.rubric.every((item) => item.id.length > 0));
  assert.notEqual(check.rubric[0].id, check.rubric[1].id);
});

test("validateRubric keeps provided ids and trims names", () => {
  const check = validateRubric(
    [{ id: "c1", criterion: "  Content  ", points: 10 }],
    10
  );
  assert.equal(check.ok, true);
  assert.deepEqual(check.rubric, [
    { id: "c1", criterion: "Content", points: 10 },
  ]);
});

test("validateRubric rejects wrong sum / empty / bad points", () => {
  const wrongSum = validateRubric([{ criterion: "Content", points: 10 }], 15);
  assert.equal(wrongSum.ok, false);
  assert.match(wrongSum.error as string, /sum to maxMarks \(15\)/);
  assert.equal(validateRubric([], 10).ok, false);
  assert.equal(validateRubric(null, 10).ok, false);
  assert.equal(
    validateRubric([{ criterion: "  ", points: 10 }], 10).ok,
    false
  );
  assert.equal(
    validateRubric([{ criterion: "Content", points: 0 }], 10).ok,
    false
  );
  assert.equal(
    validateRubric([{ criterion: "Content", points: -5 }], 10).ok,
    false
  );
  assert.equal(
    validateRubric(
      [
        { id: "c1", criterion: "A", points: 5 },
        { id: "c1", criterion: "B", points: 5 },
      ],
      10
    ).ok,
    false
  );
});

test("validateRubricScores sums scores matched by id or criterion name", () => {
  const rubric = [
    { id: "c1", criterion: "Content", points: 10 },
    { id: "c2", criterion: "Presentation", points: 5 },
  ];
  const byId = validateRubricScores(
    [
      { criterionId: "c2", score: 4 },
      { criterionId: "c1", score: 8.5 },
    ],
    rubric
  );
  assert.equal(byId.ok, true);
  assert.equal(byId.total, 12.5);
  // Normalized back into rubric order with names/points filled in.
  assert.deepEqual(byId.scores, [
    { criterionId: "c1", criterion: "Content", score: 8.5, points: 10 },
    { criterionId: "c2", criterion: "Presentation", score: 4, points: 5 },
  ]);

  const byName = validateRubricScores(
    [
      { criterion: "Content", score: 10 },
      { criterion: "Presentation", score: 0 },
    ],
    rubric
  );
  assert.equal(byName.ok, true);
  assert.equal(byName.total, 10);
});

test("validateRubricScores rejects out-of-range / missing / unknown / duplicate", () => {
  const rubric = [
    { id: "c1", criterion: "Content", points: 10 },
    { id: "c2", criterion: "Presentation", points: 5 },
  ];
  assert.equal(
    validateRubricScores(
      [
        { criterionId: "c1", score: 11 },
        { criterionId: "c2", score: 5 },
      ],
      rubric
    ).ok,
    false
  );
  assert.equal(
    validateRubricScores(
      [
        { criterionId: "c1", score: -1 },
        { criterionId: "c2", score: 5 },
      ],
      rubric
    ).ok,
    false
  );
  const missing = validateRubricScores(
    [{ criterionId: "c1", score: 5 }],
    rubric
  );
  assert.equal(missing.ok, false);
  assert.match(missing.error as string, /Presentation/);
  assert.equal(
    validateRubricScores(
      [
        { criterionId: "nope", score: 5 },
        { criterionId: "c1", score: 5 },
        { criterionId: "c2", score: 5 },
      ],
      rubric
    ).ok,
    false
  );
  assert.equal(
    validateRubricScores(
      [
        { criterionId: "c1", score: 5 },
        { criterionId: "c1", score: 5 },
        { criterionId: "c2", score: 5 },
      ],
      rubric
    ).ok,
    false
  );
  assert.equal(validateRubricScores([], rubric).ok, false);
});

test("normalizeRubric / normalizeRubricScores tolerate null and JSON strings", () => {
  assert.deepEqual(normalizeRubric(null), []);
  assert.deepEqual(normalizeRubric("not json"), []);
  assert.deepEqual(
    normalizeRubric('[{"id":"c1","criterion":"Content","points":10}]'),
    [{ id: "c1", criterion: "Content", points: 10 }]
  );
  assert.deepEqual(normalizeRubricScores(null), []);
  assert.deepEqual(
    normalizeRubricScores([
      { criterionId: "c1", criterion: "Content", score: 8, points: 10 },
      { bogus: true },
    ]),
    [{ criterionId: "c1", criterion: "Content", score: 8, points: 10 }]
  );
});

/* Resources */

test("validateResourceFile reuses pdf/ppt/image + 20MB rules", () => {
  assert.deepEqual(
    validateResourceFile({
      fileName: "notes.pdf",
      mimeType: "application/pdf",
      fileSize: 1024,
    }),
    { ok: true, resourceType: "pdf", error: null }
  );
  assert.equal(
    validateResourceFile({
      fileName: "slides.pptx",
      mimeType:
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      fileSize: 1024,
    }).resourceType,
    "ppt"
  );
  assert.equal(
    validateResourceFile({
      fileName: "diagram.png",
      mimeType: "image/png",
      fileSize: 1024,
    }).resourceType,
    "image"
  );
  // Renamed / unsupported / oversize are rejected.
  assert.equal(
    validateResourceFile({
      fileName: "notes.pdf",
      mimeType: "image/png",
      fileSize: 1024,
    }).ok,
    false
  );
  assert.equal(
    validateResourceFile({
      fileName: "archive.zip",
      mimeType: "application/zip",
      fileSize: 1024,
    }).ok,
    false
  );
  assert.equal(
    validateResourceFile({
      fileName: "big.pdf",
      mimeType: "application/pdf",
      fileSize: MAX_SUBMISSION_FILE_SIZE_BYTES + 1,
    }).ok,
    false
  );
});

test("validateResourceLink requires an absolute http(s) URL", () => {
  assert.deepEqual(validateResourceLink(" https://example.com/notes "), {
    ok: true,
    url: "https://example.com/notes",
    error: null,
  });
  assert.equal(validateResourceLink("http://example.com").ok, true);
  assert.equal(validateResourceLink("example.com/notes").ok, false);
  assert.equal(validateResourceLink("ftp://example.com").ok, false);
  assert.equal(validateResourceLink("javascript:alert(1)").ok, false);
  assert.equal(validateResourceLink("").ok, false);
  assert.equal(validateResourceLink(undefined).ok, false);
});
