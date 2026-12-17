/**
 * Pure helpers for the Phase-2 LMS bundle (database/025_phase2_lms.sql):
 * attendance, gradebook, subject resources, discussions and rubrics.
 *
 * No DB / env / filesystem access here so these can be unit-tested
 * directly (backend/tests/phase2Lms.test.ts) and reused by the
 * service + controller. Resource file validation reuses the class
 * assignment file rules (pdf/ppt/image, 20 MB).
 */

import crypto from "crypto";
import {
  ALLOWED_FILE_TYPES,
  AllowedFileType,
  validateSubmissionFile,
} from "./classAssignment";

/* ------------------------------------------------------------------ */
/* Rounding                                                            */
/* ------------------------------------------------------------------ */

export function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/* ------------------------------------------------------------------ */
/* Attendance                                                          */
/* ------------------------------------------------------------------ */

export type AttendanceStatus = "present" | "absent" | "late";

export const ATTENDANCE_STATUSES: AttendanceStatus[] = [
  "present",
  "absent",
  "late",
];

export function isAttendanceStatus(
  value: unknown
): value is AttendanceStatus {
  return (
    value === "present" || value === "absent" || value === "late"
  );
}

/** Strict YYYY-MM-DD that is also a real calendar date. */
export function isValidDateOnlyString(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const [year, month, day] = value.split("-").map(Number);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

export interface AttendanceCounts {
  present: number;
  absent: number;
  late: number;
  total: number;
}

/**
 * Attendance percentage, 1 decimal. Decision: `present` and `late`
 * both count as attended (late = attended, just not on time), so
 * percentage = (present + late) / total * 100. No records -> 0.
 */
export function attendancePercentage(counts: {
  present: number;
  late: number;
  total: number;
}): number {
  if (!counts.total || counts.total <= 0) return 0;
  return round1(((counts.present + counts.late) / counts.total) * 100);
}

export function summarizeAttendance(
  statuses: Array<AttendanceStatus | null>
): AttendanceCounts & { marked: number } {
  const counts = { present: 0, absent: 0, late: 0 };
  for (const status of statuses) {
    if (status) counts[status] += 1;
  }
  return {
    ...counts,
    total: statuses.length,
    marked: counts.present + counts.absent + counts.late,
  };
}

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface AttendanceRecordInput {
  studentId: string;
  status: AttendanceStatus;
}

/** Validate a POST /attendance `records` payload (shape only). */
export function validateAttendanceRecords(value: unknown): {
  ok: boolean;
  records: AttendanceRecordInput[];
  error: string | null;
} {
  if (!Array.isArray(value) || value.length === 0) {
    return {
      ok: false,
      records: [],
      error: "records must be a non-empty array",
    };
  }
  if (value.length > 1000) {
    return {
      ok: false,
      records: [],
      error: "records must contain at most 1000 entries",
    };
  }
  const seen = new Set<string>();
  const records: AttendanceRecordInput[] = [];
  for (const entry of value) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, records: [], error: "each record must be an object" };
    }
    const { studentId, status } = entry as Record<string, unknown>;
    if (typeof studentId !== "string" || !UUID_REGEX.test(studentId)) {
      return { ok: false, records: [], error: "each record needs a valid studentId" };
    }
    if (!isAttendanceStatus(status)) {
      return {
        ok: false,
        records: [],
        error: "each record status must be present, absent or late",
      };
    }
    if (seen.has(studentId)) {
      return {
        ok: false,
        records: [],
        error: "records contains a duplicate studentId",
      };
    }
    seen.add(studentId);
    records.push({ studentId, status });
  }
  return { ok: true, records, error: null };
}

/* ------------------------------------------------------------------ */
/* Gradebook                                                           */
/* ------------------------------------------------------------------ */

export interface GradeTotals {
  total: number;
  maxTotal: number;
  percentage: number;
}

/**
 * Totals over GRADED items only: callers pass only items that have a
 * score, so ungraded work never drags the percentage down.
 * Percentage is 1 decimal; no graded items -> 0.
 */
export function gradeTotals(
  items: Array<{ marks: number; maxMarks: number }>
): GradeTotals {
  const total = round2(items.reduce((sum, item) => sum + item.marks, 0));
  const maxTotal = round2(
    items.reduce((sum, item) => sum + item.maxMarks, 0)
  );
  return {
    total,
    maxTotal,
    percentage: maxTotal > 0 ? round1((total / maxTotal) * 100) : 0,
  };
}

/** GPA on a 10-point scale: min(10, percentage / 10), 2 decimals. */
export function gpaFromPercentage(percentage: number): number {
  if (!Number.isFinite(percentage) || percentage <= 0) return 0;
  return round2(Math.min(10, percentage / 10));
}

/**
 * Class average = mean of per-student percentages (students with at
 * least one graded item), 1 decimal. Nobody graded -> 0.
 */
export function classAveragePercentage(
  rows: Array<{ percentage: number; maxTotal: number }>
): number {
  const graded = rows.filter((row) => row.maxTotal > 0);
  if (graded.length === 0) return 0;
  return round1(
    graded.reduce((sum, row) => sum + row.percentage, 0) / graded.length
  );
}

/* ------------------------------------------------------------------ */
/* Rubrics                                                             */
/* ------------------------------------------------------------------ */

export interface RubricCriterion {
  id: string;
  criterion: string;
  points: number;
}

export interface RubricScore {
  criterionId: string;
  criterion: string;
  score: number;
  points: number;
}

const EPSILON = 1e-9;

/**
 * Validate a rubric payload against maxMarks. Rules: non-empty array,
 * every criterion a non-empty string (<= 255 chars), points a finite
 * number > 0, and the points must sum EXACTLY to maxMarks. Missing
 * criterion ids are generated; provided ids are kept (so updates can
 * preserve them) but must be unique.
 */
export function validateRubric(
  value: unknown,
  maxMarks: number
): { ok: boolean; rubric: RubricCriterion[]; error: string | null } {
  if (!Array.isArray(value) || value.length === 0) {
    return { ok: false, rubric: [], error: "rubric must be a non-empty array" };
  }
  if (value.length > 50) {
    return {
      ok: false,
      rubric: [],
      error: "rubric must contain at most 50 criteria",
    };
  }
  const rubric: RubricCriterion[] = [];
  const seenIds = new Set<string>();
  for (const entry of value) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, rubric: [], error: "each rubric criterion must be an object" };
    }
    const raw = entry as Record<string, unknown>;
    if (typeof raw.criterion !== "string" || !raw.criterion.trim()) {
      return {
        ok: false,
        rubric: [],
        error: "each rubric criterion needs a non-empty criterion name",
      };
    }
    if (raw.criterion.trim().length > 255) {
      return {
        ok: false,
        rubric: [],
        error: "rubric criterion names must be 255 characters or less",
      };
    }
    if (
      typeof raw.points !== "number" ||
      !Number.isFinite(raw.points) ||
      raw.points <= 0
    ) {
      return {
        ok: false,
        rubric: [],
        error: "each rubric criterion points must be a number greater than 0",
      };
      }
    let id: string;
    if (raw.id !== undefined && raw.id !== null && raw.id !== "") {
      if (typeof raw.id !== "string" || raw.id.length > 100) {
        return { ok: false, rubric: [], error: "rubric criterion id must be a string" };
      }
      id = raw.id;
    } else {
      id = crypto.randomUUID();
    }
    if (seenIds.has(id)) {
      return { ok: false, rubric: [], error: "rubric criterion ids must be unique" };
    }
    seenIds.add(id);
    rubric.push({ id, criterion: raw.criterion.trim(), points: raw.points });
  }
  const sum = rubric.reduce((total, item) => total + item.points, 0);
  if (Math.abs(sum - maxMarks) > EPSILON) {
    return {
      ok: false,
      rubric: [],
      error: `rubric points must sum to maxMarks (${maxMarks}); got ${round2(sum)}`,
    };
  }
  return { ok: true, rubric, error: null };
}

/** Normalize a rubric read back from JSONB (null/invalid -> []). */
export function normalizeRubric(value: unknown): RubricCriterion[] {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const rubric: RubricCriterion[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (
      typeof raw.criterion === "string" &&
      typeof raw.points === "number" &&
      Number.isFinite(raw.points)
    ) {
      rubric.push({
        id: typeof raw.id === "string" ? raw.id : "",
        criterion: raw.criterion,
        points: raw.points,
      });
    }
  }
  return rubric;
}

/** Normalize rubric_scores read back from JSONB (null/invalid -> []). */
export function normalizeRubricScores(value: unknown): RubricScore[] {
  let parsed: unknown = value;
  if (typeof value === "string") {
    try {
      parsed = JSON.parse(value);
    } catch {
      return [];
    }
  }
  if (!Array.isArray(parsed)) return [];
  const scores: RubricScore[] = [];
  for (const entry of parsed) {
    if (!entry || typeof entry !== "object") continue;
    const raw = entry as Record<string, unknown>;
    if (
      typeof raw.score === "number" &&
      Number.isFinite(raw.score) &&
      typeof raw.points === "number" &&
      Number.isFinite(raw.points)
    ) {
      scores.push({
        criterionId:
          typeof raw.criterionId === "string" ? raw.criterionId : "",
        criterion: typeof raw.criterion === "string" ? raw.criterion : "",
        score: raw.score,
        points: raw.points,
      });
    }
  }
  return scores;
}

/**
 * Validate rubricScores against an assignment rubric. Every criterion
 * must be scored exactly once, matched by criterionId (or id) or by
 * criterion name; 0 <= score <= points. Returns the normalized scores
 * (in rubric order) and their sum, which becomes the marks.
 */
export function validateRubricScores(
  value: unknown,
  rubric: RubricCriterion[]
): {
  ok: boolean;
  scores: RubricScore[];
  total: number;
  error: string | null;
} {
  if (!Array.isArray(value) || value.length === 0) {
    return {
      ok: false,
      scores: [],
      total: 0,
      error: "rubricScores must be a non-empty array",
    };
  }
  const byId = new Map(rubric.map((item) => [item.id, item]));
  const byName = new Map(rubric.map((item) => [item.criterion, item]));
  const scored = new Map<string, number>();

  for (const entry of value) {
    if (!entry || typeof entry !== "object") {
      return { ok: false, scores: [], total: 0, error: "each rubricScore must be an object" };
    }
    const raw = entry as Record<string, unknown>;
    const idKey =
      typeof raw.criterionId === "string"
        ? raw.criterionId
        : typeof raw.id === "string"
          ? raw.id
          : null;
    const nameKey =
      typeof raw.criterion === "string" ? raw.criterion.trim() : null;
    const criterion =
      (idKey ? byId.get(idKey) : undefined) ??
      (nameKey ? byName.get(nameKey) : undefined);
    if (!criterion) {
      return {
        ok: false,
        scores: [],
        total: 0,
        error: "rubricScores contains a criterion that is not in the rubric",
      };
    }
    if (scored.has(criterion.id)) {
      return {
        ok: false,
        scores: [],
        total: 0,
        error: `rubricScores scores "${criterion.criterion}" more than once`,
      };
    }
    if (
      typeof raw.score !== "number" ||
      !Number.isFinite(raw.score) ||
      raw.score < 0 ||
      raw.score > criterion.points + EPSILON
    ) {
      return {
        ok: false,
        scores: [],
        total: 0,
        error: `score for "${criterion.criterion}" must be between 0 and ${criterion.points}`,
      };
    }
    scored.set(criterion.id, raw.score);
  }

  const missing = rubric.filter((item) => !scored.has(item.id));
  if (missing.length > 0) {
    return {
      ok: false,
      scores: [],
      total: 0,
      error: `rubricScores must score every criterion; missing: ${missing
        .map((item) => item.criterion)
        .join(", ")}`,
    };
  }

  const scores: RubricScore[] = rubric.map((item) => ({
    criterionId: item.id,
    criterion: item.criterion,
    score: scored.get(item.id) as number,
    points: item.points,
  }));
  return {
    ok: true,
    scores,
    total: round2(scores.reduce((sum, item) => sum + item.score, 0)),
    error: null,
  };
}

/* ------------------------------------------------------------------ */
/* Subject resources                                                   */
/* ------------------------------------------------------------------ */

export type ResourceType = AllowedFileType | "link";

/**
 * Validate an uploaded resource file with the same rules as class
 * assignment submissions (pdf/ppt/image, extension+mime must match,
 * 20 MB cap). Returns the detected resource type.
 */
export function validateResourceFile(input: {
  fileName: string;
  mimeType: string;
  fileSize: number;
}): { ok: boolean; resourceType: AllowedFileType | null; error: string | null } {
  const check = validateSubmissionFile({
    ...input,
    allowedTypes: ALLOWED_FILE_TYPES,
  });
  return { ok: check.ok, resourceType: check.fileType, error: check.error };
}

/** Link resources must be absolute http(s) URLs. */
export function validateResourceLink(value: unknown): {
  ok: boolean;
  url: string | null;
  error: string | null;
} {
  if (typeof value !== "string" || !value.trim()) {
    return { ok: false, url: null, error: "url is required for a link resource" };
  }
  const url = value.trim();
  if (url.length > 2048) {
    return { ok: false, url: null, error: "url must be 2048 characters or less" };
  }
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return { ok: false, url: null, error: "url must start with http:// or https://" };
    }
  } catch {
    return { ok: false, url: null, error: "url must be a valid http(s) URL" };
  }
  return { ok: true, url, error: null };
}
