import { test } from "node:test";
import assert from "node:assert/strict";
import {
  MAX_SUBMISSION_FILE_SIZE_BYTES,
  deriveStudentAssignmentStatus,
  detectSubmissionFileType,
  evaluateSubmissionTiming,
  gradedStatusFor,
  isLateSubmission,
  normalizeAllowedTypes,
  validateGrade,
  validateSubmissionFile,
} from "../src/utils/classAssignment";

const DEADLINE = "2026-12-20T23:59:00.000Z";

test("detectSubmissionFileType accepts pdf/ppt/pptx/images with matching mime", () => {
  assert.equal(detectSubmissionFileType("report.pdf", "application/pdf"), "pdf");
  assert.equal(
    detectSubmissionFileType("slides.ppt", "application/vnd.ms-powerpoint"),
    "ppt"
  );
  assert.equal(
    detectSubmissionFileType(
      "slides.PPTX",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation"
    ),
    "ppt"
  );
  assert.equal(detectSubmissionFileType("photo.jpg", "image/jpeg"), "image");
  assert.equal(detectSubmissionFileType("photo.jpeg", "image/jpeg"), "image");
  assert.equal(detectSubmissionFileType("scan.png", "image/png"), "image");
  assert.equal(detectSubmissionFileType("scan.webp", "image/webp"), "image");
});

test("detectSubmissionFileType rejects mismatched ext/mime and unsupported types", () => {
  // Renamed file: extension says pdf, mime says image.
  assert.equal(detectSubmissionFileType("report.pdf", "image/png"), null);
  assert.equal(detectSubmissionFileType("photo.png", "application/pdf"), null);
  assert.equal(
    detectSubmissionFileType(
      "doc.docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    ),
    null
  );
  assert.equal(detectSubmissionFileType("archive.zip", "application/zip"), null);
  assert.equal(detectSubmissionFileType("noextension", "application/pdf"), null);
  assert.equal(detectSubmissionFileType("", "application/pdf"), null);
});

test("validateSubmissionFile enforces allowedTypes", () => {
  const ok = validateSubmissionFile({
    fileName: "report.pdf",
    mimeType: "application/pdf",
    fileSize: 1024,
    allowedTypes: ["pdf", "image"],
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.fileType, "pdf");

  const wrong = validateSubmissionFile({
    fileName: "slides.pptx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    fileSize: 1024,
    allowedTypes: ["pdf"],
  });
  assert.equal(wrong.ok, false);
  assert.match(wrong.error ?? "", /only accepts: pdf/);
});

test("validateSubmissionFile enforces empty + 20MB cap", () => {
  const base = {
    fileName: "report.pdf",
    mimeType: "application/pdf",
    allowedTypes: ["pdf" as const],
  };
  assert.equal(validateSubmissionFile({ ...base, fileSize: 0 }).ok, false);
  assert.equal(
    validateSubmissionFile({ ...base, fileSize: MAX_SUBMISSION_FILE_SIZE_BYTES }).ok,
    true
  );
  const tooBig = validateSubmissionFile({
    ...base,
    fileSize: MAX_SUBMISSION_FILE_SIZE_BYTES + 1,
  });
  assert.equal(tooBig.ok, false);
  assert.match(tooBig.error ?? "", /20MB/);
});

test("normalizeAllowedTypes validates, dedupes, rejects junk", () => {
  assert.deepEqual(normalizeAllowedTypes(["pdf", "image", "pdf"]), [
    "pdf",
    "image",
  ]);
  assert.deepEqual(normalizeAllowedTypes(["ppt"]), ["ppt"]);
  assert.equal(normalizeAllowedTypes([]), null);
  assert.equal(normalizeAllowedTypes(["docx"]), null);
  assert.equal(normalizeAllowedTypes("pdf"), null);
  assert.equal(normalizeAllowedTypes(undefined), null);
  assert.equal(normalizeAllowedTypes([42]), null);
});

test("isLateSubmission: strictly after deadline is late", () => {
  assert.equal(isLateSubmission(DEADLINE, "2026-12-20T10:00:00.000Z"), false);
  assert.equal(isLateSubmission(DEADLINE, DEADLINE), false);
  assert.equal(isLateSubmission(DEADLINE, "2026-12-21T00:00:01.000Z"), true);
});

test("evaluateSubmissionTiming: deadline gate with allowLate", () => {
  const onTime = evaluateSubmissionTiming({
    deadline: DEADLINE,
    now: "2026-12-19T10:00:00.000Z",
    allowLate: false,
  });
  assert.deepEqual(onTime, { allowed: true, isLate: false, error: null });

  const lateBlocked = evaluateSubmissionTiming({
    deadline: DEADLINE,
    now: "2026-12-22T10:00:00.000Z",
    allowLate: false,
  });
  assert.equal(lateBlocked.allowed, false);
  assert.equal(lateBlocked.isLate, true);
  assert.match(lateBlocked.error ?? "", /deadline/);

  const lateAllowed = evaluateSubmissionTiming({
    deadline: DEADLINE,
    now: "2026-12-22T10:00:00.000Z",
    allowLate: true,
  });
  assert.deepEqual(lateAllowed, { allowed: true, isLate: true, error: null });
});

test("validateGrade bounds marks by 0..maxMarks", () => {
  assert.equal(validateGrade(0, 100).ok, true);
  assert.equal(validateGrade(100, 100).ok, true);
  assert.equal(validateGrade(85.5, 100).ok, true);
  assert.equal(validateGrade(-1, 100).ok, false);
  assert.equal(validateGrade(101, 100).ok, false);
  assert.equal(validateGrade("85", 100).ok, false);
  assert.equal(validateGrade(Number.NaN, 100).ok, false);
  assert.equal(validateGrade(undefined, 100).ok, false);
});

test("gradedStatusFor: feedback -> returned, marks only -> graded", () => {
  assert.equal(gradedStatusFor("Good work"), "returned");
  assert.equal(gradedStatusFor(""), "graded");
  assert.equal(gradedStatusFor("   "), "graded");
  assert.equal(gradedStatusFor(null), "graded");
  assert.equal(gradedStatusFor(undefined), "graded");
});

test("deriveStudentAssignmentStatus covers pending/missing/submitted/late/graded/returned", () => {
  const before = "2026-12-19T10:00:00.000Z";
  const after = "2026-12-22T10:00:00.000Z";
  assert.equal(
    deriveStudentAssignmentStatus({ deadline: DEADLINE, now: before, mySubmission: null }),
    "pending"
  );
  assert.equal(
    deriveStudentAssignmentStatus({ deadline: DEADLINE, now: after, mySubmission: null }),
    "missing"
  );
  assert.equal(
    deriveStudentAssignmentStatus({
      deadline: DEADLINE,
      now: after,
      mySubmission: { status: "submitted", isLate: false },
    }),
    "submitted"
  );
  assert.equal(
    deriveStudentAssignmentStatus({
      deadline: DEADLINE,
      now: after,
      mySubmission: { status: "submitted", isLate: true },
    }),
    "late"
  );
  assert.equal(
    deriveStudentAssignmentStatus({
      deadline: DEADLINE,
      now: after,
      mySubmission: { status: "graded", isLate: true },
    }),
    "graded"
  );
  assert.equal(
    deriveStudentAssignmentStatus({
      deadline: DEADLINE,
      now: after,
      mySubmission: { status: "returned", isLate: false },
    }),
    "returned"
  );
});
