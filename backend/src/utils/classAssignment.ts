/**
 * Pure helpers for Canvas-style class assignments.
 *
 * No DB / env / filesystem access here so these can be unit-tested
 * directly (backend/tests/classAssignment.test.ts) and reused by the
 * service, controller and upload validation.
 */

export type AllowedFileType = "pdf" | "ppt" | "image";
export type ClassAssignmentStatus = "draft" | "published";
export type SubmissionStatus = "submitted" | "graded" | "returned";

/** Derived per-student status returned to the student list endpoint. */
export type DerivedStudentStatus =
  | "pending" // published, deadline not passed, not submitted yet
  | "missing" // deadline passed, never submitted
  | "submitted" // submitted on time, awaiting grade
  | "late" // submitted after deadline (allowLate), awaiting grade
  | "graded" // marks given, no feedback
  | "returned"; // marks + feedback given

export const ALLOWED_FILE_TYPES: AllowedFileType[] = ["pdf", "ppt", "image"];

/** 20 MB hard cap for one submission file. */
export const MAX_SUBMISSION_FILE_SIZE_BYTES = 20 * 1024 * 1024;

interface FileTypeRule {
  extensions: string[];
  mimeTypes: string[];
}

/**
 * Extension AND mime must both match the same category — a renamed
 * file (e.g. "notes.pdf" sent as image/png) is rejected.
 */
export const FILE_TYPE_RULES: Record<AllowedFileType, FileTypeRule> = {
  pdf: {
    extensions: [".pdf"],
    mimeTypes: ["application/pdf"],
  },
  ppt: {
    extensions: [".ppt", ".pptx"],
    mimeTypes: [
      "application/vnd.ms-powerpoint",
      "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ],
  },
  image: {
    extensions: [".jpg", ".jpeg", ".png", ".webp"],
    mimeTypes: ["image/jpeg", "image/jpg", "image/png", "image/webp"],
  },
};

export function getFileExtension(fileName: string): string {
  const index = fileName.lastIndexOf(".");
  return index === -1 ? "" : fileName.slice(index).toLowerCase();
}

function normalizeMimeType(mimeType: string): string {
  return mimeType.split(";")[0].trim().toLowerCase();
}

/**
 * Detect which allowed category a file belongs to, or null when the
 * extension/mime pair is unsupported or mismatched.
 */
export function detectSubmissionFileType(
  fileName: string,
  mimeType: string
): AllowedFileType | null {
  if (!fileName || !mimeType) return null;
  const extension = getFileExtension(fileName);
  const mime = normalizeMimeType(mimeType);
  for (const type of ALLOWED_FILE_TYPES) {
    const rule = FILE_TYPE_RULES[type];
    if (rule.extensions.includes(extension) && rule.mimeTypes.includes(mime)) {
      return type;
    }
  }
  return null;
}

export interface SubmissionFileCheck {
  ok: boolean;
  fileType: AllowedFileType | null;
  error: string | null;
}

/** Validate size + type against the assignment's allowedTypes. */
export function validateSubmissionFile(input: {
  fileName: string;
  mimeType: string;
  fileSize: number;
  allowedTypes: AllowedFileType[];
}): SubmissionFileCheck {
  if (!Number.isFinite(input.fileSize) || input.fileSize <= 0) {
    return { ok: false, fileType: null, error: "The uploaded file is empty" };
  }
  if (input.fileSize > MAX_SUBMISSION_FILE_SIZE_BYTES) {
    return {
      ok: false,
      fileType: null,
      error: "File exceeds the maximum allowed size of 20MB",
    };
  }
  const fileType = detectSubmissionFileType(input.fileName, input.mimeType);
  if (!fileType) {
    return {
      ok: false,
      fileType: null,
      error:
        "Unsupported file type. Allowed: PDF, PPT/PPTX, or image (JPG, JPEG, PNG, WEBP)",
    };
  }
  if (!input.allowedTypes.includes(fileType)) {
    return {
      ok: false,
      fileType,
      error: `This assignment only accepts: ${input.allowedTypes.join(", ")}`,
    };
  }
  return { ok: true, fileType, error: null };
}

/**
 * Normalize an allowedTypes payload: non-empty array, every entry a
 * known type, duplicates removed (order preserved). Null = invalid.
 */
export function normalizeAllowedTypes(
  value: unknown
): AllowedFileType[] | null {
  if (!Array.isArray(value) || value.length === 0) return null;
  const result: AllowedFileType[] = [];
  for (const entry of value) {
    if (
      typeof entry !== "string" ||
      !ALLOWED_FILE_TYPES.includes(entry as AllowedFileType)
    ) {
      return null;
    }
    const type = entry as AllowedFileType;
    if (!result.includes(type)) result.push(type);
  }
  return result.length > 0 ? result : null;
}

export function isClassAssignmentStatus(
  value: unknown
): value is ClassAssignmentStatus {
  return value === "draft" || value === "published";
}

/** True when submitted strictly after the deadline. */
export function isLateSubmission(
  deadline: Date | string,
  submittedAt: Date | string
): boolean {
  return new Date(submittedAt).getTime() > new Date(deadline).getTime();
}

export interface SubmissionTimingCheck {
  allowed: boolean;
  isLate: boolean;
  error: string | null;
}

/**
 * Deadline gate: on time always allowed; after the deadline only
 * when the assignment allows late submissions (flagged isLate).
 */
export function evaluateSubmissionTiming(input: {
  deadline: Date | string;
  now: Date | string;
  allowLate: boolean;
}): SubmissionTimingCheck {
  const isLate = isLateSubmission(input.deadline, input.now);
  if (isLate && !input.allowLate) {
    return {
      allowed: false,
      isLate,
      error: "The deadline for this assignment has passed",
    };
  }
  return { allowed: true, isLate, error: null };
}

/** Grade must be a finite number between 0 and maxMarks (inclusive). */
export function validateGrade(
  marks: unknown,
  maxMarks: number
): { ok: boolean; error: string | null } {
  if (typeof marks !== "number" || !Number.isFinite(marks)) {
    return { ok: false, error: "marks must be a number" };
  }
  if (marks < 0) {
    return { ok: false, error: "marks cannot be negative" };
  }
  if (marks > maxMarks) {
    return { ok: false, error: `marks cannot exceed maxMarks (${maxMarks})` };
  }
  return { ok: true, error: null };
}

/**
 * Status after grading: feedback present -> "returned" (Canvas-style
 * returned to student), marks only -> "graded".
 */
export function gradedStatusFor(feedback: string | null | undefined): SubmissionStatus {
  return feedback && feedback.trim() ? "returned" : "graded";
}

export function deriveStudentAssignmentStatus(input: {
  deadline: Date | string;
  now: Date | string;
  mySubmission: { status: SubmissionStatus; isLate: boolean } | null;
}): DerivedStudentStatus {
  const submission = input.mySubmission;
  if (submission) {
    if (submission.status === "graded") return "graded";
    if (submission.status === "returned") return "returned";
    return submission.isLate ? "late" : "submitted";
  }
  return isLateSubmission(input.deadline, input.now) ? "missing" : "pending";
}
