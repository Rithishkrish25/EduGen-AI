import { API_BASE_URL, ApiError } from "./api";
import { FRIENDLY_SERVER_MESSAGE, demoResponse, getDemoUser } from "./demo";

/**
 * Canvas extras API client (Task C): learning-outcome mastery, course
 * modules + completion, staff<->student inbox.
 *
 * Routes (backend + demo mock implement these exact paths):
 *   GET    /staff/outcomes?subjectId
 *   POST   /staff/outcomes/links { courseOutcomeId, assessmentType,
 *                                  assessmentId, weight }
 *   DELETE /staff/outcomes/links/:id
 *   GET    /student/outcomes?subjectId
 *   GET    /staff/modules?subjectId
 *   POST   /staff/modules { subjectId, title, description, status }
 *   POST   /staff/modules/reorder { subjectId, orderedIds }
 *   PATCH  /staff/modules/:id
 *   DELETE /staff/modules/:id
 *   POST   /staff/modules/:id/items { itemType, targetId, title, isRequired }
 *   POST   /staff/modules/:id/items/reorder { orderedIds }
 *   PATCH  /staff/modules/:id/items/:itemId { title, isRequired }
 *   DELETE /staff/modules/:id/items/:itemId
 *   GET    /student/modules?subjectId
 *   POST   /student/modules/items/:itemId/completion { completed }
 *   GET    /{staff|student}/inbox
 *   GET    /{staff|student}/inbox/contacts?subjectId
 *   POST   /{staff|student}/inbox { recipientId, subjectId, title, body }
 *   GET    /{staff|student}/inbox/:id
 *   POST   /{staff|student}/inbox/:id/messages { body }
 *   POST   /{staff|student}/inbox/:id/read
 *
 * Demo Mode: routed through demoResponse() like lib/phase2Api.ts.
 */

export type AssessmentType = "assignment" | "quiz";
export type ModuleItemType = "resource" | "assignment" | "quiz";
export type ModuleStatus = "draft" | "published";
export type MasteryLevel =
  | "no_evidence"
  | "beginning"
  | "developing"
  | "proficient"
  | "mastered";

export const MASTERY_LABELS: Record<MasteryLevel, string> = {
  no_evidence: "No evidence yet",
  beginning: "Beginning",
  developing: "Developing",
  proficient: "Proficient",
  mastered: "Mastered",
};

export interface SubjectRef {
  id: string;
  code: string;
  name: string;
}

export interface MasteryCell {
  percentage: number | null;
  level: MasteryLevel;
  evidenceCount: number;
  earned: number;
  possible: number;
}

export interface StaffOutcome {
  id: string;
  code: string;
  description: string;
  averagePercentage: number | null;
  assessedStudents: number;
  distribution: Record<MasteryLevel, number>;
}

export interface OutcomeAssessment {
  id: string;
  type: AssessmentType;
  title: string;
  maxMarks: number;
  status: string;
  unitNumber: number | null;
  linkedOutcomeIds: string[];
  inferredOutcomeId: string | null;
}

export interface OutcomeLink {
  id: string;
  courseOutcomeId: string;
  assessmentType: AssessmentType;
  assessmentId: string;
  weight: number;
}

export interface StaffOutcomes {
  subject: SubjectRef;
  outcomes: StaffOutcome[];
  assessments: OutcomeAssessment[];
  links: OutcomeLink[];
  rows: Array<{
    studentId: string;
    studentName: string;
    registerNumber: string | null;
    cells: Record<string, MasteryCell>;
    overallPercentage: number | null;
  }>;
}

export interface StudentOutcomeEvidence {
  assessmentId: string;
  type: AssessmentType;
  title: string;
  earned: number;
  possible: number;
  percentage: number;
  weight: number;
  source: "explicit" | "unit";
}

export interface StudentOutcomeSubject {
  subject: SubjectRef;
  outcomes: Array<{
    id: string;
    code: string;
    description: string;
    mastery: MasteryCell;
    evidence: StudentOutcomeEvidence[];
  }>;
  overallPercentage: number | null;
}

export interface ModuleItem {
  id: string;
  moduleId: string;
  itemType: ModuleItemType;
  targetId: string;
  title: string;
  position: number;
  isRequired: boolean;
  targetStatus: string;
  detail: string | null;
  dueAt: string | null;
}

export interface StaffModuleItem extends ModuleItem {
  completedStudents: number;
  eligibleStudents: number;
  completionPercentage: number;
}

export interface CourseModule {
  id: string;
  subjectId: string;
  title: string;
  description: string | null;
  position: number;
  status: ModuleStatus;
  createdAt: string;
  updatedAt: string;
}

export interface AvailableModuleItem {
  itemType: ModuleItemType;
  targetId: string;
  title: string;
  status: string;
  detail: string | null;
}

export interface StaffModules {
  subject: SubjectRef;
  modules: Array<
    CourseModule & {
      items: StaffModuleItem[];
      eligibleStudents: number;
      fullyCompletedStudents: number;
      averageCompletionPercentage: number;
    }
  >;
  availableItems: AvailableModuleItem[];
}

export interface StudentModuleItem extends ModuleItem {
  completed: boolean;
  completionSource: "manual" | "submission" | "attempt" | null;
}

export interface StudentModules {
  subject: SubjectRef;
  modules: Array<
    CourseModule & {
      items: StudentModuleItem[];
      progress: { completed: number; total: number; percentage: number };
    }
  >;
  overall: { completed: number; total: number; percentage: number };
}

export interface InboxContact {
  id: string;
  name: string;
  role: "staff" | "student";
  registerNumber: string | null;
  employeeId: string | null;
}

export interface InboxThreadSummary {
  id: string;
  title: string;
  subject: SubjectRef | null;
  otherParty: InboxContact;
  lastMessagePreview: string | null;
  lastMessageAt: string;
  unreadCount: number;
  createdAt: string;
}

export interface InboxMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  body: string;
  readAt: string | null;
  createdAt: string;
  mine: boolean;
}

export type InboxRole = "staff" | "student";

/* Internal fetch helper (mirrors lib/phase2Api.ts) */

async function req<T>(path: string, options: RequestInit = {}): Promise<T> {
  if (getDemoUser()) {
    const demo = demoResponse(path, options) as {
      success?: boolean;
      message?: string;
    };
    if (demo && demo.success === false) {
      throw new ApiError(demo.message || "Something went wrong.", 400);
    }
    return demo as T;
  }
  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      credentials: "include",
      cache: "no-store",
      ...options,
      headers: { "Content-Type": "application/json", ...options.headers },
    });
  } catch {
    throw new ApiError(FRIENDLY_SERVER_MESSAGE, 0);
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    const rawMessage =
      data && typeof data.message === "string" ? data.message : "";
    throw new ApiError(
      response.status >= 500 || /internal server error/i.test(rawMessage)
        ? FRIENDLY_SERVER_MESSAGE
        : rawMessage || "Something went wrong. Please try again.",
      response.status
    );
  }
  return data as T;
}

function json(method: string, payload: unknown): RequestInit {
  return { method, body: JSON.stringify(payload) };
}

/* Outcomes */

export async function getStaffOutcomes(subjectId: string): Promise<StaffOutcomes> {
  const query = new URLSearchParams({ subjectId }).toString();
  return req<StaffOutcomes>(`/staff/outcomes?${query}`);
}

export async function getStudentOutcomes(
  subjectId?: string
): Promise<{ subjects: StudentOutcomeSubject[] }> {
  const query = subjectId
    ? `?${new URLSearchParams({ subjectId }).toString()}`
    : "";
  return req<{ subjects: StudentOutcomeSubject[] }>(`/student/outcomes${query}`);
}

export async function createOutcomeLink(input: {
  courseOutcomeId: string;
  assessmentType: AssessmentType;
  assessmentId: string;
  weight: number;
}): Promise<{ link: OutcomeLink }> {
  return req<{ link: OutcomeLink }>("/staff/outcomes/links", json("POST", input));
}

export async function deleteOutcomeLink(linkId: string): Promise<void> {
  await req(`/staff/outcomes/links/${encodeURIComponent(linkId)}`, {
    method: "DELETE",
  });
}

/* Modules */

export async function listStaffModules(subjectId: string): Promise<StaffModules> {
  const query = new URLSearchParams({ subjectId }).toString();
  return req<StaffModules>(`/staff/modules?${query}`);
}

export async function createModule(input: {
  subjectId: string;
  title: string;
  description: string | null;
  status: ModuleStatus;
}): Promise<{ module: CourseModule }> {
  return req<{ module: CourseModule }>("/staff/modules", json("POST", input));
}

export async function updateModule(
  moduleId: string,
  patch: Partial<{ title: string; description: string | null; status: ModuleStatus }>
): Promise<{ module: CourseModule }> {
  return req<{ module: CourseModule }>(
    `/staff/modules/${encodeURIComponent(moduleId)}`,
    json("PATCH", patch)
  );
}

export async function deleteModule(moduleId: string): Promise<void> {
  await req(`/staff/modules/${encodeURIComponent(moduleId)}`, {
    method: "DELETE",
  });
}

export async function reorderModules(
  subjectId: string,
  orderedIds: string[]
): Promise<StaffModules> {
  return req<StaffModules>(
    "/staff/modules/reorder",
    json("POST", { subjectId, orderedIds })
  );
}

export async function addModuleItem(
  moduleId: string,
  input: {
    itemType: ModuleItemType;
    targetId: string;
    title: string | null;
    isRequired: boolean;
  }
): Promise<{ item: ModuleItem }> {
  return req<{ item: ModuleItem }>(
    `/staff/modules/${encodeURIComponent(moduleId)}/items`,
    json("POST", input)
  );
}

export async function updateModuleItem(
  moduleId: string,
  itemId: string,
  patch: Partial<{ title: string | null; isRequired: boolean }>
): Promise<{ item: ModuleItem }> {
  return req<{ item: ModuleItem }>(
    `/staff/modules/${encodeURIComponent(moduleId)}/items/${encodeURIComponent(itemId)}`,
    json("PATCH", patch)
  );
}

export async function deleteModuleItem(
  moduleId: string,
  itemId: string
): Promise<void> {
  await req(
    `/staff/modules/${encodeURIComponent(moduleId)}/items/${encodeURIComponent(itemId)}`,
    { method: "DELETE" }
  );
}

export async function reorderModuleItems(
  moduleId: string,
  orderedIds: string[]
): Promise<{ items: ModuleItem[] }> {
  return req<{ items: ModuleItem[] }>(
    `/staff/modules/${encodeURIComponent(moduleId)}/items/reorder`,
    json("POST", { orderedIds })
  );
}

export async function listStudentModules(
  subjectId: string
): Promise<StudentModules> {
  const query = new URLSearchParams({ subjectId }).toString();
  return req<StudentModules>(`/student/modules?${query}`);
}

export async function setModuleItemCompletion(
  itemId: string,
  completed: boolean
): Promise<{ itemId: string; completed: boolean }> {
  return req<{ itemId: string; completed: boolean }>(
    `/student/modules/items/${encodeURIComponent(itemId)}/completion`,
    json("POST", { completed })
  );
}

/* Inbox */

export async function listInboxThreads(
  role: InboxRole
): Promise<{ threads: InboxThreadSummary[]; unreadTotal: number }> {
  return req<{ threads: InboxThreadSummary[]; unreadTotal: number }>(
    `/${role}/inbox`
  );
}

export async function listInboxContacts(
  role: InboxRole,
  subjectId?: string
): Promise<{ contacts: InboxContact[] }> {
  const query = subjectId
    ? `?${new URLSearchParams({ subjectId }).toString()}`
    : "";
  return req<{ contacts: InboxContact[] }>(`/${role}/inbox/contacts${query}`);
}

export async function createInboxThread(
  role: InboxRole,
  input: {
    recipientId: string;
    subjectId: string | null;
    title: string;
    body: string;
  }
): Promise<{ thread: InboxThreadSummary; messages: InboxMessage[] }> {
  return req<{ thread: InboxThreadSummary; messages: InboxMessage[] }>(
    `/${role}/inbox`,
    json("POST", input)
  );
}

export async function getInboxThread(
  role: InboxRole,
  threadId: string
): Promise<{ thread: InboxThreadSummary; messages: InboxMessage[] }> {
  return req<{ thread: InboxThreadSummary; messages: InboxMessage[] }>(
    `/${role}/inbox/${encodeURIComponent(threadId)}`
  );
}

export async function replyToInboxThread(
  role: InboxRole,
  threadId: string,
  body: string
): Promise<{ message: InboxMessage }> {
  return req<{ message: InboxMessage }>(
    `/${role}/inbox/${encodeURIComponent(threadId)}/messages`,
    json("POST", { body })
  );
}

export async function markInboxThreadRead(
  role: InboxRole,
  threadId: string
): Promise<{ threadId: string; markedRead: number }> {
  return req<{ threadId: string; markedRead: number }>(
    `/${role}/inbox/${encodeURIComponent(threadId)}/read`,
    json("POST", {})
  );
}

/** Where a module item opens for each role. */
export function moduleItemHref(
  role: InboxRole,
  item: Pick<ModuleItem, "itemType" | "targetId">
): string {
  if (item.itemType === "resource") return `/${role}/resources`;
  if (item.itemType === "assignment") {
    return `/${role}/class-assignments/${item.targetId}`;
  }
  return role === "student"
    ? `/student/quizzes/${item.targetId}`
    : `/staff/quizzes/${item.targetId}`;
}
