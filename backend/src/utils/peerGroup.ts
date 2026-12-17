/**
 * Pure helpers for Canvas-style peer review + group assignments on top
 * of Class Assignments (migration 028). No DB / env / filesystem access
 * so these can be unit-tested directly (backend/tests/peerGroup.test.ts)
 * and shared by the service layer.
 */

export type GroupMode = "none" | "staff_assigned" | "self_signup";

export const GROUP_MODES: GroupMode[] = [
  "none",
  "staff_assigned",
  "self_signup",
];

export interface PeerGroupSettings {
  peerReviewEnabled: boolean;
  reviewsPerSubmission: number;
  peerReviewDeadline: string | null;
  groupMode: GroupMode;
  maxGroupSize: number;
}

/** Both features off — the default when no settings row exists. */
export const DEFAULT_PEER_GROUP_SETTINGS: PeerGroupSettings = {
  peerReviewEnabled: false,
  reviewsPerSubmission: 2,
  peerReviewDeadline: null,
  groupMode: "none",
  maxGroupSize: 4,
};

export function isGroupMode(value: unknown): value is GroupMode {
  return (
    value === "none" || value === "staff_assigned" || value === "self_signup"
  );
}

/**
 * Validate a partial settings patch against the current settings.
 * Returns the merged settings, or an error message.
 */
export function validatePeerGroupSettingsPatch(
  body: Record<string, unknown>,
  current: PeerGroupSettings
): { ok: boolean; settings: PeerGroupSettings; error: string | null } {
  const settings: PeerGroupSettings = { ...current };
  const fail = (error: string) => ({ ok: false, settings: current, error });

  if (body.peerReviewEnabled !== undefined) {
    if (typeof body.peerReviewEnabled !== "boolean") {
      return fail("peerReviewEnabled must be a boolean");
    }
    settings.peerReviewEnabled = body.peerReviewEnabled;
  }

  if (body.reviewsPerSubmission !== undefined) {
    const value = body.reviewsPerSubmission;
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 1 ||
      value > 10
    ) {
      return fail("reviewsPerSubmission must be an integer between 1 and 10");
    }
    settings.reviewsPerSubmission = value;
  }

  if (body.peerReviewDeadline !== undefined) {
    if (body.peerReviewDeadline === null || body.peerReviewDeadline === "") {
      settings.peerReviewDeadline = null;
    } else if (typeof body.peerReviewDeadline !== "string") {
      return fail("peerReviewDeadline must be a date/time or null");
    } else {
      const parsed = new Date(body.peerReviewDeadline);
      if (Number.isNaN(parsed.getTime())) {
        return fail("peerReviewDeadline must be a valid date/time");
      }
      settings.peerReviewDeadline = parsed.toISOString();
    }
  }

  if (body.groupMode !== undefined) {
    if (!isGroupMode(body.groupMode)) {
      return fail("groupMode must be none, staff_assigned or self_signup");
    }
    settings.groupMode = body.groupMode;
  }

  if (body.maxGroupSize !== undefined) {
    const value = body.maxGroupSize;
    if (
      typeof value !== "number" ||
      !Number.isInteger(value) ||
      value < 2 ||
      value > 20
    ) {
      return fail("maxGroupSize must be an integer between 2 and 20");
    }
    settings.maxGroupSize = value;
  }

  return { ok: true, settings, error: null };
}

/** Group name: trimmed, 1–120 chars. Returns null when invalid. */
export function normalizeGroupName(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const name = value.trim().replace(/\s+/g, " ");
  if (!name || name.length > 120) return null;
  return name;
}

/* ------------------------------------------------------------------ */
/* Anonymous peer allocation                                           */
/* ------------------------------------------------------------------ */

export interface PeerReviewUnit {
  submissionId: string;
  /** Student who owns/uploaded the submission. */
  ownerId: string;
  /**
   * Everyone who must NOT review this unit: the owner plus, for a
   * group submission, every group member. Defaults to [ownerId].
   */
  excludedReviewerIds?: string[];
}

export interface PeerAllocation {
  submissionId: string;
  reviewerId: string;
  revieweeId: string;
}

/** Deterministic PRNG (mulberry32) so allocation is reproducible. */
function seededRandom(seed: number): () => number {
  let state = seed >>> 0 || 1;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

/**
 * Allocate peer reviewers to submissions:
 *  - nobody reviews their own (or their group's) submission,
 *  - every submission gets up to `reviewsPerSubmission` reviewers
 *    (fewer only when the eligible pool is too small),
 *  - reviewer load is balanced: at every step the least-loaded
 *    eligible reviewer is picked, so final loads differ by at most
 *    one whenever the exclusion rules allow it,
 *  - existing allocations are honoured (top-up mode): pass them in
 *    and only the missing reviews are returned, so re-running
 *    allocation after late submissions never disturbs completed work.
 *
 * `reviewerIds` is the pool of students who may review (normally the
 * students who submitted). Order is shuffled with `seed` so repeated
 * runs with the same seed are deterministic but pairings are not
 * simply "next student in the roster".
 */
export function allocatePeerReviews(input: {
  units: PeerReviewUnit[];
  reviewerIds: string[];
  reviewsPerSubmission: number;
  existing?: Array<{ submissionId: string; reviewerId: string }>;
  seed?: number;
}): PeerAllocation[] {
  const k = Math.max(0, Math.floor(input.reviewsPerSubmission));
  if (k === 0 || input.units.length === 0 || input.reviewerIds.length === 0) {
    return [];
  }
  const random = seededRandom(input.seed ?? 20261217);
  const reviewers = shuffled([...new Set(input.reviewerIds)], random);
  const units = shuffled(input.units, random);

  const load = new Map<string, number>(reviewers.map((id) => [id, 0]));
  const assigned = new Map<string, Set<string>>(); // submissionId -> reviewers
  for (const entry of input.existing ?? []) {
    if (!assigned.has(entry.submissionId)) {
      assigned.set(entry.submissionId, new Set());
    }
    const set = assigned.get(entry.submissionId) as Set<string>;
    if (!set.has(entry.reviewerId)) {
      set.add(entry.reviewerId);
      if (load.has(entry.reviewerId)) {
        load.set(entry.reviewerId, (load.get(entry.reviewerId) ?? 0) + 1);
      }
    }
  }

  const created: PeerAllocation[] = [];
  // Round-robin passes: give every unit its 1st reviewer before any
  // unit gets its 2nd, etc., so a small reviewer pool is spread
  // evenly instead of filling the first submissions completely.
  for (let round = 0; round < k; round += 1) {
    for (const unit of units) {
      const already = assigned.get(unit.submissionId) ?? new Set<string>();
      if (already.size > round) continue; // this round already covered
      if (already.size >= k) continue;
      const excluded = new Set(unit.excludedReviewerIds ?? [unit.ownerId]);
      excluded.add(unit.ownerId);

      let best: string | null = null;
      let bestLoad = Number.POSITIVE_INFINITY;
      for (const reviewerId of reviewers) {
        if (excluded.has(reviewerId) || already.has(reviewerId)) continue;
        const reviewerLoad = load.get(reviewerId) ?? 0;
        if (reviewerLoad < bestLoad) {
          best = reviewerId;
          bestLoad = reviewerLoad;
        }
      }
      if (!best) continue; // nobody eligible left for this unit
      already.add(best);
      assigned.set(unit.submissionId, already);
      load.set(best, bestLoad + 1);
      created.push({
        submissionId: unit.submissionId,
        reviewerId: best,
        revieweeId: unit.ownerId,
      });
    }
  }
  return created;
}

/* ------------------------------------------------------------------ */
/* Anonymity + scoring helpers                                         */
/* ------------------------------------------------------------------ */

/**
 * Mask a submission file name for the reviewer: the original name
 * often contains the student's name, so only the extension survives.
 */
export function anonymousFileName(fileName: string): string {
  const match = /\.([a-z0-9]{1,10})$/i.exec(fileName.trim());
  return match
    ? `anonymous-submission.${match[1].toLowerCase()}`
    : "anonymous-submission";
}

/** "Anonymous submission A/B/C…" label for a reviewer's queue. */
export function anonymousLabel(index: number): string {
  const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
  if (index < letters.length) return `Anonymous submission ${letters[index]}`;
  return `Anonymous submission ${index + 1}`;
}

export interface PeerScoreSummary {
  reviewCount: number;
  completedCount: number;
  /** Mean of completed peer total scores, 1 decimal; null when none. */
  averageScore: number | null;
}

export function summarizePeerScores(
  reviews: Array<{ status: string; totalScore: number | null }>
): PeerScoreSummary {
  const completed = reviews.filter(
    (review) => review.status === "completed" && review.totalScore !== null
  );
  return {
    reviewCount: reviews.length,
    completedCount: completed.length,
    averageScore: completed.length
      ? Math.round(
          (completed.reduce(
            (sum, review) => sum + (review.totalScore as number),
            0
          ) /
            completed.length) *
            10
        ) / 10
      : null,
  };
}

/** True for Postgres "relation does not exist" (migration 028 pending). */
export function isMissingRelationError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    (error as { code?: string }).code === "42P01"
  );
}
