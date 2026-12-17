/** Canvas-style peer review + group assignments (Demo Mode, in-memory).
 *
 * Serves the peer/group sub-resources of class assignments:
 *   /staff/class-assignments/:id/peer-group[/settings]
 *   /staff/class-assignments/:id/groups[/:groupId[/members[/:studentId]]]
 *   /staff/class-assignments/:id/peer-reviews[/allocate]
 *   /student/class-assignments/:id/peer-group
 *   /student/class-assignments/:id/groups[/:groupId/join|leave]
 *   /student/class-assignments/:id/group-submit
 *   /student/class-assignments/:id/group-submission/download
 *   /student/class-assignments/:id/peer-reviews[/:reviewId[/download]]
 *
 * Wired in lib/demo.ts BEFORE demoClassAssignmentResponse, which would
 * otherwise answer these sub-paths with its benign fallback. State is
 * keyed by assignment id and shares the demo class-assignment store
 * (submissions/roster) from lib/demoCanvas.ts, so group submissions
 * and peer allocations reflect demo submit/grade actions.
 *
 * Seeded sample: the ML report assignment has peer review ON
 * (2 reviews/submission, rubric scoring, demo student has pending
 * anonymous reviews + received feedback) and self sign-up groups
 * (demo student leads Team Alpha, which has submitted; Team Gamma
 * still has space). The closed DBMS assignment has completed peer
 * reviews. Everything else starts with both features off, exactly
 * like a real assignment before faculty enable them.
 */
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_MESSAGE } from "./demoCore.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_ROSTER, getClassAssignmentStore } from "./demoCanvas.ts";

type GroupMode = "none" | "staff_assigned" | "self_signup";

interface DemoSettings {
  peerReviewEnabled: boolean;
  reviewsPerSubmission: number;
  peerReviewDeadline: string | null;
  groupMode: GroupMode;
  maxGroupSize: number;
}

interface DemoGroup {
  id: string;
  name: string;
  memberIds: string[];
  leaderId: string | null;
  /** Submission id that counts as the group's one submission. */
  submissionId: string | null;
  submittedById: string | null;
}

interface DemoPeerReview {
  id: string;
  submissionId: string;
  reviewerId: string;
  revieweeId: string;
  status: "assigned" | "completed";
  rubricScores: Array<{
    criterionId: string;
    criterion: string;
    score: number;
    points: number;
  }>;
  totalScore: number | null;
  comment: string | null;
  allocatedAt: string;
  completedAt: string | null;
}

interface DemoPeerGroupState {
  settings: DemoSettings;
  groups: DemoGroup[];
  peerReviews: DemoPeerReview[];
}

const DEFAULT_SETTINGS: DemoSettings = {
  peerReviewEnabled: false,
  reviewsPerSubmission: 2,
  peerReviewDeadline: null,
  groupMode: "none",
  maxGroupSize: 4,
};

let store: Map<string, DemoPeerGroupState> | null = null;
let counter = 0;

function rosterName(studentId: string): string {
  return DEMO_ROSTER.find((s) => s.id === studentId)?.fullName ?? "Student";
}

function assignmentById(id: string) {
  return getClassAssignmentStore().find((a) => a.id === id) ?? null;
}

function rubricFor(assignmentId: string) {
  const assignment = assignmentById(assignmentId);
  if (assignment?.rubric && assignment.rubric.length > 0) {
    return assignment.rubric.map((r) => ({ ...r }));
  }
  return [
    {
      id: "overall",
      criterion: "Overall",
      points: assignment?.maxMarks ?? 10,
    },
  ];
}

/** Balanced allocation mirroring backend utils/peerGroup (greedy). */
function allocate(
  assignmentId: string,
  state: DemoPeerGroupState
): DemoPeerReview[] {
  const assignment = assignmentById(assignmentId);
  if (!assignment) return [];
  const submissions = Object.values(assignment.submissions);
  const groupOfSubmission = new Map<string, DemoGroup>();
  for (const group of state.groups) {
    if (group.submissionId) groupOfSubmission.set(group.submissionId, group);
  }
  const units = submissions.map((submission) => {
    const group = groupOfSubmission.get(submission.id);
    return {
      submissionId: submission.id,
      ownerId: submission.studentId,
      excluded: new Set([
        submission.studentId,
        ...(group ? group.memberIds : []),
      ]),
    };
  });
  const pool = [
    ...new Set(units.flatMap((unit) => [...unit.excluded])),
  ];
  const load = new Map(pool.map((id) => [id, 0]));
  const assigned = new Map<string, Set<string>>();
  for (const review of state.peerReviews) {
    const set = assigned.get(review.submissionId) ?? new Set<string>();
    set.add(review.reviewerId);
    assigned.set(review.submissionId, set);
    load.set(review.reviewerId, (load.get(review.reviewerId) ?? 0) + 1);
  }
  const created: DemoPeerReview[] = [];
  const k = state.settings.reviewsPerSubmission;
  for (let round = 0; round < k; round += 1) {
    for (const unit of units) {
      const already = assigned.get(unit.submissionId) ?? new Set<string>();
      if (already.size > round || already.size >= k) continue;
      let best: string | null = null;
      let bestLoad = Number.POSITIVE_INFINITY;
      for (const reviewerId of pool) {
        if (unit.excluded.has(reviewerId) || already.has(reviewerId)) continue;
        const reviewerLoad = load.get(reviewerId) ?? 0;
        if (reviewerLoad < bestLoad) {
          best = reviewerId;
          bestLoad = reviewerLoad;
        }
      }
      if (!best) continue;
      already.add(best);
      assigned.set(unit.submissionId, already);
      load.set(best, bestLoad + 1);
      counter += 1;
      created.push({
        id: `demo-peer-${assignmentId}-${counter}`,
        submissionId: unit.submissionId,
        reviewerId: best,
        revieweeId: unit.ownerId,
        status: "assigned",
        rubricScores: [],
        totalScore: null,
        comment: null,
        allocatedAt: new Date().toISOString(),
        completedAt: null,
      });
    }
  }
  state.peerReviews.push(...created);
  return created;
}

/** Complete a seeded review with plausible rubric scores. */
function completeSeedReview(
  assignmentId: string,
  review: DemoPeerReview,
  fraction: number,
  comment: string
): void {
  const rubric = rubricFor(assignmentId);
  review.rubricScores = rubric.map((criterion) => ({
    criterionId: criterion.id,
    criterion: criterion.criterion,
    score: Math.max(
      0,
      Math.min(criterion.points, Math.round(criterion.points * fraction))
    ),
    points: criterion.points,
  }));
  review.totalScore = review.rubricScores.reduce(
    (sum, score) => sum + score.score,
    0
  );
  review.comment = comment;
  review.status = "completed";
  review.completedAt = new Date(Date.now() - 20 * 3_600_000).toISOString();
}

function seedStore(): Map<string, DemoPeerGroupState> {
  const map = new Map<string, DemoPeerGroupState>();
  const base = Date.now();
  const ml = assignmentById("demo-ca-ml-report");
  if (ml) {
    const state: DemoPeerGroupState = {
      settings: {
        peerReviewEnabled: true,
        reviewsPerSubmission: 2,
        peerReviewDeadline: new Date(base + 5 * 24 * 3_600_000).toISOString(),
        groupMode: "self_signup",
        maxGroupSize: 4,
      },
      groups: [
        {
          id: "demo-group-alpha",
          name: "Team Alpha",
          memberIds: ["demo-student", "demo-student-2", "demo-student-3"],
          leaderId: "demo-student",
          submissionId: ml.submissions["demo-student"]?.id ?? null,
          submittedById: "demo-student",
        },
        {
          id: "demo-group-beta",
          name: "Team Beta",
          memberIds: ["demo-student-4", "demo-student-5", "demo-student-6"],
          leaderId: "demo-student-4",
          submissionId: ml.submissions["demo-student-4"]?.id ?? null,
          submittedById: "demo-student-4",
        },
        {
          id: "demo-group-gamma",
          name: "Team Gamma",
          memberIds: ["demo-student-7", "demo-student-8"],
          leaderId: "demo-student-7",
          submissionId: null,
          submittedById: null,
        },
      ],
      peerReviews: [],
    };
    map.set(ml.id, state);
    allocate(ml.id, state);
    // Classmates have completed some reviews (incl. feedback received
    // by the demo student's group); the demo student's own assigned
    // reviews stay pending so the review page has work to do.
    let completed = 0;
    for (const review of state.peerReviews) {
      if (review.reviewerId === "demo-student") continue;
      if (completed % 2 === 0) {
        completeSeedReview(
          ml.id,
          review,
          completed % 4 === 0 ? 0.85 : 0.75,
          "Clear structure and honest error analysis. One chart needs axis labels. (Demo peer feedback)"
        );
      }
      completed += 1;
    }
  }
  const dbms = assignmentById("demo-ca-dbms-er");
  if (dbms) {
    const state: DemoPeerGroupState = {
      settings: {
        peerReviewEnabled: true,
        reviewsPerSubmission: 2,
        peerReviewDeadline: new Date(base - 24 * 3_600_000).toISOString(),
        groupMode: "none",
        maxGroupSize: 4,
      },
      groups: [],
      peerReviews: [],
    };
    map.set(dbms.id, state);
    allocate(dbms.id, state);
    for (const review of state.peerReviews) {
      completeSeedReview(
        dbms.id,
        review,
        0.8,
        "Cardinalities look right; weak entity handling is neat. (Demo peer feedback)"
      );
    }
  }
  return map;
}

function stateFor(assignmentId: string): DemoPeerGroupState {
  if (!store) store = seedStore();
  let state = store.get(assignmentId);
  if (!state) {
    state = {
      settings: { ...DEFAULT_SETTINGS },
      groups: [],
      peerReviews: [],
    };
    store.set(assignmentId, state);
  }
  return state;
}

/* ------------------------------------------------------------------ */
/* Serializers (same shapes as the backend)                            */
/* ------------------------------------------------------------------ */

function serializeGroup(
  assignmentId: string,
  state: DemoPeerGroupState,
  group: DemoGroup,
  viewer: "staff" | "student"
) {
  const assignment = assignmentById(assignmentId);
  const submission = group.submissionId
    ? (Object.values(assignment?.submissions ?? {}).find(
        (s) => s.id === group.submissionId
      ) ?? null)
    : null;
  const peer = state.peerReviews.filter(
    (review) => review.submissionId === group.submissionId
  );
  const completed = peer.filter(
    (review) => review.status === "completed" && review.totalScore !== null
  );
  const isMyGroup =
    viewer === "student" && group.memberIds.includes("demo-student");
  return {
    id: group.id,
    name: group.name,
    members: group.memberIds.map((studentId) => {
      const student = DEMO_ROSTER.find((s) => s.id === studentId);
      return {
        studentId,
        fullName: student?.fullName ?? "Student",
        registerNumber:
          viewer === "staff" ? (student?.registerNumber ?? null) : null,
        role: group.leaderId === studentId ? "leader" : "member",
        ...(viewer === "student" ? { isMe: studentId === "demo-student" } : {}),
      };
    }),
    memberCount: group.memberIds.length,
    isFull: group.memberIds.length >= state.settings.maxGroupSize,
    submission: submission
      ? {
          id: submission.id,
          fileName:
            viewer === "student" && !isMyGroup
              ? "Group submission"
              : submission.fileName,
          mimeType: submission.mimeType,
          fileSize: submission.fileSize,
          submittedAt: submission.submittedAt,
          submittedById:
            viewer === "student" && !isMyGroup ? null : group.submittedById,
          submittedByName:
            viewer === "student" && !isMyGroup
              ? null
              : group.submittedById
                ? rosterName(group.submittedById)
                : null,
          isLate: submission.isLate,
          status: submission.status,
          marks:
            viewer === "student" && !isMyGroup ? null : submission.marks,
          feedback:
            viewer === "student" && !isMyGroup ? null : submission.feedback,
        }
      : null,
    peerAverageScore:
      viewer === "student" && !isMyGroup
        ? null
        : completed.length
          ? Math.round(
              (completed.reduce(
                (sum, review) => sum + (review.totalScore as number),
                0
              ) /
                completed.length) *
                10
            ) / 10
          : null,
    peerReviewCount: peer.length,
    peerCompletedCount: completed.length,
  };
}

function peerTotals(state: DemoPeerGroupState) {
  return {
    allocatedCount: state.peerReviews.length,
    completedCount: state.peerReviews.filter((r) => r.status === "completed")
      .length,
    submissionCount: new Set(state.peerReviews.map((r) => r.submissionId))
      .size,
  };
}

function staffOverview(assignmentId: string, state: DemoPeerGroupState) {
  const grouped = new Set(state.groups.flatMap((g) => g.memberIds));
  return {
    success: true,
    available: true,
    settings: { ...state.settings },
    groups: state.groups.map((group) =>
      serializeGroup(assignmentId, state, group, "staff")
    ),
    ungroupedStudents: DEMO_ROSTER.filter((s) => !grouped.has(s.id)).map(
      (s) => ({
        studentId: s.id,
        fullName: s.fullName,
        registerNumber: s.registerNumber,
      })
    ),
    peer: peerTotals(state),
    message: DEMO_MESSAGE,
  };
}

function receivedReviews(assignmentId: string, state: DemoPeerGroupState) {
  const assignment = assignmentById(assignmentId);
  const myGroup = state.groups.find((g) =>
    g.memberIds.includes("demo-student")
  );
  const mySubmissionIds = new Set<string>();
  const own = assignment?.submissions["demo-student"];
  if (own) mySubmissionIds.add(own.id);
  if (myGroup?.submissionId) mySubmissionIds.add(myGroup.submissionId);
  return state.peerReviews
    .filter(
      (review) =>
        review.status === "completed" &&
        review.reviewerId !== "demo-student" &&
        mySubmissionIds.has(review.submissionId)
    )
    .map((review) => ({
      rubricScores: review.rubricScores,
      totalScore: review.totalScore,
      comment: review.comment,
      completedAt: review.completedAt,
    }));
}

function studentOverview(assignmentId: string, state: DemoPeerGroupState) {
  const myGroup =
    state.groups.find((g) => g.memberIds.includes("demo-student")) ?? null;
  const groups =
    state.settings.groupMode !== "none" || myGroup ? state.groups : [];
  const mine = state.peerReviews.filter(
    (review) => review.reviewerId === "demo-student"
  );
  const received = receivedReviews(assignmentId, state);
  return {
    success: true,
    available: true,
    settings: { ...state.settings },
    groups: groups.map((group) =>
      serializeGroup(assignmentId, state, group, "student")
    ),
    myGroupId: myGroup?.id ?? null,
    peer: {
      assignedToMe: mine.length,
      completedByMe: mine.filter((r) => r.status === "completed").length,
      receivedCount: received.length,
      receivedAverageScore: received.length
        ? Math.round(
            (received.reduce(
              (sum, review) => sum + (review.totalScore ?? 0),
              0
            ) /
              received.length) *
              10
          ) / 10
        : null,
    },
    message: DEMO_MESSAGE,
  };
}

function fail(message: string) {
  return { success: false, message };
}

/* ------------------------------------------------------------------ */
/* Handler                                                             */
/* ------------------------------------------------------------------ */

/**
 * Handles peer/group sub-resources under class assignments.
 * Returns null for any other path so demoResponse can continue.
 */
export function demoPeerGroupResponse(
  cleanPath: string,
  method: string,
  body: Record<string, unknown>,
  options: RequestInit
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  const seg = path.split("/").filter(Boolean);
  const isStaff = seg[0] === "staff" && seg[1] === "class-assignments";
  const isStudent = seg[0] === "student" && seg[1] === "class-assignments";
  if (!isStaff && !isStudent) return null;
  const sub = seg[3];
  if (
    !["peer-group", "groups", "peer-reviews", "group-submit", "group-submission"].includes(
      sub ?? ""
    )
  ) {
    return null;
  }
  const assignmentId = seg[2];
  const assignment = assignmentById(assignmentId);
  if (!assignment) return fail("Assignment not found (Demo Mode)");
  const state = stateFor(assignmentId);
  const settings = state.settings;

  /* ---- Overview + settings ---- */
  if (sub === "peer-group" && seg.length === 4 && method === "GET") {
    return isStaff
      ? staffOverview(assignmentId, state)
      : studentOverview(assignmentId, state);
  }
  if (
    isStaff &&
    sub === "peer-group" &&
    seg[4] === "settings" &&
    (method === "PATCH" || method === "PUT")
  ) {
    if (typeof body.peerReviewEnabled === "boolean")
      settings.peerReviewEnabled = body.peerReviewEnabled;
    const reviews = Number(body.reviewsPerSubmission);
    if (Number.isInteger(reviews) && reviews >= 1 && reviews <= 10)
      settings.reviewsPerSubmission = reviews;
    if (body.peerReviewDeadline === null) settings.peerReviewDeadline = null;
    else if (
      typeof body.peerReviewDeadline === "string" &&
      !Number.isNaN(Date.parse(body.peerReviewDeadline))
    )
      settings.peerReviewDeadline = new Date(
        body.peerReviewDeadline
      ).toISOString();
    if (
      body.groupMode === "none" ||
      body.groupMode === "staff_assigned" ||
      body.groupMode === "self_signup"
    )
      settings.groupMode = body.groupMode;
    const maxSize = Number(body.maxGroupSize);
    if (Number.isInteger(maxSize) && maxSize >= 2 && maxSize <= 20)
      settings.maxGroupSize = maxSize;
    return { success: true, settings: { ...settings }, message: DEMO_MESSAGE };
  }

  /* ---- Groups ---- */
  if (sub === "groups" && seg.length === 4 && method === "POST") {
    const name =
      typeof body.name === "string" ? body.name.trim().replace(/\s+/g, " ") : "";
    if (!name) return fail("Group name is required");
    if (
      state.groups.some(
        (group) => group.name.toLowerCase() === name.toLowerCase()
      )
    )
      return fail(`A group named "${name}" already exists`);
    if (isStudent) {
      if (settings.groupMode !== "self_signup")
        return fail(
          settings.groupMode === "staff_assigned"
            ? "Groups for this assignment are assigned by your faculty"
            : "This is not a group assignment"
        );
      if (state.groups.some((g) => g.memberIds.includes("demo-student")))
        return fail("You are already in a group for this assignment");
      counter += 1;
      const group: DemoGroup = {
        id: `demo-group-${Date.now()}-${counter}`,
        name,
        memberIds: ["demo-student"],
        leaderId: "demo-student",
        submissionId: null,
        submittedById: null,
      };
      state.groups.push(group);
      return {
        success: true,
        group: serializeGroup(assignmentId, state, group, "student"),
        message: DEMO_MESSAGE,
      };
    }
    if (settings.groupMode === "none")
      return fail(
        "Enable group assignments (staff-assigned or self sign-up) before creating groups"
      );
    const memberIds = Array.isArray(body.memberIds)
      ? [...new Set(body.memberIds.filter((id): id is string => typeof id === "string"))]
      : [];
    if (memberIds.length > settings.maxGroupSize)
      return fail(`A group can have at most ${settings.maxGroupSize} members`);
    if (
      memberIds.some((id) =>
        state.groups.some((group) => group.memberIds.includes(id))
      )
    )
      return fail(
        "One of the selected students is already in a group for this assignment"
      );
    counter += 1;
    const group: DemoGroup = {
      id: `demo-group-${Date.now()}-${counter}`,
      name,
      memberIds,
      leaderId: null,
      submissionId: null,
      submittedById: null,
    };
    state.groups.push(group);
    return {
      success: true,
      group: serializeGroup(assignmentId, state, group, "staff"),
      message: DEMO_MESSAGE,
    };
  }

  if (sub === "groups" && seg.length >= 5) {
    const group = state.groups.find((g) => g.id === seg[4]);
    if (!group) return fail("Group not found");
    if (isStaff && seg.length === 5 && method === "DELETE") {
      if (group.submissionId)
        return fail("This group has already submitted; it cannot be deleted");
      state.groups = state.groups.filter((g) => g.id !== group.id);
      return { success: true, message: DEMO_MESSAGE };
    }
    if (isStaff && seg[5] === "members" && seg.length === 6 && method === "POST") {
      const studentId = typeof body.studentId === "string" ? body.studentId : "";
      if (!DEMO_ROSTER.some((s) => s.id === studentId))
        return fail("Student not found");
      if (state.groups.some((g) => g.memberIds.includes(studentId)))
        return fail("This student is already in a group for this assignment");
      if (group.memberIds.length >= settings.maxGroupSize)
        return fail(`This group is full (max ${settings.maxGroupSize} members)`);
      group.memberIds.push(studentId);
      return {
        success: true,
        group: serializeGroup(assignmentId, state, group, "staff"),
        message: DEMO_MESSAGE,
      };
    }
    if (
      isStaff &&
      seg[5] === "members" &&
      seg.length === 7 &&
      method === "DELETE"
    ) {
      group.memberIds = group.memberIds.filter((id) => id !== seg[6]);
      if (group.leaderId === seg[6]) group.leaderId = null;
      return { success: true, message: DEMO_MESSAGE };
    }
    if (isStudent && seg[5] === "join" && method === "POST") {
      if (settings.groupMode !== "self_signup")
        return fail(
          settings.groupMode === "staff_assigned"
            ? "Groups for this assignment are assigned by your faculty"
            : "This is not a group assignment"
        );
      if (state.groups.some((g) => g.memberIds.includes("demo-student")))
        return fail(
          "You are already in a group for this assignment. Leave it first to join another."
        );
      if (group.memberIds.length >= settings.maxGroupSize)
        return fail(`This group is full (max ${settings.maxGroupSize} members)`);
      group.memberIds.push("demo-student");
      return {
        success: true,
        group: serializeGroup(assignmentId, state, group, "student"),
        message: DEMO_MESSAGE,
      };
    }
    if (isStudent && seg[5] === "leave" && method === "POST") {
      if (settings.groupMode !== "self_signup")
        return fail(
          "Only self sign-up groups can be left; ask your faculty to change your group"
        );
      if (group.submissionId)
        return fail("Your group has already submitted, so membership is locked");
      if (!group.memberIds.includes("demo-student"))
        return fail("You are not a member of this group");
      group.memberIds = group.memberIds.filter((id) => id !== "demo-student");
      if (group.leaderId === "demo-student") group.leaderId = null;
      return { success: true, message: DEMO_MESSAGE };
    }
    return fail("Group action not available (Demo Mode)");
  }

  /* ---- Group submission ---- */
  if (isStudent && sub === "group-submit" && method === "POST") {
    if (settings.groupMode === "none")
      return fail("This is not a group assignment");
    const group = state.groups.find((g) =>
      g.memberIds.includes("demo-student")
    );
    if (!group)
      return fail("Join a group first — one submission is made per group");
    let fileName = "group-submission.pdf";
    let fileSize = 512_000;
    let mimeType = "application/pdf";
    if (typeof FormData !== "undefined" && options.body instanceof FormData) {
      const value = options.body.get("file");
      if (value && typeof value === "object" && "name" in value) {
        const file = value as File;
        fileName = file.name || fileName;
        fileSize = file.size || fileSize;
        mimeType = file.type || mimeType;
      }
    }
    const previous = group.submissionId
      ? Object.values(assignment.submissions).find(
          (s) => s.id === group.submissionId
        )
      : null;
    if (previous && previous.studentId !== "demo-student") {
      // One submission per group: the old member's row is replaced.
      delete assignment.submissions[previous.studentId];
      state.peerReviews = state.peerReviews.filter(
        (review) => review.submissionId !== previous.id
      );
    }
    const existing = assignment.submissions["demo-student"];
    const submission = {
      id: existing?.id ?? `${assignmentId}-sub-demo-student`,
      assignmentId,
      studentId: "demo-student",
      fileName,
      mimeType,
      fileSize,
      fileHash: `demo-hash-${fileName.toLowerCase()}-${fileSize}`,
      submittedAt: new Date().toISOString(),
      isLate: Date.now() > Date.parse(assignment.deadline),
      status: "submitted" as const,
      marks: null,
      feedback: null,
      gradedAt: null,
      rubricScores: null,
    };
    assignment.submissions["demo-student"] = submission;
    group.submissionId = submission.id;
    group.submittedById = "demo-student";
    const serialized = serializeGroup(assignmentId, state, group, "student");
    return {
      success: true,
      submission: {
        ...serialized.submission,
        groupId: group.id,
        groupName: group.name,
      },
      message: DEMO_MESSAGE,
    };
  }
  if (isStudent && sub === "group-submission" && method === "GET") {
    // downloadFile() serves a labelled demo .txt; this is only for
    // clients that route the download through demoResponse.
    return { success: true, message: DEMO_MESSAGE };
  }

  /* ---- Peer reviews ---- */
  if (sub === "peer-reviews") {
    const rubric = rubricFor(assignmentId);
    if (isStaff && seg[4] === "allocate" && method === "POST") {
      if (!settings.peerReviewEnabled)
        return fail(
          "Enable peer review for this assignment before allocating reviewers"
        );
      if (Object.keys(assignment.submissions).length < 2)
        return fail(
          "At least 2 submissions are needed before peer reviewers can be allocated"
        );
      const created = allocate(assignmentId, state);
      return {
        success: true,
        createdCount: created.length,
        ...peerTotals(state),
        reviewsPerSubmission: settings.reviewsPerSubmission,
        message: DEMO_MESSAGE,
      };
    }
    if (isStaff && seg.length === 4 && method === "GET") {
      const reviews = state.peerReviews.map((review) => {
        const group = state.groups.find(
          (g) => g.submissionId === review.submissionId
        );
        return {
          id: review.id,
          submissionId: review.submissionId,
          reviewerId: review.reviewerId,
          reviewerName: rosterName(review.reviewerId),
          revieweeId: review.revieweeId,
          revieweeName: rosterName(review.revieweeId),
          groupName: group?.name ?? null,
          status: review.status,
          rubricScores: review.rubricScores,
          totalScore: review.totalScore,
          comment: review.comment,
          allocatedAt: review.allocatedAt,
          completedAt: review.completedAt,
        };
      });
      const bySubmission = new Map<string, typeof reviews>();
      for (const review of reviews) {
        const list = bySubmission.get(review.submissionId) ?? [];
        list.push(review);
        bySubmission.set(review.submissionId, list);
      }
      const perSubmission = [...bySubmission.entries()].map(
        ([submissionId, rows]) => {
          const completed = rows.filter(
            (r) => r.status === "completed" && r.totalScore !== null
          );
          const submission = Object.values(assignment.submissions).find(
            (s) => s.id === submissionId
          );
          return {
            submissionId,
            revieweeName: rows[0].revieweeName,
            groupName: rows[0].groupName,
            reviewCount: rows.length,
            completedCount: completed.length,
            averageScore: completed.length
              ? Math.round(
                  (completed.reduce(
                    (sum, r) => sum + (r.totalScore as number),
                    0
                  ) /
                    completed.length) *
                    10
                ) / 10
              : null,
            staffMarks: submission?.marks ?? null,
          };
        }
      );
      return {
        success: true,
        available: true,
        settings: { ...settings },
        rubric,
        maxMarks: assignment.maxMarks,
        reviews,
        perSubmission,
        message: DEMO_MESSAGE,
      };
    }
    if (isStudent && seg.length === 4 && method === "GET") {
      if (!settings.peerReviewEnabled) {
        return {
          success: true,
          available: true,
          settings: { ...settings },
          rubric,
          maxMarks: assignment.maxMarks,
          reviews: [],
          received: [],
          message: DEMO_MESSAGE,
        };
      }
      const mine = state.peerReviews.filter(
        (review) => review.reviewerId === "demo-student"
      );
      const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
      return {
        success: true,
        available: true,
        settings: { ...settings },
        rubric,
        maxMarks: assignment.maxMarks,
        reviews: mine.map((review, index) => {
          const submission = Object.values(assignment.submissions).find(
            (s) => s.id === review.submissionId
          );
          const ext = submission?.fileName.split(".").pop()?.toLowerCase();
          return {
            id: review.id,
            label: `Anonymous submission ${letters[index] ?? index + 1}`,
            anonymousFileName: ext
              ? `anonymous-submission.${ext}`
              : "anonymous-submission",
            mimeType: submission?.mimeType ?? "application/pdf",
            fileSize: submission?.fileSize ?? 0,
            status: review.status,
            rubricScores: review.rubricScores,
            totalScore: review.totalScore,
            comment: review.comment,
            completedAt: review.completedAt,
          };
        }),
        received: receivedReviews(assignmentId, state),
        message: DEMO_MESSAGE,
      };
    }
    if (isStudent && seg.length === 5 && method === "POST") {
      const review = state.peerReviews.find(
        (r) => r.id === seg[4] && r.reviewerId === "demo-student"
      );
      if (!review) return fail("Peer review not found");
      if (!settings.peerReviewEnabled)
        return fail("Peer review is not enabled for this assignment");
      if (
        settings.peerReviewDeadline &&
        Date.now() > Date.parse(settings.peerReviewDeadline)
      )
        return fail("The peer review deadline has passed");
      const rawScores = Array.isArray(body.rubricScores)
        ? body.rubricScores
        : [];
      const scores = rubric.map((criterion) => {
        const match = rawScores.find((entry) => {
          if (!entry || typeof entry !== "object") return false;
          const row = entry as Record<string, unknown>;
          return (
            row.criterionId === criterion.id ||
            row.id === criterion.id ||
            row.criterion === criterion.criterion
          );
        }) as Record<string, unknown> | undefined;
        const score = Number(match?.score);
        return {
          criterionId: criterion.id,
          criterion: criterion.criterion,
          score: Number.isFinite(score)
            ? Math.max(0, Math.min(score, criterion.points))
            : 0,
          points: criterion.points,
        };
      });
      review.rubricScores = scores;
      review.totalScore =
        Math.round(scores.reduce((sum, s) => sum + s.score, 0) * 100) / 100;
      review.comment =
        typeof body.comment === "string" && body.comment.trim()
          ? body.comment.trim()
          : null;
      review.status = "completed";
      review.completedAt = new Date().toISOString();
      const mine = state.peerReviews.filter(
        (r) => r.reviewerId === "demo-student"
      );
      const index = mine.findIndex((r) => r.id === review.id);
      const submission = Object.values(assignment.submissions).find(
        (s) => s.id === review.submissionId
      );
      const ext = submission?.fileName.split(".").pop()?.toLowerCase();
      return {
        success: true,
        review: {
          id: review.id,
          label: `Anonymous submission ${"ABCDEFGHIJKLMNOPQRSTUVWXYZ"[index] ?? index + 1}`,
          anonymousFileName: ext
            ? `anonymous-submission.${ext}`
            : "anonymous-submission",
          mimeType: submission?.mimeType ?? "application/pdf",
          fileSize: submission?.fileSize ?? 0,
          status: review.status,
          rubricScores: review.rubricScores,
          totalScore: review.totalScore,
          comment: review.comment,
          completedAt: review.completedAt,
        },
        message: DEMO_MESSAGE,
      };
    }
    if (isStudent && seg[5] === "download" && method === "GET") {
      return { success: true, message: DEMO_MESSAGE };
    }
  }

  return fail("Peer review / group action not available (Demo Mode)");
}
