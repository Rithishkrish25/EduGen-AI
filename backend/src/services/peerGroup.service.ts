import { PoolClient } from "pg";
import { pool } from "../config/database";
import { UserRole } from "../types";
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  isUniqueViolation,
} from "../utils/errors";
import {
  evaluateSubmissionTiming,
  validateSubmissionFile,
} from "../utils/classAssignment";
import { isSha256Hex } from "../utils/canvasBundle";
import {
  RubricCriterion,
  RubricScore,
  normalizeRubricScores,
  validateRubricScores,
} from "../utils/phase2Lms";
import {
  DEFAULT_PEER_GROUP_SETTINGS,
  PeerGroupSettings,
  PeerReviewUnit,
  allocatePeerReviews,
  anonymousFileName,
  anonymousLabel,
  isMissingRelationError,
  normalizeGroupName,
  summarizePeerScores,
  validatePeerGroupSettingsPatch,
} from "../utils/peerGroup";
import { isUuid } from "../utils/validation";
import {
  ClassAssignment,
  SubmissionFileInfo,
  eligibleStudentIds,
  getStudentClassAssignment,
  loadStaffAssignment,
} from "./classAssignment.service";
import { notifyUser, notifyUsers } from "./notifications.service";
import { deleteStoredFileByKey } from "./storage.service";

/**
 * Canvas-style peer review + group assignments for Class Assignments
 * (database/028_peer_review_group_assignments.sql).
 *
 * Deploy-before-migration safety: all new state lives in new tables;
 * existing class-assignment queries never touch them. When migration
 * 027 has not been applied yet, read endpoints return defaults with
 * `available: false` and mutations throw PeerGroupUnavailableError
 * (HTTP 503) instead of a raw 42P01/500.
 *
 * Anonymity: student-facing peer-review payloads never contain the
 * reviewee's id/name/register number or original file name — only an
 * "Anonymous submission X" label and a masked file name. Staff
 * payloads include reviewer + reviewee names and scores.
 */

export class PeerGroupUnavailableError extends Error {
  constructor() {
    super(
      "Peer review and group assignments are not available yet. " +
        "Please try again after the latest database update is applied."
    );
  }
}

export type { PeerGroupSettings };

async function safeNotify(fn: () => Promise<unknown>): Promise<void> {
  try {
    await fn();
  } catch (error) {
    console.error("[peer-group] notification failed:", error);
  }
}

/** Run a mutation; translate missing-table into a friendly 503 error. */
async function mutation<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (isMissingRelationError(error)) throw new PeerGroupUnavailableError();
    throw error;
  }
}

/* ------------------------------------------------------------------ */
/* Settings                                                            */
/* ------------------------------------------------------------------ */

interface SettingsRow {
  peer_review_enabled: boolean;
  reviews_per_submission: number;
  peer_review_deadline: Date | string | null;
  group_mode: PeerGroupSettings["groupMode"];
  max_group_size: number;
}

async function loadSettings(
  assignmentId: string
): Promise<{ settings: PeerGroupSettings; available: boolean }> {
  try {
    const result = await pool.query<SettingsRow>(
      `SELECT peer_review_enabled, reviews_per_submission,
              peer_review_deadline, group_mode, max_group_size
       FROM class_assignment_peer_group_settings
       WHERE assignment_id = $1`,
      [assignmentId]
    );
    const row = result.rows[0];
    if (!row) {
      return { settings: { ...DEFAULT_PEER_GROUP_SETTINGS }, available: true };
    }
    return {
      settings: {
        peerReviewEnabled: row.peer_review_enabled,
        reviewsPerSubmission: row.reviews_per_submission,
        peerReviewDeadline: row.peer_review_deadline
          ? new Date(row.peer_review_deadline).toISOString()
          : null,
        groupMode: row.group_mode,
        maxGroupSize: row.max_group_size,
      },
      available: true,
    };
  } catch (error) {
    if (isMissingRelationError(error)) {
      return { settings: { ...DEFAULT_PEER_GROUP_SETTINGS }, available: false };
    }
    throw error;
  }
}

export async function updatePeerGroupSettings(
  assignmentId: string,
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<PeerGroupSettings> {
  await loadStaffAssignment(assignmentId, userId, role);
  return mutation(async () => {
    const { settings: current } = await loadSettings(assignmentId);
    const check = validatePeerGroupSettingsPatch(body, current);
    if (!check.ok) throw new ValidationError(check.error as string);
    const next = check.settings;
    await pool.query(
      `INSERT INTO class_assignment_peer_group_settings
         (assignment_id, peer_review_enabled, reviews_per_submission,
          peer_review_deadline, group_mode, max_group_size)
       VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (assignment_id) DO UPDATE SET
         peer_review_enabled = EXCLUDED.peer_review_enabled,
         reviews_per_submission = EXCLUDED.reviews_per_submission,
         peer_review_deadline = EXCLUDED.peer_review_deadline,
         group_mode = EXCLUDED.group_mode,
         max_group_size = EXCLUDED.max_group_size,
         updated_at = NOW()`,
      [
        assignmentId,
        next.peerReviewEnabled,
        next.reviewsPerSubmission,
        next.peerReviewDeadline,
        next.groupMode,
        next.maxGroupSize,
      ]
    );
    return next;
  });
}

/* ------------------------------------------------------------------ */
/* Groups — shared shapes / queries                                    */
/* ------------------------------------------------------------------ */

export interface GroupMember {
  studentId: string;
  fullName: string;
  registerNumber: string | null;
  role: "leader" | "member";
  isMe?: boolean;
}

export interface GroupSubmissionInfo {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  submittedAt: string;
  submittedById: string | null;
  submittedByName: string | null;
  isLate: boolean;
  status: string;
  marks: number | null;
  feedback: string | null;
}

export interface AssignmentGroup {
  id: string;
  name: string;
  members: GroupMember[];
  memberCount: number;
  isFull: boolean;
  submission: GroupSubmissionInfo | null;
  peerAverageScore: number | null;
  peerReviewCount: number;
  peerCompletedCount: number;
}

interface GroupRow {
  id: string;
  name: string;
  submission_id: string | null;
  file_name: string | null;
  mime_type: string | null;
  file_size: string | null;
  submitted_at: Date | string | null;
  submitted_by: string | null;
  submitted_by_name: string | null;
  is_late: boolean | null;
  submission_status: string | null;
  marks: string | null;
  feedback: string | null;
}

async function loadGroups(
  assignmentId: string,
  maxGroupSize: number,
  viewerStudentId?: string
): Promise<AssignmentGroup[]> {
  const groupsResult = await pool.query<GroupRow>(
    `SELECT g.id, g.name,
       s.id AS submission_id, s.file_name, s.mime_type, s.file_size,
       s.submitted_at, gs.submitted_by,
       submitter.full_name AS submitted_by_name,
       s.is_late, s.status AS submission_status, s.marks, s.feedback
     FROM class_assignment_groups g
     LEFT JOIN class_assignment_group_submissions gs
       ON gs.group_id = g.id AND gs.assignment_id = g.assignment_id
     LEFT JOIN class_assignment_submissions s ON s.id = gs.submission_id
     LEFT JOIN users submitter ON submitter.id = gs.submitted_by
     WHERE g.assignment_id = $1
     ORDER BY g.created_at ASC, g.name ASC`,
    [assignmentId]
  );
  if (groupsResult.rows.length === 0) return [];

  const membersResult = await pool.query<{
    group_id: string;
    student_id: string;
    full_name: string;
    register_number: string | null;
    role: "leader" | "member";
  }>(
    `SELECT m.group_id, m.student_id, u.full_name, u.register_number, m.role
     FROM class_assignment_group_members m
     JOIN users u ON u.id = m.student_id
     WHERE m.assignment_id = $1
     ORDER BY (m.role = 'leader') DESC, u.full_name ASC`,
    [assignmentId]
  );
  const membersByGroup = new Map<string, GroupMember[]>();
  for (const row of membersResult.rows) {
    const list = membersByGroup.get(row.group_id) ?? [];
    list.push({
      studentId: row.student_id,
      fullName: row.full_name,
      registerNumber: row.register_number,
      role: row.role,
      ...(viewerStudentId
        ? { isMe: row.student_id === viewerStudentId }
        : {}),
    });
    membersByGroup.set(row.group_id, list);
  }

  // Peer scores per group submission (staff + group members may see
  // the aggregate; individual reviewers stay anonymous).
  const peerResult = await pool.query<{
    submission_id: string;
    status: string;
    total_score: string | null;
  }>(
    `SELECT submission_id, status, total_score
     FROM class_assignment_peer_reviews WHERE assignment_id = $1`,
    [assignmentId]
  );
  const peerBySubmission = new Map<
    string,
    Array<{ status: string; totalScore: number | null }>
  >();
  for (const row of peerResult.rows) {
    const list = peerBySubmission.get(row.submission_id) ?? [];
    list.push({
      status: row.status,
      totalScore: row.total_score === null ? null : Number(row.total_score),
    });
    peerBySubmission.set(row.submission_id, list);
  }

  return groupsResult.rows.map((row) => {
    const members = membersByGroup.get(row.id) ?? [];
    const peer = row.submission_id
      ? summarizePeerScores(peerBySubmission.get(row.submission_id) ?? [])
      : { reviewCount: 0, completedCount: 0, averageScore: null };
    return {
      id: row.id,
      name: row.name,
      members,
      memberCount: members.length,
      isFull: members.length >= maxGroupSize,
      submission:
        row.submission_id === null
          ? null
          : {
              id: row.submission_id,
              fileName: row.file_name as string,
              mimeType: row.mime_type as string,
              fileSize: Number(row.file_size),
              submittedAt: new Date(row.submitted_at as Date | string).toISOString(),
              submittedById: row.submitted_by,
              submittedByName: row.submitted_by_name,
              isLate: Boolean(row.is_late),
              status: row.submission_status as string,
              marks: row.marks === null ? null : Number(row.marks),
              feedback: row.feedback,
            },
      peerAverageScore: peer.averageScore,
      peerReviewCount: peer.reviewCount,
      peerCompletedCount: peer.completedCount,
    };
  });
}

async function peerTotals(assignmentId: string): Promise<{
  allocatedCount: number;
  completedCount: number;
  submissionCount: number;
}> {
  const result = await pool.query<{
    allocated: number;
    completed: number;
    submissions: number;
  }>(
    `SELECT COUNT(*)::int AS allocated,
       COUNT(*) FILTER (WHERE status = 'completed')::int AS completed,
       COUNT(DISTINCT submission_id)::int AS submissions
     FROM class_assignment_peer_reviews WHERE assignment_id = $1`,
    [assignmentId]
  );
  const row = result.rows[0];
  return {
    allocatedCount: row?.allocated ?? 0,
    completedCount: row?.completed ?? 0,
    submissionCount: row?.submissions ?? 0,
  };
}

/* ------------------------------------------------------------------ */
/* Overviews                                                           */
/* ------------------------------------------------------------------ */

export interface StaffPeerGroupOverview {
  available: boolean;
  settings: PeerGroupSettings;
  groups: AssignmentGroup[];
  ungroupedStudents: Array<{
    studentId: string;
    fullName: string;
    registerNumber: string | null;
  }>;
  peer: { allocatedCount: number; completedCount: number; submissionCount: number };
}

export async function getStaffPeerGroupOverview(
  assignmentId: string,
  userId: string,
  role: UserRole
): Promise<StaffPeerGroupOverview> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);
  const { settings, available } = await loadSettings(assignmentId);
  if (!available) {
    return {
      available,
      settings,
      groups: [],
      ungroupedStudents: [],
      peer: { allocatedCount: 0, completedCount: 0, submissionCount: 0 },
    };
  }
  const groups = await loadGroups(assignmentId, settings.maxGroupSize);
  const groupedIds = new Set(
    groups.flatMap((group) => group.members.map((member) => member.studentId))
  );
  const eligibleIds = await eligibleStudentIds(assignment.subjectId);
  const ungroupedIds = eligibleIds.filter((id) => !groupedIds.has(id));
  let ungroupedStudents: StaffPeerGroupOverview["ungroupedStudents"] = [];
  if (ungroupedIds.length > 0) {
    const result = await pool.query<{
      id: string;
      full_name: string;
      register_number: string | null;
    }>(
      `SELECT id, full_name, register_number FROM users
       WHERE id = ANY($1::uuid[]) ORDER BY full_name ASC`,
      [ungroupedIds]
    );
    ungroupedStudents = result.rows.map((row) => ({
      studentId: row.id,
      fullName: row.full_name,
      registerNumber: row.register_number,
    }));
  }
  return {
    available,
    settings,
    groups,
    ungroupedStudents,
    peer: await peerTotals(assignmentId),
  };
}

export interface StudentPeerGroupOverview {
  available: boolean;
  settings: PeerGroupSettings;
  groups: AssignmentGroup[];
  myGroupId: string | null;
  peer: {
    assignedToMe: number;
    completedByMe: number;
    receivedCount: number;
    receivedAverageScore: number | null;
  };
}

export async function getStudentPeerGroupOverview(
  assignmentId: string,
  studentId: string
): Promise<StudentPeerGroupOverview> {
  await getStudentClassAssignment(assignmentId, studentId);
  const { settings, available } = await loadSettings(assignmentId);
  const emptyPeer = {
    assignedToMe: 0,
    completedByMe: 0,
    receivedCount: 0,
    receivedAverageScore: null,
  };
  if (!available) {
    return { available, settings, groups: [], myGroupId: null, peer: emptyPeer };
  }
  const allGroups = await loadGroups(assignmentId, settings.maxGroupSize, studentId);
  const myGroup =
    allGroups.find((group) =>
      group.members.some((member) => member.studentId === studentId)
    ) ?? null;
  // Groups are only listed while group mode is on (or the student is
  // already in one, e.g. staff switched the mode off afterwards).
  const groups =
    settings.groupMode !== "none" || myGroup ? allGroups : [];
  // Students see member names (needed to pick a group) but not
  // register numbers of classmates.
  for (const group of groups) {
    for (const member of group.members) member.registerNumber = null;
    if (group.submission && group.id !== myGroup?.id) {
      // Other groups' submission details/marks are not classmates' business.
      group.submission = {
        ...group.submission,
        fileName: "Group submission",
        submittedById: null,
        submittedByName: null,
        marks: null,
        feedback: null,
      };
      group.peerAverageScore = null;
    }
  }

  const peerResult = await pool.query<{
    assigned_to_me: number;
    completed_by_me: number;
  }>(
    `SELECT COUNT(*)::int AS assigned_to_me,
       COUNT(*) FILTER (WHERE status = 'completed')::int AS completed_by_me
     FROM class_assignment_peer_reviews
     WHERE assignment_id = $1 AND reviewer_student_id = $2`,
    [assignmentId, studentId]
  );
  const received = await receivedPeerReviews(assignmentId, studentId);
  const receivedSummary = summarizePeerScores(
    received.map((review) => ({
      status: "completed",
      totalScore: review.totalScore,
    }))
  );
  return {
    available,
    settings,
    groups,
    myGroupId: myGroup?.id ?? null,
    peer: {
      assignedToMe: peerResult.rows[0]?.assigned_to_me ?? 0,
      completedByMe: peerResult.rows[0]?.completed_by_me ?? 0,
      receivedCount: receivedSummary.completedCount,
      receivedAverageScore: receivedSummary.averageScore,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Group management                                                    */
/* ------------------------------------------------------------------ */

async function assertEligibleMembers(
  assignment: ClassAssignment,
  memberIds: string[]
): Promise<void> {
  if (memberIds.length === 0) return;
  const eligible = new Set(await eligibleStudentIds(assignment.subjectId));
  const invalid = memberIds.filter((id) => !eligible.has(id));
  if (invalid.length > 0) {
    throw new ValidationError(
      "Some selected students are not eligible for this assignment's subject"
    );
  }
}

function parseMemberIds(value: unknown): string[] {
  if (value === undefined || value === null) return [];
  if (!Array.isArray(value) || value.some((id) => !isUuid(id))) {
    throw new ValidationError("memberIds must be an array of student ids");
  }
  return [...new Set(value as string[])];
}

async function insertGroup(
  client: PoolClient,
  assignmentId: string,
  name: string,
  createdBy: string,
  memberIds: string[],
  leaderId?: string
): Promise<string> {
  let groupId: string;
  try {
    const result = await client.query<{ id: string }>(
      `INSERT INTO class_assignment_groups (assignment_id, name, created_by)
       VALUES ($1, $2, $3) RETURNING id`,
      [assignmentId, name, createdBy]
    );
    groupId = result.rows[0].id;
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw new ConflictError(`A group named "${name}" already exists`);
    }
    throw error;
  }
  for (const memberId of memberIds) {
    try {
      await client.query(
        `INSERT INTO class_assignment_group_members
           (group_id, assignment_id, student_id, role)
         VALUES ($1, $2, $3, $4)`,
        [groupId, assignmentId, memberId, memberId === leaderId ? "leader" : "member"]
      );
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ConflictError(
          "One of the selected students is already in a group for this assignment"
        );
      }
      throw error;
    }
  }
  return groupId;
}

export async function createGroupAsStaff(
  assignmentId: string,
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<AssignmentGroup> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);
  const name = normalizeGroupName(body.name);
  if (!name) throw new ValidationError("Group name is required (max 120 characters)");
  const memberIds = parseMemberIds(body.memberIds);
  return mutation(async () => {
    const { settings } = await loadSettings(assignmentId);
    if (settings.groupMode === "none") {
      throw new ValidationError(
        "Enable group assignments (staff-assigned or self sign-up) before creating groups"
      );
    }
    if (memberIds.length > settings.maxGroupSize) {
      throw new ValidationError(
        `A group can have at most ${settings.maxGroupSize} members`
      );
    }
    await assertEligibleMembers(assignment, memberIds);
    const client = await pool.connect();
    let groupId: string;
    try {
      await client.query("BEGIN");
      groupId = await insertGroup(client, assignmentId, name, userId, memberIds);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    const groups = await loadGroups(assignmentId, settings.maxGroupSize);
    return groups.find((group) => group.id === groupId) as AssignmentGroup;
  });
}

export async function deleteGroupAsStaff(
  assignmentId: string,
  groupId: string,
  userId: string,
  role: UserRole
): Promise<void> {
  await loadStaffAssignment(assignmentId, userId, role);
  return mutation(async () => {
    const submitted = await pool.query(
      `SELECT 1 FROM class_assignment_group_submissions WHERE group_id = $1`,
      [groupId]
    );
    if ((submitted.rowCount ?? 0) > 0) {
      throw new ValidationError(
        "This group has already submitted; it cannot be deleted"
      );
    }
    const result = await pool.query(
      `DELETE FROM class_assignment_groups WHERE id = $1 AND assignment_id = $2`,
      [groupId, assignmentId]
    );
    if ((result.rowCount ?? 0) === 0) throw new NotFoundError("Group not found");
  });
}

export async function addGroupMemberAsStaff(
  assignmentId: string,
  groupId: string,
  userId: string,
  role: UserRole,
  body: Record<string, unknown>
): Promise<AssignmentGroup> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);
  if (!isUuid(body.studentId)) throw new ValidationError("Invalid studentId");
  const studentId = body.studentId;
  return mutation(async () => {
    const { settings } = await loadSettings(assignmentId);
    await assertEligibleMembers(assignment, [studentId]);
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const group = await client.query<{ id: string }>(
        `SELECT id FROM class_assignment_groups
         WHERE id = $1 AND assignment_id = $2 FOR UPDATE`,
        [groupId, assignmentId]
      );
      if (!group.rows[0]) throw new NotFoundError("Group not found");
      const count = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM class_assignment_group_members
         WHERE group_id = $1`,
        [groupId]
      );
      if ((count.rows[0]?.count ?? 0) >= settings.maxGroupSize) {
        throw new ValidationError(
          `This group is full (max ${settings.maxGroupSize} members)`
        );
      }
      try {
        await client.query(
          `INSERT INTO class_assignment_group_members
             (group_id, assignment_id, student_id, role)
           VALUES ($1, $2, $3, 'member')`,
          [groupId, assignmentId, studentId]
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(
            "This student is already in a group for this assignment"
          );
        }
        throw error;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    const groups = await loadGroups(assignmentId, settings.maxGroupSize);
    return groups.find((group) => group.id === groupId) as AssignmentGroup;
  });
}

export async function removeGroupMemberAsStaff(
  assignmentId: string,
  groupId: string,
  studentId: string,
  userId: string,
  role: UserRole
): Promise<void> {
  await loadStaffAssignment(assignmentId, userId, role);
  return mutation(async () => {
    const result = await pool.query(
      `DELETE FROM class_assignment_group_members
       WHERE group_id = $1 AND assignment_id = $2 AND student_id = $3`,
      [groupId, assignmentId, studentId]
    );
    if ((result.rowCount ?? 0) === 0) {
      throw new NotFoundError("Student is not a member of this group");
    }
  });
}

/* ------------------------------------------------------------------ */
/* Student group actions                                               */
/* ------------------------------------------------------------------ */

async function myGroupId(
  assignmentId: string,
  studentId: string
): Promise<string | null> {
  const result = await pool.query<{ group_id: string }>(
    `SELECT group_id FROM class_assignment_group_members
     WHERE assignment_id = $1 AND student_id = $2`,
    [assignmentId, studentId]
  );
  return result.rows[0]?.group_id ?? null;
}

export async function createGroupAsStudent(
  assignmentId: string,
  studentId: string,
  body: Record<string, unknown>
): Promise<AssignmentGroup> {
  await getStudentClassAssignment(assignmentId, studentId);
  const name = normalizeGroupName(body.name);
  if (!name) throw new ValidationError("Group name is required (max 120 characters)");
  return mutation(async () => {
    const { settings } = await loadSettings(assignmentId);
    if (settings.groupMode !== "self_signup") {
      throw new ValidationError(
        settings.groupMode === "staff_assigned"
          ? "Groups for this assignment are assigned by your faculty"
          : "This is not a group assignment"
      );
    }
    if (await myGroupId(assignmentId, studentId)) {
      throw new ConflictError("You are already in a group for this assignment");
    }
    const client = await pool.connect();
    let groupId: string;
    try {
      await client.query("BEGIN");
      groupId = await insertGroup(
        client,
        assignmentId,
        name,
        studentId,
        [studentId],
        studentId
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    const groups = await loadGroups(assignmentId, settings.maxGroupSize, studentId);
    return groups.find((group) => group.id === groupId) as AssignmentGroup;
  });
}

export async function joinGroupAsStudent(
  assignmentId: string,
  groupId: string,
  studentId: string
): Promise<AssignmentGroup> {
  await getStudentClassAssignment(assignmentId, studentId);
  return mutation(async () => {
    const { settings } = await loadSettings(assignmentId);
    if (settings.groupMode !== "self_signup") {
      throw new ValidationError(
        settings.groupMode === "staff_assigned"
          ? "Groups for this assignment are assigned by your faculty"
          : "This is not a group assignment"
      );
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const group = await client.query<{ id: string }>(
        `SELECT id FROM class_assignment_groups
         WHERE id = $1 AND assignment_id = $2 FOR UPDATE`,
        [groupId, assignmentId]
      );
      if (!group.rows[0]) throw new NotFoundError("Group not found");
      const count = await client.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM class_assignment_group_members
         WHERE group_id = $1`,
        [groupId]
      );
      if ((count.rows[0]?.count ?? 0) >= settings.maxGroupSize) {
        throw new ValidationError(
          `This group is full (max ${settings.maxGroupSize} members)`
        );
      }
      try {
        await client.query(
          `INSERT INTO class_assignment_group_members
             (group_id, assignment_id, student_id, role)
           VALUES ($1, $2, $3, 'member')`,
          [groupId, assignmentId, studentId]
        );
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new ConflictError(
            "You are already in a group for this assignment. Leave it first to join another."
          );
        }
        throw error;
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
    const groups = await loadGroups(assignmentId, settings.maxGroupSize, studentId);
    return groups.find((group) => group.id === groupId) as AssignmentGroup;
  });
}

export async function leaveGroupAsStudent(
  assignmentId: string,
  groupId: string,
  studentId: string
): Promise<void> {
  await getStudentClassAssignment(assignmentId, studentId);
  return mutation(async () => {
    const { settings } = await loadSettings(assignmentId);
    if (settings.groupMode !== "self_signup") {
      throw new ValidationError(
        "Only self sign-up groups can be left; ask your faculty to change your group"
      );
    }
    const submitted = await pool.query(
      `SELECT 1 FROM class_assignment_group_submissions WHERE group_id = $1`,
      [groupId]
    );
    if ((submitted.rowCount ?? 0) > 0) {
      throw new ValidationError(
        "Your group has already submitted, so membership is locked"
      );
    }
    const result = await pool.query(
      `DELETE FROM class_assignment_group_members
       WHERE group_id = $1 AND assignment_id = $2 AND student_id = $3`,
      [groupId, assignmentId, studentId]
    );
    if ((result.rowCount ?? 0) === 0) {
      throw new NotFoundError("You are not a member of this group");
    }
  });
}

/* ------------------------------------------------------------------ */
/* Group submission — one submission per group                         */
/* ------------------------------------------------------------------ */

export interface GroupSubmissionFileInput {
  originalName: string;
  storedFileName: string;
  mimeType: string;
  fileSize: number;
  fileHash?: string | null;
}

/** Pre-upload gate so the controller can reject before multer writes. */
export async function assertStudentCanGroupSubmit(
  assignmentId: string,
  studentId: string
): Promise<ClassAssignment> {
  const { assignment } = await getStudentClassAssignment(assignmentId, studentId);
  try {
    const { settings } = await loadSettings(assignmentId);
    if (settings.groupMode === "none") {
      throw new ValidationError("This is not a group assignment");
    }
    if (!(await myGroupId(assignmentId, studentId))) {
      throw new ValidationError(
        "Join a group first — one submission is made per group"
      );
    }
  } catch (error) {
    if (isMissingRelationError(error)) throw new PeerGroupUnavailableError();
    throw error;
  }
  const timing = evaluateSubmissionTiming({
    deadline: assignment.deadline,
    now: new Date(),
    allowLate: assignment.allowLate,
  });
  if (!timing.allowed) throw new ValidationError(timing.error as string);
  return assignment;
}

export async function submitGroupAssignment(
  assignmentId: string,
  studentId: string,
  file: GroupSubmissionFileInput
): Promise<GroupSubmissionInfo & { groupId: string; groupName: string }> {
  const { assignment } = await getStudentClassAssignment(assignmentId, studentId);
  return mutation(async () => {
    const { settings } = await loadSettings(assignmentId);
    if (settings.groupMode === "none") {
      throw new ValidationError("This is not a group assignment");
    }
    const groupId = await myGroupId(assignmentId, studentId);
    if (!groupId) {
      throw new ValidationError(
        "Join a group first — one submission is made per group"
      );
    }
    const now = new Date();
    const timing = evaluateSubmissionTiming({
      deadline: assignment.deadline,
      now,
      allowLate: assignment.allowLate,
    });
    if (!timing.allowed) throw new ValidationError(timing.error as string);
    const fileCheck = validateSubmissionFile({
      fileName: file.originalName,
      mimeType: file.mimeType,
      fileSize: file.fileSize,
      allowedTypes: assignment.allowedTypes,
    });
    if (!fileCheck.ok) throw new ValidationError(fileCheck.error as string);

    const client = await pool.connect();
    const replacedStoredKeys: string[] = [];
    let submissionId: string;
    let groupName = "";
    try {
      await client.query("BEGIN");
      // Lock the group row so two members cannot race two submissions.
      const group = await client.query<{ name: string }>(
        `SELECT name FROM class_assignment_groups
         WHERE id = $1 AND assignment_id = $2 FOR UPDATE`,
        [groupId, assignmentId]
      );
      if (!group.rows[0]) throw new NotFoundError("Group not found");
      groupName = group.rows[0].name;

      const existingLink = await client.query<{
        submission_id: string;
        stored_file_name: string;
      }>(
        `SELECT gs.submission_id, s.stored_file_name
         FROM class_assignment_group_submissions gs
         JOIN class_assignment_submissions s ON s.id = gs.submission_id
         WHERE gs.group_id = $1`,
        [groupId]
      );
      // A submission row already owned by this student (individual
      // submit, or a previous group upload by them) is reused so the
      // unique (assignment_id, student_id) constraint is honoured.
      const ownRow = await client.query<{
        id: string;
        stored_file_name: string;
      }>(
        `SELECT id, stored_file_name FROM class_assignment_submissions
         WHERE assignment_id = $1 AND student_id = $2 FOR UPDATE`,
        [assignmentId, studentId]
      );
      // Edge: staff moved this student to a new group after they had
      // uploaded their old group's submission. That row still belongs
      // to the old group and cannot be reused here.
      if (ownRow.rows[0]) {
        const otherLink = await client.query(
          `SELECT 1 FROM class_assignment_group_submissions
           WHERE submission_id = $1 AND group_id <> $2`,
          [ownRow.rows[0].id, groupId]
        );
        if ((otherLink.rowCount ?? 0) > 0) {
          throw new ValidationError(
            "Your existing submission belongs to another group. " +
              "Ask your faculty to sort out group membership before submitting."
          );
        }
      }

      const fileValues = [
        file.originalName.slice(0, 500),
        file.storedFileName,
        file.mimeType,
        file.fileSize,
        isSha256Hex(file.fileHash) ? file.fileHash : null,
        now.toISOString(),
        timing.isLate,
      ];
      if (ownRow.rows[0]) {
        submissionId = ownRow.rows[0].id;
        if (ownRow.rows[0].stored_file_name !== file.storedFileName) {
          replacedStoredKeys.push(ownRow.rows[0].stored_file_name);
        }
        await client.query(
          `UPDATE class_assignment_submissions SET
             file_name = $1, stored_file_name = $2, mime_type = $3,
             file_size = $4, file_hash = $5, submitted_at = $6,
             is_late = $7, status = 'submitted', marks = NULL,
             feedback = NULL, rubric_scores = NULL, graded_at = NULL,
             graded_by = NULL, updated_at = NOW()
           WHERE id = $8`,
          [...fileValues, submissionId]
        );
      } else {
        const inserted = await client.query<{ id: string }>(
          `INSERT INTO class_assignment_submissions
             (assignment_id, student_id, file_name, stored_file_name,
              mime_type, file_size, file_hash, submitted_at, is_late, status)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'submitted')
           RETURNING id`,
          [assignmentId, studentId, ...fileValues]
        );
        submissionId = inserted.rows[0].id;
      }

      // Replace any previous group submission row owned by another
      // member (its peer-review allocations cascade away with it —
      // resubmitting new work invalidates reviews of the old file).
      const previousSubmissionId = existingLink.rows[0]?.submission_id;
      if (previousSubmissionId && previousSubmissionId !== submissionId) {
        replacedStoredKeys.push(existingLink.rows[0].stored_file_name);
        await client.query(
          `DELETE FROM class_assignment_group_submissions WHERE group_id = $1`,
          [groupId]
        );
        await client.query(
          `DELETE FROM class_assignment_submissions WHERE id = $1`,
          [previousSubmissionId]
        );
      }
      await client.query(
        `INSERT INTO class_assignment_group_submissions
           (assignment_id, group_id, submission_id, submitted_by)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (group_id) DO UPDATE SET
           submission_id = EXCLUDED.submission_id,
           submitted_by = EXCLUDED.submitted_by,
           updated_at = NOW()`,
        [assignmentId, groupId, submissionId, studentId]
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }

    for (const key of replacedStoredKeys) {
      if (key !== file.storedFileName) {
        await deleteStoredFileByKey(key).catch(() => undefined);
      }
    }

    const groups = await loadGroups(assignmentId, settings.maxGroupSize, studentId);
    const mine = groups.find((group) => group.id === groupId);
    await safeNotify(async () => {
      await notifyUser(assignment.staffId, {
        type: "general",
        title: `Group submission: ${assignment.title}`,
        body: `${groupName} submitted${timing.isLate ? " (late)" : ""}.`,
        link: `/staff/class-assignments/${assignment.id}`,
      });
      const memberIds = (mine?.members ?? [])
        .map((member) => member.studentId)
        .filter((id) => id !== studentId);
      await notifyUsers(memberIds, {
        type: "general",
        title: `Group submission updated: ${assignment.title}`,
        body: `Your group ${groupName} has a submission on file.`,
        link: `/student/class-assignments/${assignment.id}`,
      });
    });
    return {
      ...(mine?.submission as GroupSubmissionInfo),
      groupId,
      groupName,
    };
  });
}

export async function getGroupSubmissionFileForStudent(
  assignmentId: string,
  studentId: string
): Promise<SubmissionFileInfo> {
  await getStudentClassAssignment(assignmentId, studentId);
  return mutation(async () => {
    const groupId = await myGroupId(assignmentId, studentId);
    if (!groupId) throw new NotFoundError("You are not in a group yet");
    const result = await pool.query<{
      stored_file_name: string;
      file_name: string;
      mime_type: string;
      file_size: string;
    }>(
      `SELECT s.stored_file_name, s.file_name, s.mime_type, s.file_size
       FROM class_assignment_group_submissions gs
       JOIN class_assignment_submissions s ON s.id = gs.submission_id
       WHERE gs.group_id = $1 AND gs.assignment_id = $2`,
      [groupId, assignmentId]
    );
    if (!result.rows[0]) {
      throw new NotFoundError("Your group has not submitted yet");
    }
    const row = result.rows[0];
    return {
      storedFileName: row.stored_file_name,
      fileName: row.file_name,
      mimeType: row.mime_type,
      fileSize: Number(row.file_size),
    };
  });
}

/* ------------------------------------------------------------------ */
/* Peer review                                                         */
/* ------------------------------------------------------------------ */

/** Assignment rubric, or a single Overall criterion when none is set. */
export function effectivePeerRubric(
  assignment: ClassAssignment
): RubricCriterion[] {
  if (assignment.rubric.length > 0) return assignment.rubric;
  return [
    { id: "overall", criterion: "Overall", points: assignment.maxMarks },
  ];
}

export async function allocatePeerReviewsForAssignment(
  assignmentId: string,
  userId: string,
  role: UserRole
): Promise<{
  createdCount: number;
  allocatedCount: number;
  completedCount: number;
  submissionCount: number;
  reviewsPerSubmission: number;
}> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);
  return mutation(async () => {
    const { settings } = await loadSettings(assignmentId);
    if (!settings.peerReviewEnabled) {
      throw new ValidationError(
        "Enable peer review for this assignment before allocating reviewers"
      );
    }
    const submissions = await pool.query<{
      id: string;
      student_id: string;
      group_id: string | null;
    }>(
      `SELECT s.id, s.student_id, gs.group_id
       FROM class_assignment_submissions s
       LEFT JOIN class_assignment_group_submissions gs
         ON gs.submission_id = s.id
       WHERE s.assignment_id = $1
       ORDER BY s.submitted_at ASC`,
      [assignmentId]
    );
    if (submissions.rows.length < 2) {
      throw new ValidationError(
        "At least 2 submissions are needed before peer reviewers can be allocated"
      );
    }
    // Group members of a group submission all review other work, and
    // none of them may review their own group's submission.
    const membersByGroup = new Map<string, string[]>();
    if (settings.groupMode !== "none") {
      const members = await pool.query<{ group_id: string; student_id: string }>(
        `SELECT group_id, student_id FROM class_assignment_group_members
         WHERE assignment_id = $1`,
        [assignmentId]
      );
      for (const row of members.rows) {
        const list = membersByGroup.get(row.group_id) ?? [];
        list.push(row.student_id);
        membersByGroup.set(row.group_id, list);
      }
    }
    const units: PeerReviewUnit[] = submissions.rows.map((row) => ({
      submissionId: row.id,
      ownerId: row.student_id,
      excludedReviewerIds: row.group_id
        ? [...(membersByGroup.get(row.group_id) ?? []), row.student_id]
        : [row.student_id],
    }));
    const reviewerPool = [
      ...new Set(units.flatMap((unit) => unit.excludedReviewerIds ?? [unit.ownerId])),
    ];
    if (reviewerPool.length < 2) {
      throw new ValidationError(
        "At least 2 students who submitted are needed for peer review"
      );
    }
    const existing = await pool.query<{
      submission_id: string;
      reviewer_student_id: string;
    }>(
      `SELECT submission_id, reviewer_student_id
       FROM class_assignment_peer_reviews WHERE assignment_id = $1`,
      [assignmentId]
    );
    const allocations = allocatePeerReviews({
      units,
      reviewerIds: reviewerPool,
      reviewsPerSubmission: settings.reviewsPerSubmission,
      existing: existing.rows.map((row) => ({
        submissionId: row.submission_id,
        reviewerId: row.reviewer_student_id,
      })),
      // Stable per assignment so top-ups stay reproducible.
      seed: [...assignmentId].reduce(
        (sum, char) => (sum * 31 + char.charCodeAt(0)) >>> 0,
        7
      ),
    });

    let createdCount = 0;
    const newReviewerIds = new Set<string>();
    for (const allocation of allocations) {
      const inserted = await pool.query(
        `INSERT INTO class_assignment_peer_reviews
           (assignment_id, submission_id, reviewer_student_id, reviewee_student_id)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (assignment_id, reviewer_student_id, submission_id)
         DO NOTHING`,
        [
          assignmentId,
          allocation.submissionId,
          allocation.reviewerId,
          allocation.revieweeId,
        ]
      );
      if ((inserted.rowCount ?? 0) > 0) {
        createdCount += 1;
        newReviewerIds.add(allocation.reviewerId);
      }
    }
    if (createdCount > 0) {
      await safeNotify(() =>
        notifyUsers([...newReviewerIds], {
          type: "general",
          title: `Peer review assigned: ${assignment.title}`,
          body: settings.peerReviewDeadline
            ? `Please review your assigned anonymous submission(s) by ${settings.peerReviewDeadline}.`
            : "Please review your assigned anonymous submission(s).",
          link: `/student/assignments/${assignment.id}/peer-review`,
        })
      );
    }
    const totals = await peerTotals(assignmentId);
    return {
      createdCount,
      ...totals,
      reviewsPerSubmission: settings.reviewsPerSubmission,
    };
  });
}

export interface StaffPeerReview {
  id: string;
  submissionId: string;
  reviewerId: string;
  reviewerName: string;
  revieweeId: string | null;
  revieweeName: string | null;
  groupName: string | null;
  status: "assigned" | "completed";
  rubricScores: RubricScore[];
  totalScore: number | null;
  comment: string | null;
  allocatedAt: string;
  completedAt: string | null;
}

export async function listPeerReviewsForStaff(
  assignmentId: string,
  userId: string,
  role: UserRole
): Promise<{
  available: boolean;
  settings: PeerGroupSettings;
  rubric: RubricCriterion[];
  maxMarks: number;
  reviews: StaffPeerReview[];
  perSubmission: Array<{
    submissionId: string;
    revieweeName: string | null;
    groupName: string | null;
    reviewCount: number;
    completedCount: number;
    averageScore: number | null;
    staffMarks: number | null;
  }>;
}> {
  const assignment = await loadStaffAssignment(assignmentId, userId, role);
  const { settings, available } = await loadSettings(assignmentId);
  const base = {
    available,
    settings,
    rubric: effectivePeerRubric(assignment),
    maxMarks: assignment.maxMarks,
    reviews: [] as StaffPeerReview[],
    perSubmission: [] as Array<{
      submissionId: string;
      revieweeName: string | null;
      groupName: string | null;
      reviewCount: number;
      completedCount: number;
      averageScore: number | null;
      staffMarks: number | null;
    }>,
  };
  if (!available) return base;

  const result = await pool.query<{
    id: string;
    submission_id: string;
    reviewer_student_id: string;
    reviewer_name: string;
    reviewee_student_id: string | null;
    reviewee_name: string | null;
    group_name: string | null;
    status: "assigned" | "completed";
    rubric_scores: unknown;
    total_score: string | null;
    comment: string | null;
    allocated_at: Date | string;
    completed_at: Date | string | null;
    staff_marks: string | null;
  }>(
    `SELECT pr.id, pr.submission_id, pr.reviewer_student_id,
       reviewer.full_name AS reviewer_name,
       pr.reviewee_student_id, reviewee.full_name AS reviewee_name,
       g.name AS group_name, pr.status, pr.rubric_scores,
       pr.total_score, pr.comment, pr.allocated_at, pr.completed_at,
       s.marks AS staff_marks
     FROM class_assignment_peer_reviews pr
     JOIN users reviewer ON reviewer.id = pr.reviewer_student_id
     LEFT JOIN users reviewee ON reviewee.id = pr.reviewee_student_id
     JOIN class_assignment_submissions s ON s.id = pr.submission_id
     LEFT JOIN class_assignment_group_submissions gs
       ON gs.submission_id = pr.submission_id
     LEFT JOIN class_assignment_groups g ON g.id = gs.group_id
     WHERE pr.assignment_id = $1
     ORDER BY reviewee.full_name ASC NULLS LAST, reviewer.full_name ASC`,
    [assignmentId]
  );
  const reviews: StaffPeerReview[] = result.rows.map((row) => ({
    id: row.id,
    submissionId: row.submission_id,
    reviewerId: row.reviewer_student_id,
    reviewerName: row.reviewer_name,
    revieweeId: row.reviewee_student_id,
    revieweeName: row.reviewee_name,
    groupName: row.group_name,
    status: row.status,
    rubricScores: normalizeRubricScores(row.rubric_scores),
    totalScore: row.total_score === null ? null : Number(row.total_score),
    comment: row.comment,
    allocatedAt: new Date(row.allocated_at).toISOString(),
    completedAt: row.completed_at
      ? new Date(row.completed_at).toISOString()
      : null,
  }));

  const bySubmission = new Map<string, typeof result.rows>();
  for (const row of result.rows) {
    const list = bySubmission.get(row.submission_id) ?? [];
    list.push(row);
    bySubmission.set(row.submission_id, list);
  }
  const perSubmission = [...bySubmission.entries()].map(
    ([submissionId, rows]) => {
      const summary = summarizePeerScores(
        rows.map((row) => ({
          status: row.status,
          totalScore: row.total_score === null ? null : Number(row.total_score),
        }))
      );
      return {
        submissionId,
        revieweeName: rows[0].reviewee_name,
        groupName: rows[0].group_name,
        reviewCount: summary.reviewCount,
        completedCount: summary.completedCount,
        averageScore: summary.averageScore,
        staffMarks:
          rows[0].staff_marks === null ? null : Number(rows[0].staff_marks),
      };
    }
  );
  return { ...base, reviews, perSubmission };
}

export interface StudentPeerReviewTask {
  id: string;
  /** Anonymous label only — never the reviewee's identity. */
  label: string;
  anonymousFileName: string;
  mimeType: string;
  fileSize: number;
  status: "assigned" | "completed";
  rubricScores: RubricScore[];
  totalScore: number | null;
  comment: string | null;
  completedAt: string | null;
}

export interface ReceivedPeerReview {
  rubricScores: RubricScore[];
  totalScore: number | null;
  comment: string | null;
  completedAt: string | null;
}

/**
 * Completed peer feedback on the student's own work (their individual
 * submission, or their group's submission). Reviewer identity is
 * never included.
 */
async function receivedPeerReviews(
  assignmentId: string,
  studentId: string
): Promise<ReceivedPeerReview[]> {
  const result = await pool.query<{
    rubric_scores: unknown;
    total_score: string | null;
    comment: string | null;
    completed_at: Date | string | null;
  }>(
    `SELECT pr.rubric_scores, pr.total_score, pr.comment, pr.completed_at
     FROM class_assignment_peer_reviews pr
     JOIN class_assignment_submissions s ON s.id = pr.submission_id
     LEFT JOIN class_assignment_group_submissions gs
       ON gs.submission_id = pr.submission_id
     WHERE pr.assignment_id = $1 AND pr.status = 'completed'
       AND pr.reviewer_student_id <> $2
       AND (s.student_id = $2
            OR EXISTS (SELECT 1 FROM class_assignment_group_members m
                       WHERE m.group_id = gs.group_id
                         AND m.student_id = $2))
     ORDER BY pr.completed_at ASC`,
    [assignmentId, studentId]
  );
  return result.rows.map((row) => ({
    rubricScores: normalizeRubricScores(row.rubric_scores),
    totalScore: row.total_score === null ? null : Number(row.total_score),
    comment: row.comment,
    completedAt: row.completed_at
      ? new Date(row.completed_at).toISOString()
      : null,
  }));
}

export async function listPeerReviewsForStudent(
  assignmentId: string,
  studentId: string
): Promise<{
  available: boolean;
  settings: PeerGroupSettings;
  rubric: RubricCriterion[];
  maxMarks: number;
  reviews: StudentPeerReviewTask[];
  received: ReceivedPeerReview[];
}> {
  const { assignment } = await getStudentClassAssignment(assignmentId, studentId);
  const { settings, available } = await loadSettings(assignmentId);
  const base = {
    available,
    settings,
    rubric: effectivePeerRubric(assignment),
    maxMarks: assignment.maxMarks,
    reviews: [] as StudentPeerReviewTask[],
    received: [] as ReceivedPeerReview[],
  };
  if (!available || !settings.peerReviewEnabled) return base;

  const result = await pool.query<{
    id: string;
    file_name: string;
    mime_type: string;
    file_size: string;
    status: "assigned" | "completed";
    rubric_scores: unknown;
    total_score: string | null;
    comment: string | null;
    completed_at: Date | string | null;
  }>(
    `SELECT pr.id, s.file_name, s.mime_type, s.file_size, pr.status,
       pr.rubric_scores, pr.total_score, pr.comment, pr.completed_at
     FROM class_assignment_peer_reviews pr
     JOIN class_assignment_submissions s ON s.id = pr.submission_id
     WHERE pr.assignment_id = $1 AND pr.reviewer_student_id = $2
     ORDER BY pr.allocated_at ASC, pr.id ASC`,
    [assignmentId, studentId]
  );
  const reviews: StudentPeerReviewTask[] = result.rows.map((row, index) => ({
    id: row.id,
    label: anonymousLabel(index),
    anonymousFileName: anonymousFileName(row.file_name),
    mimeType: row.mime_type,
    fileSize: Number(row.file_size),
    status: row.status,
    rubricScores: normalizeRubricScores(row.rubric_scores),
    totalScore: row.total_score === null ? null : Number(row.total_score),
    comment: row.comment,
    completedAt: row.completed_at
      ? new Date(row.completed_at).toISOString()
      : null,
  }));
  return {
    ...base,
    reviews,
    received: await receivedPeerReviews(assignmentId, studentId),
  };
}

export async function submitPeerReview(
  assignmentId: string,
  reviewId: string,
  studentId: string,
  body: Record<string, unknown>
): Promise<StudentPeerReviewTask> {
  const { assignment } = await getStudentClassAssignment(assignmentId, studentId);
  return mutation(async () => {
    const { settings } = await loadSettings(assignmentId);
    if (!settings.peerReviewEnabled) {
      throw new ValidationError("Peer review is not enabled for this assignment");
    }
    if (
      settings.peerReviewDeadline &&
      Date.now() > Date.parse(settings.peerReviewDeadline)
    ) {
      throw new ValidationError("The peer review deadline has passed");
    }
    const check = validateRubricScores(
      body.rubricScores,
      effectivePeerRubric(assignment)
    );
    if (!check.ok) throw new ValidationError(check.error as string);
    let comment: string | null = null;
    if (body.comment !== undefined && body.comment !== null) {
      if (typeof body.comment !== "string") {
        throw new ValidationError("comment must be a string");
      }
      comment = body.comment.trim() || null;
      if (comment && comment.length > 5000) {
        throw new ValidationError("comment must be 5000 characters or less");
      }
    }
    const existing = await pool.query<{
      status: string;
      reviewee_student_id: string | null;
    }>(
      `SELECT status, reviewee_student_id
       FROM class_assignment_peer_reviews
       WHERE id = $1 AND assignment_id = $2 AND reviewer_student_id = $3`,
      [reviewId, assignmentId, studentId]
    );
    if (!existing.rows[0]) throw new NotFoundError("Peer review not found");
    const firstCompletion = existing.rows[0].status !== "completed";

    await pool.query(
      `UPDATE class_assignment_peer_reviews SET
         status = 'completed', rubric_scores = $1::jsonb,
         total_score = $2, comment = $3,
         completed_at = NOW(), updated_at = NOW()
       WHERE id = $4`,
      [JSON.stringify(check.scores), check.total, comment, reviewId]
    );
    if (firstCompletion && existing.rows[0].reviewee_student_id) {
      const revieweeId = existing.rows[0].reviewee_student_id;
      await safeNotify(() =>
        notifyUser(revieweeId, {
          type: "general",
          title: `Peer feedback received: ${assignment.title}`,
          body: "A classmate completed an anonymous peer review of your submission.",
          link: `/student/assignments/${assignment.id}/peer-review`,
        })
      );
    }
    const { reviews } = await listPeerReviewsForStudent(assignmentId, studentId);
    return reviews.find((review) => review.id === reviewId) as StudentPeerReviewTask;
  });
}

export async function getPeerReviewFileForStudent(
  assignmentId: string,
  reviewId: string,
  studentId: string
): Promise<SubmissionFileInfo> {
  await getStudentClassAssignment(assignmentId, studentId);
  return mutation(async () => {
    const result = await pool.query<{
      stored_file_name: string;
      file_name: string;
      mime_type: string;
      file_size: string;
    }>(
      `SELECT s.stored_file_name, s.file_name, s.mime_type, s.file_size
       FROM class_assignment_peer_reviews pr
       JOIN class_assignment_submissions s ON s.id = pr.submission_id
       WHERE pr.id = $1 AND pr.assignment_id = $2
         AND pr.reviewer_student_id = $3`,
      [reviewId, assignmentId, studentId]
    );
    if (!result.rows[0]) throw new NotFoundError("Peer review not found");
    const row = result.rows[0];
    return {
      storedFileName: row.stored_file_name,
      // Masked: the original name may identify the author.
      fileName: anonymousFileName(row.file_name),
      mimeType: row.mime_type,
      fileSize: Number(row.file_size),
    };
  });
}
