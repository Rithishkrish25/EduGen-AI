import { API_BASE_URL, ApiError, downloadFile } from "./api";
import { FRIENDLY_SERVER_MESSAGE, demoResponse, getDemoUser } from "./demo";
import type { RubricCriterion, RubricScore } from "./classAssignmentApi";

/**
 * Canvas-style peer review + group assignments API client
 * (sub-resources of an existing class assignment; migration 028).
 *
 * Staff:
 *   GET    /staff/class-assignments/:id/peer-group
 *   PATCH  /staff/class-assignments/:id/peer-group/settings
 *   POST   /staff/class-assignments/:id/groups
 *   DELETE /staff/class-assignments/:id/groups/:groupId
 *   POST   /staff/class-assignments/:id/groups/:groupId/members
 *   DELETE /staff/class-assignments/:id/groups/:groupId/members/:studentId
 *   POST   /staff/class-assignments/:id/peer-reviews/allocate
 *   GET    /staff/class-assignments/:id/peer-reviews
 * Student:
 *   GET    /student/class-assignments/:id/peer-group
 *   POST   /student/class-assignments/:id/groups            (self sign-up)
 *   POST   /student/class-assignments/:id/groups/:groupId/join
 *   POST   /student/class-assignments/:id/groups/:groupId/leave
 *   POST   /student/class-assignments/:id/group-submit      (multipart)
 *   GET    /student/class-assignments/:id/group-submission/download
 *   GET    /student/class-assignments/:id/peer-reviews      (anonymous)
 *   POST   /student/class-assignments/:id/peer-reviews/:reviewId
 *   GET    /student/class-assignments/:id/peer-reviews/:reviewId/download
 *
 * Deploy-before-migration: when migration 028 is not applied yet the
 * GET endpoints return defaults with `available: false`; the UI shows
 * a gentle "not available yet" note instead of breaking the page.
 *
 * Demo Mode: calls route through demoResponse() like
 * lib/classAssignmentApi.ts; lib/demoPeerGroup.ts serves them.
 */

export type GroupMode = "none" | "staff_assigned" | "self_signup";

export interface PeerGroupSettings {
  peerReviewEnabled: boolean;
  reviewsPerSubmission: number;
  peerReviewDeadline: string | null;
  groupMode: GroupMode;
  maxGroupSize: number;
}

export const DEFAULT_PEER_GROUP_SETTINGS: PeerGroupSettings = {
  peerReviewEnabled: false,
  reviewsPerSubmission: 2,
  peerReviewDeadline: null,
  groupMode: "none",
  maxGroupSize: 4,
};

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

export interface StaffPeerReviewsResult {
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
}

export interface StudentPeerReviewTask {
  id: string;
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

export interface StudentPeerReviewsResult {
  available: boolean;
  settings: PeerGroupSettings;
  rubric: RubricCriterion[];
  maxMarks: number;
  reviews: StudentPeerReviewTask[];
  received: ReceivedPeerReview[];
}

// ─── Internal fetch helper (mirrors lib/classAssignmentApi.ts) ───────────────

async function req<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (getDemoUser()) {
    const result = demoResponse(path, options) as {
      success?: boolean;
      message?: string;
    } | null;
    // Demo validation failures mirror real API errors.
    if (result && result.success === false) {
      throw new ApiError(result.message || "Something went wrong.", 400);
    }
    return result as T;
  }
  const isFormData =
    typeof FormData !== "undefined" && options.body instanceof FormData;
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      credentials: "include",
      cache: "no-store",
      ...options,
      headers: isFormData
        ? { ...options.headers }
        : { "Content-Type": "application/json", ...options.headers },
    });
  } catch {
    throw new ApiError(FRIENDLY_SERVER_MESSAGE, 0);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const rawMessage =
      data && typeof data.message === "string" ? data.message : "";
    throw new ApiError(
      // 503 = migration 028 not applied yet; its message is user-safe.
      response.status === 503 && rawMessage
        ? rawMessage
        : response.status >= 500 || /internal server error/i.test(rawMessage)
          ? FRIENDLY_SERVER_MESSAGE
          : rawMessage || "Something went wrong. Please try again.",
      response.status
    );
  }
  return data as T;
}

const enc = encodeURIComponent;

// ─── Staff ────────────────────────────────────────────────────────────────────

export async function getStaffPeerGroup(
  assignmentId: string
): Promise<StaffPeerGroupOverview> {
  const data = await req<Partial<StaffPeerGroupOverview>>(
    `/staff/class-assignments/${enc(assignmentId)}/peer-group`
  );
  return {
    available: data.available !== false,
    settings: { ...DEFAULT_PEER_GROUP_SETTINGS, ...data.settings },
    groups: data.groups ?? [],
    ungroupedStudents: data.ungroupedStudents ?? [],
    peer: data.peer ?? { allocatedCount: 0, completedCount: 0, submissionCount: 0 },
  };
}

export async function updatePeerGroupSettings(
  assignmentId: string,
  patch: Partial<PeerGroupSettings>
): Promise<PeerGroupSettings> {
  const data = await req<{ settings: PeerGroupSettings }>(
    `/staff/class-assignments/${enc(assignmentId)}/peer-group/settings`,
    { method: "PATCH", body: JSON.stringify(patch) }
  );
  return { ...DEFAULT_PEER_GROUP_SETTINGS, ...data.settings };
}

export async function createStaffGroup(
  assignmentId: string,
  input: { name: string; memberIds?: string[] }
): Promise<AssignmentGroup> {
  const data = await req<{ group: AssignmentGroup }>(
    `/staff/class-assignments/${enc(assignmentId)}/groups`,
    { method: "POST", body: JSON.stringify(input) }
  );
  return data.group;
}

export async function deleteStaffGroup(
  assignmentId: string,
  groupId: string
): Promise<void> {
  await req(
    `/staff/class-assignments/${enc(assignmentId)}/groups/${enc(groupId)}`,
    { method: "DELETE" }
  );
}

export async function addStaffGroupMember(
  assignmentId: string,
  groupId: string,
  studentId: string
): Promise<AssignmentGroup> {
  const data = await req<{ group: AssignmentGroup }>(
    `/staff/class-assignments/${enc(assignmentId)}/groups/${enc(groupId)}/members`,
    { method: "POST", body: JSON.stringify({ studentId }) }
  );
  return data.group;
}

export async function removeStaffGroupMember(
  assignmentId: string,
  groupId: string,
  studentId: string
): Promise<void> {
  await req(
    `/staff/class-assignments/${enc(assignmentId)}/groups/${enc(groupId)}/members/${enc(studentId)}`,
    { method: "DELETE" }
  );
}

export async function allocatePeerReviews(assignmentId: string): Promise<{
  createdCount: number;
  allocatedCount: number;
  completedCount: number;
  submissionCount: number;
  reviewsPerSubmission: number;
}> {
  return req(
    `/staff/class-assignments/${enc(assignmentId)}/peer-reviews/allocate`,
    { method: "POST", body: JSON.stringify({}) }
  );
}

export async function getStaffPeerReviews(
  assignmentId: string
): Promise<StaffPeerReviewsResult> {
  const data = await req<Partial<StaffPeerReviewsResult>>(
    `/staff/class-assignments/${enc(assignmentId)}/peer-reviews`
  );
  return {
    available: data.available !== false,
    settings: { ...DEFAULT_PEER_GROUP_SETTINGS, ...data.settings },
    rubric: data.rubric ?? [],
    maxMarks: data.maxMarks ?? 0,
    reviews: data.reviews ?? [],
    perSubmission: data.perSubmission ?? [],
  };
}

// ─── Student ──────────────────────────────────────────────────────────────────

export async function getStudentPeerGroup(
  assignmentId: string
): Promise<StudentPeerGroupOverview> {
  const data = await req<Partial<StudentPeerGroupOverview>>(
    `/student/class-assignments/${enc(assignmentId)}/peer-group`
  );
  return {
    available: data.available !== false,
    settings: { ...DEFAULT_PEER_GROUP_SETTINGS, ...data.settings },
    groups: data.groups ?? [],
    myGroupId: data.myGroupId ?? null,
    peer: data.peer ?? {
      assignedToMe: 0,
      completedByMe: 0,
      receivedCount: 0,
      receivedAverageScore: null,
    },
  };
}

export async function createStudentGroup(
  assignmentId: string,
  name: string
): Promise<AssignmentGroup> {
  const data = await req<{ group: AssignmentGroup }>(
    `/student/class-assignments/${enc(assignmentId)}/groups`,
    { method: "POST", body: JSON.stringify({ name }) }
  );
  return data.group;
}

export async function joinStudentGroup(
  assignmentId: string,
  groupId: string
): Promise<AssignmentGroup> {
  const data = await req<{ group: AssignmentGroup }>(
    `/student/class-assignments/${enc(assignmentId)}/groups/${enc(groupId)}/join`,
    { method: "POST", body: JSON.stringify({}) }
  );
  return data.group;
}

export async function leaveStudentGroup(
  assignmentId: string,
  groupId: string
): Promise<void> {
  await req(
    `/student/class-assignments/${enc(assignmentId)}/groups/${enc(groupId)}/leave`,
    { method: "POST", body: JSON.stringify({}) }
  );
}

export async function submitGroupAssignment(
  assignmentId: string,
  file: File
): Promise<GroupSubmissionInfo & { groupId: string; groupName: string }> {
  const formData = new FormData();
  formData.append("file", file);
  const data = await req<{
    submission: GroupSubmissionInfo & { groupId: string; groupName: string };
  }>(`/student/class-assignments/${enc(assignmentId)}/group-submit`, {
    method: "POST",
    body: formData,
  });
  return data.submission;
}

export async function downloadGroupSubmission(
  assignmentId: string,
  fileName: string
): Promise<void> {
  return downloadFile(
    `/student/class-assignments/${enc(assignmentId)}/group-submission/download`,
    fileName
  );
}

export async function getStudentPeerReviews(
  assignmentId: string
): Promise<StudentPeerReviewsResult> {
  const data = await req<Partial<StudentPeerReviewsResult>>(
    `/student/class-assignments/${enc(assignmentId)}/peer-reviews`
  );
  return {
    available: data.available !== false,
    settings: { ...DEFAULT_PEER_GROUP_SETTINGS, ...data.settings },
    rubric: data.rubric ?? [],
    maxMarks: data.maxMarks ?? 0,
    reviews: data.reviews ?? [],
    received: data.received ?? [],
  };
}

export async function submitStudentPeerReview(
  assignmentId: string,
  reviewId: string,
  input: { rubricScores: RubricScore[]; comment?: string }
): Promise<StudentPeerReviewTask> {
  const data = await req<{ review: StudentPeerReviewTask }>(
    `/student/class-assignments/${enc(assignmentId)}/peer-reviews/${enc(reviewId)}`,
    { method: "POST", body: JSON.stringify(input) }
  );
  return data.review;
}

export async function downloadPeerReviewFile(
  assignmentId: string,
  reviewId: string,
  fileName: string
): Promise<void> {
  return downloadFile(
    `/student/class-assignments/${enc(assignmentId)}/peer-reviews/${enc(reviewId)}/download`,
    fileName
  );
}
