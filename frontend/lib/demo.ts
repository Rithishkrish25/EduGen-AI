/**
 * Honest Demo Mode entry point. Implementation is split across
 * lib/demoCore.ts (session + sample academic data), lib/demoCanvas.ts
 * (class assignments, announcements, comments, calendar, notifications)
 * and lib/demoPhase2.ts (attendance, gradebook, resources, discussions)
 * so each file stays under the deployment upload size limit. Public
 * exports are re-exported here so existing imports are unchanged.
 */
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_MESSAGE, DEPT_ID, DEPT_NAME, answerKeys, paper, paperQuestions, demoGeneratedPaperBundles, demoQuestionPaperBundleById, generateDemoQuestionPapers, DEMO_USERS, NOW, academicYears, adminUsers, assignment, attempt, citation, clearDemoSession, courseOutcomesFor, departments, documents, generatedQuestions, getDemoUser, notes, onlineClasses, questionBank, quizQuestions, quizzes, readiness, semesters, studyPlan, studyPlanItems, subjects, topicsFor, unitsFor, } from "./demoCore.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoAnnouncementResponse, demoCalendarResponse, demoClassAssignmentResponse, demoNotificationResponse, } from "./demoCanvas.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoAttendanceResponse, demoDiscussionResponse, demoGradebookResponse, demoQuizListResponse, demoResourceResponse, } from "./demoPhase2.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoCanvasExtraResponse } from "./demoCanvasExtra.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoPeerGroupResponse } from "./demoPeerGroup.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_MODE_ENABLED, SERVER_WAKING_MESSAGE } from "./mode.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { detectSyllabusFromText, isPlainTextFile, syllabusProcessingDetection } from "./syllabus.ts";

export type { DemoRole, DemoUser } from "./demoCore.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
export { DEMO_USERS, clearDemoSession, departments, getDemoUser, isDemoActive, startDemoSession, startDemoSessionForUser, } from "./demoCore.ts";


/* ------------------------------------------------------------------ */
/* Demo documents store: mutations persist in-memory for the session  */
/* (delete removes, upload adds, approve/unapprove/reprocess reflect) */
/* instead of returning success while the list stays unchanged.       */
/* ------------------------------------------------------------------ */

type DemoDocument = Omit<
  (typeof documents)[number],
  "unitId" | "pageCount" | "processedAt" | "syllabusDetection"
> & {
  unitId: string | null;
  pageCount: number | null;
  processedAt: string | null;
  syllabusDetection?: unknown;
};

let demoDocumentStore: DemoDocument[] | null = null;
let demoDocumentCounter = 0;

function documentStore(): DemoDocument[] {
  if (!demoDocumentStore) {
    demoDocumentStore = documents.map((doc) => ({ ...doc }));
  }
  return demoDocumentStore;
}

/** Test/session helper: restore the seeded demo documents. */
export function resetDemoDocuments(): void {
  demoDocumentStore = null;
  demoDocumentCounter = 0;
}

function demoDocumentUpload(
  subjectId: string,
  options: RequestInit
): { document: DemoDocument; message: string } {
  const form =
    typeof FormData !== "undefined" && options.body instanceof FormData
      ? options.body
      : null;
  const file = form?.get("file");
  const fileName =
    file && typeof file === "object" && "name" in file
      ? String((file as { name: unknown }).name)
      : "uploaded-document.pdf";
  const fileSize =
    file && typeof file === "object" && "size" in file
      ? Number((file as { size: unknown }).size) || 0
      : 0;
  const mimeType =
    file && typeof file === "object" && "type" in file
      ? String((file as { type: unknown }).type || "application/octet-stream")
      : "application/octet-stream";
  const documentType = String(form?.get("documentType") ?? "staff_notes");
  const unitIdRaw = form?.get("unitId");
  const syllabusText = form?.get("syllabusText");
  const now = new Date().toISOString();

  let syllabusDetection: unknown = undefined;
  let processingStatus = "completed";
  let message = "Document uploaded successfully (Demo Mode — kept for this session only).";
  if (documentType === "syllabus") {
    if (typeof syllabusText === "string" && syllabusText.trim()) {
      const detection = detectSyllabusFromText(syllabusText);
      syllabusDetection = detection;
      message = `${detection.message} (Demo Mode — kept for this session only.)`;
    } else if (isPlainTextFile(fileName, mimeType)) {
      const detection = detectSyllabusFromText("");
      syllabusDetection = detection;
      message = detection.message;
    } else {
      // PDF/DOCX/PPTX: text extraction happens during processing.
      const detection = syllabusProcessingDetection(fileName, true);
      syllabusDetection = detection;
      processingStatus = "processing";
      message = detection.message;
    }
  }

  demoDocumentCounter += 1;
  const document: DemoDocument = {
    id: `demo-doc-upload-${demoDocumentCounter}`,
    subjectId,
    unitId: typeof unitIdRaw === "string" && unitIdRaw ? unitIdRaw : null,
    documentType,
    originalFileName: fileName,
    mimeType,
    fileSize,
    uploadedBy: "demo-staff",
    processingStatus,
    processingError: null,
    pageCount: null,
    isApproved: true,
    createdAt: now,
    updatedAt: now,
    processedAt: processingStatus === "completed" ? now : null,
    ...(syllabusDetection ? { syllabusDetection } : {}),
  };
  documentStore().unshift(document);
  return { document, message };
}

function page<T>(items: T[]) {
  return {
    success: true,
    items,
    page: 1,
    limit: Math.max(items.length, 10),
    total: items.length,
    totalPages: 1,
  };
}

function parseBody(options: RequestInit): Record<string, unknown> {
  if (typeof options.body !== "string") return {};
  try {
    return JSON.parse(options.body) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Returns a success-shaped sample response for any API path while a demo
 * session is active. Unknown paths still return a benign success envelope so
 * no main flow can crash with a server error in Demo Mode.
 */
export function demoResponse(path: string, options: RequestInit = {}): unknown {
  const clean = path.split("?")[0];
  const method = (options.method ?? "GET").toUpperCase();
  const body = parseBody(options);
  const user = getDemoUser() ?? DEMO_USERS.student;
  const seg = clean.split("/").filter(Boolean);
  const last = seg[seg.length - 1] ?? "";

  /* Peer review + group assignments first: sub-resources of a class
     assignment that the class-assignment handler would otherwise
     answer with its benign fallback. */
  const peerGroup = demoPeerGroupResponse(clean, method, body, options);
  if (peerGroup) return peerGroup;

  /* Canvas-style class assignments (in-memory demo store above) */
  const classAssignment = demoClassAssignmentResponse(
    clean,
    method,
    body,
    options,
    path.split("?")[1] ?? ""
  );
  if (classAssignment) return classAssignment;

  /* Canvas bundle: announcements + calendar (in-memory demo stores) */
  const query = path.split("?")[1] ?? "";
  const announcement = demoAnnouncementResponse(clean, method, body, query);
  if (announcement) return announcement;
  const calendar = demoCalendarResponse(clean, method, query);
  if (calendar) return calendar;

  /* Phase-2 LMS bundle: attendance, gradebook/grades, resources,
     discussions, quiz lists (in-memory demo stores) */
  const attendance = demoAttendanceResponse(clean, method, body, query);
  if (attendance) return attendance;
  const gradebook = demoGradebookResponse(clean, method, query);
  if (gradebook) return gradebook;
  const resources = demoResourceResponse(clean, method, body, options, query);
  if (resources) return resources;
  const discussions = demoDiscussionResponse(clean, method, body, query);
  if (discussions) return discussions;
  const quizList = demoQuizListResponse(clean, method, query);
  if (quizList) return quizList;

  /* Canvas extras: outcome mastery, course modules, inbox */
  const canvasExtra = demoCanvasExtraResponse(clean, method, body, query);
  if (canvasExtra) return canvasExtra;

  /* Health + auth */
  if (clean === "/health" || clean === "/database/health")
    return { success: true, message: "Demo Mode active (sample data)" };
  if (clean === "/ollama/health") return { success: true };
  if (clean === "/ai/health")
    return { success: true, providerMode: "auto", geminiConfigured: false, geminiAvailable: false, ollamaAvailable: false, embeddingModelAvailable: false };
  if (clean === "/auth/me" || clean === "/auth/login")
    return { success: true, user };
  if (clean === "/auth/logout") {
    clearDemoSession();
    return { success: true, message: "Signed out of Demo Mode" };
  }
  if (clean === "/auth/registration-options")
    return {
      success: true,
      departments: departments.map((d) => ({ id: d.id, name: d.name, code: d.code })),
      semesters: semesters.map((s) => ({ id: s.id, semesterNumber: s.semester_number, name: s.name })),
    };
  if (clean.startsWith("/auth/register"))
    return { success: true, user, message: DEMO_MESSAGE };

  /* Password reset / verification / change (demo: nothing sent or changed) */
  if (
    clean === "/auth/forgot-password" ||
    clean === "/auth/reset-password" ||
    clean === "/auth/verify-email" ||
    clean === "/auth/resend-verification" ||
    clean === "/auth/change-password"
  )
    return { success: true, message: DEMO_MESSAGE, mustChangePassword: false };

  /* Notifications (sample incl. deadline reminder; bell also has its own
     demo data in lib/notifications.ts) */
  const notification = demoNotificationResponse(clean, method);
  if (notification) return notification;

  /* Weak topics (panel has richer demo sample; keep API shape honest) */
  if (clean === "/student/weak-topics")
    return {
      success: true,
      analysis: {
        status: "weak_topics_found", totalQuestions: 59, totalCorrect: 36,
        overallAccuracy: 61, attemptCount: 6, topics: [], weakTopics: [],
        improvingTopics: [], strongTopics: [], revisionPlan: [],
        message: DEMO_MESSAGE,
      },
    };

  /* Bulk accounts (admin page has standalone demo; shape-compatible stub) */
  if (clean === "/admin/bulk-accounts")
    return {
      success: true,
      summary: { total: 0, created: 0, skipped: 0, invalid: 0 },
      results: [],
      message: DEMO_MESSAGE,
    };

  /* Analytics */
  if (clean === "/admin/analytics/overview")
    return { success: true, overview: { totalUsers: 1284, activeUsers: 1190, students: 1150, staff: 120, admins: 14, departments: 6, subjects: 48, approvedDocuments: 320, generatedNotes: 5400, quizAttempts: 8900, questionPapers: 210, aiRequestsToday: 340, aiRequestsThisMonth: 9200, failedAiRequestsToday: 3 } };
  if (clean === "/admin/analytics/users")
    return { success: true, analytics: { usersByRole: [{ role: "student", count: 1150 }, { role: "staff", count: 120 }, { role: "admin", count: 14 }], activeVsInactive: { active: 1190, inactive: 94 }, studentsByDepartment: [{ department: "AIDS", count: 420 }, { department: "CSE", count: 480 }], staffByDepartment: [{ department: "AIDS", count: 44 }], registrationsByDay: [{ day: "2026-12-15", count: 22 }, { day: "2026-12-16", count: 18 }] } };
  if (clean === "/admin/ai-usage")
    return { success: true, usage: { day: "2026-12-17", aiCallsTodayByProvider: { router: 42 }, aiCallsToday: 42, aiCallFailuresToday: 2, cacheHitsToday: 18, cacheMissesToday: 30, cacheHitRate: 0.375, bankReusedToday: 126, aiGeneratedToday: 54, bankReuseRate: 0.7, jobsCompletedToday: 14, jobsRejectedBusyToday: 1, queueLength: 0, runningJobs: 0, concurrency: 2, topUsersToday: [{ userId: "demo-staff", generations: 4 }], note: "Demo Mode sample data" }, questionBank: { total: 2480, approved: 1640, aiGenerated: 840, reusable: 2310, totalReuses: 3915, subjectsCovered: 36 }, providers: [{ provider: "groq", configured: true, model: "llama-3.3-70b-versatile" }, { provider: "gemini", configured: true, model: "gemini-3.6-flash" }], routerCache: { entries: 12, ttlMs: 21600000, maxEntries: 500 } };
  if (clean === "/admin/analytics/ai-usage")
    return { success: true, analytics: { requestsByFeature: [{ feature: "student_notes", count: 180 }, { feature: "rag_query", count: 160 }], requestsByRole: [{ role: "student", count: 290 }, { role: "staff", count: 50 }], successVsFailed: { successful: 337, failed: 3 }, dailyUsage: [{ day: "2026-12-15", count: 310 }, { day: "2026-12-16", count: 340 }] } };
  if (clean === "/admin/analytics/academic")
    return { success: true, analytics: { departmentsCount: 6, subjectsCount: 48, subjectsByDepartment: [{ department: "AIDS", count: 18 }, { department: "CSE", count: 20 }], activeStaffAssignments: 96, unitsCount: 240, topicsCount: 720, courseOutcomesCount: 144 } };
  if (clean === "/admin/analytics/content")
    return { success: true, analytics: { uploadedDocumentCount: 356, approvedDocuments: 320, processingCompleted: 348, processingFailed: 8, generatedNotesCount: 5400, generatedQuestionsCount: 7600, quizCount: 180, questionPapersCount: 210 } };
  if (clean === "/admin/analytics/readiness")
    return {
      success: true,
      subjects: subjects.map((s) => ({
        subjectId: s.id, subjectCode: s.subject_code, subjectName: s.subject_name,
        departmentId: DEPT_ID, departmentName: DEPT_NAME, semesterId: "demo-sem-5",
        semesterNumber: 5, assignedStaffNames: ["Dr. Meera Nair"],
        unitsAndTopicsPercent: 90, courseOutcomesPercent: 80, materialsPercent: 85,
        questionBankPercent: 75, quizzesPercent: 70, questionPaperStatus: "ready",
        overallReadinessPercent: 82, statusLabel: "ready", missingItems: [],
      })),
    };

  /* Admin collections */
  if (clean.startsWith("/admin/departments")) {
    if (method === "GET" && seg.length === 2) return page(departments);
    return { success: true, department: { ...departments[0], ...body }, message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/admin/academic-years")) {
    if (method === "GET" && seg.length === 2) return page(academicYears);
    return { success: true, academicYear: { ...academicYears[0], ...body }, message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/admin/semesters")) {
    if (method === "GET" && seg.length === 2) return page(semesters);
    return { success: true, semester: { ...semesters[2], ...body }, message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/admin/subjects")) {
    if (clean.endsWith("/readiness")) return { success: true, readiness: readiness(seg[2]) };
    if (method === "GET" && seg.length === 2) return page(subjects);
    const found = subjects.find((s) => s.id === seg[2]) ?? subjects[0];
    return { success: true, subject: { ...found, ...body }, message: DEMO_MESSAGE };
  }
  if (clean === "/admin/staff") return page(adminUsers.filter((u) => u.role === "staff"));
  if (clean.startsWith("/admin/staff-assignments")) {
    const rows = subjects.map((s, i) => ({
      id: `demo-assign-${i + 1}`, staff_id: "demo-staff", subject_id: s.id,
      assigned_by: "demo-admin", assigned_at: NOW, is_active: true,
      staff_full_name: "Dr. Meera Nair", staff_email: DEMO_USERS.staff.email,
      subject_code: s.subject_code, subject_name: s.subject_name,
    }));
    if (method === "GET") return page(rows);
    return { success: true, assignment: rows[0], message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/admin/users")) {
    if (clean.endsWith("/activity"))
      return { success: true, user: adminUsers[0], activity: { recentAiUsageCount: 24, generatedNotesCount: 12, quizAttemptsCount: 8, documentsUploadedCount: 0, questionPapersCreatedCount: 0, lastAiActivityAt: NOW }, recentAuditEvents: [] };
    if (method === "GET" && seg.length === 2) return page(adminUsers);
    const found = adminUsers.find((u) => u.id === seg[2]) ?? adminUsers[0];
    return { success: true, user: { ...found, ...(body.isActive !== undefined ? { isActive: body.isActive } : {}), ...(body.role ? { role: body.role } : {}) }, message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/admin/usage-policies")) {
    const policies = [
      { id: "demo-policy-1", role: "student", feature: "student_notes", daily_limit: 20, is_active: true, created_by: "demo-admin", created_at: NOW, updated_at: NOW },
      { id: "demo-policy-2", role: "staff", feature: "staff_question_generation", daily_limit: 50, is_active: true, created_by: "demo-admin", created_at: NOW, updated_at: NOW },
    ];
    if (method === "GET") return { success: true, policies };
    return { success: true, policy: { ...policies[0], ...body }, message: DEMO_MESSAGE };
  }
  if (clean === "/admin/audit-logs")
    return page([{ id: "demo-audit-1", actor_user_id: "demo-admin", actor_role: "admin", actor_full_name: "Institution Admin", action: "demo.view", entity_type: "platform", entity_id: null, summary: "Demo audit entry", metadata: null, created_at: NOW }]);
  if (clean === "/admin/quiz-questions")
    return page(quizQuestions.map((q) => ({ id: q.id, question_text: q.question_text, question_type: q.question_type, options: q.options, unit_id: "demo-sub-ml-unit-1", unit_number: 1, unit_title: "Deep Networks Basics" })));

  /* Student */
  if (clean === "/student/subjects") return { success: true, subjects };
  if (/^\/student\/subjects\/[^/]+$/.test(clean)) {
    const s = subjects.find((x) => x.id === seg[2]) ?? subjects[0];
    return {
      success: true,
      subject: {
        subjectCode: s.subject_code, subjectName: s.subject_name,
        description: s.description, credits: s.credits,
        units: unitsFor(s.id).map((u) => ({
          id: u.id, unitNumber: u.unit_number, unitTitle: u.unit_title,
          description: u.description,
          topics: topicsFor(u.id).map((t) => ({ id: t.id, topicName: t.topic_name, description: t.description })),
        })),
        courseOutcomes: courseOutcomesFor(s.id).map((co) => ({ id: co.id, coCode: co.co_code, description: co.description })),
        documents: documentStore().filter((d) => d.subjectId === s.id),
      },
    };
  }
  if (clean.endsWith("/notes/generate"))
    return { success: true, note: { ...notes[0], id: `demo-note-${Date.now()}`, subject_id: seg[2] }, message: DEMO_MESSAGE };
  if (clean.endsWith("/important-questions/generate"))
    return { success: true, questions: generatedQuestions, message: DEMO_MESSAGE };
  if (clean.endsWith("/ask"))
    return {
      success: true,
      conversationId: "demo-conversation-1",
      answer:
        "Demo answer: based on the approved subject material, start from the core definition, then connect it to a worked example. (Sample response shown in Demo Mode — no AI service was called.)",
      citations: [citation],
      insufficientMaterial: false,
    };
  if (/^\/student\/subjects\/[^/]+\/quizzes$/.test(clean)) {
    // Only this subject's quizzes — returning every quiz here made
    // global search repeat each quiz title under all four subjects.
    const assigned = quizzes
      .filter((q) => q.subject_id === seg[2])
      .map((q) => ({
        quiz: q, staffName: "Dr. Meera Nair", availability: "available",
        attemptsUsed: q.id === attempt.quiz_id ? 1 : 0,
        hasSubmittedAttempt: q.id === attempt.quiz_id,
        lastAttemptId: q.id === attempt.quiz_id ? attempt.id : null,
        isLastAttemptSubmitted: q.id === attempt.quiz_id,
        canStartNewAttempt: true,
      }));
    return { success: true, quizzes: assigned, items: assigned };
  }
  if (clean.startsWith("/student/notes")) {
    if (method === "GET" && seg.length === 2) return page(notes);
    return { success: true, note: notes.find((n) => n.id === seg[2]) ?? notes[0], message: DEMO_MESSAGE };
  }
  if (clean === "/student/generated-questions") return page(generatedQuestions);
  if (clean.startsWith("/student/conversations")) {
    if (method === "GET" && seg.length === 2)
      return page([{ id: "demo-conversation-1", student_id: "demo-student", subject_id: "demo-sub-ml", title: "Deep feedforward networks basics (Demo)", created_at: NOW, updated_at: NOW }]);
    return {
      success: true,
      conversation: { id: "demo-conversation-1", student_id: "demo-student", subject_id: "demo-sub-ml", title: "Deep feedforward networks basics (Demo)", created_at: NOW, updated_at: NOW },
      messages: [
        { id: "demo-msg-1", conversation_id: "demo-conversation-1", role: "user", content: "What is a deep feedforward network, and how does regularization control overfitting?", citations: null, created_at: NOW },
        { id: "demo-msg-2", conversation_id: "demo-conversation-1", role: "assistant", content: "Demo answer grounded in the approved notes.", citations: [citation], created_at: NOW },
      ],
      message: DEMO_MESSAGE,
    };
  }
  if (/^\/student\/quizzes\/[^/]+\/questions$/.test(clean))
    return {
      success: true,
      quiz: { id: seg[2], subjectId: "demo-sub-ml", title: quizzes[0].title, instructions: quizzes[0].instructions, difficulty: "medium", questionCount: quizQuestions.length, timeLimitMinutes: 15 },
      questions: quizQuestions.map((q) => ({ id: q.id, questionText: q.question_text, questionType: q.question_type, options: q.options, displayOrder: q.display_order })),
    };
  if (/^\/student\/quizzes\/[^/]+\/start$/.test(clean))
    return { success: true, attempt: { ...attempt, id: `demo-attempt-${Date.now()}`, submitted_at: null, score: null, correct_count: null, wrong_count: null, percentage: null } };
  if (/^\/student\/quizzes\/[^/]+$/.test(clean)) {
    const q = quizzes.find((x) => x.id === seg[2]) ?? quizzes[0];
    return { success: true, quiz: q, staffName: "Dr. Meera Nair", availability: "available", attemptsUsed: 1, hasSubmittedAttempt: true, lastAttemptId: attempt.id, isLastAttemptSubmitted: true, canStartNewAttempt: true };
  }
  if (clean.startsWith("/student/quiz-attempts")) {
    if (method === "GET" && seg.length === 2) return page([attempt]);
    return {
      success: true, submitted: true, attempt,
      review: quizQuestions.map((q) => ({
        quizQuestionId: q.id, questionText: q.question_text, questionType: q.question_type,
        options: q.options, studentAnswer: q.correct_answer, correctAnswer: q.correct_answer,
        isCorrect: true, explanation: q.explanation, topicLabel: q.topic_label,
      })),
      topicSummary: { topics: [{ topic: "Deep Networks Basics", correct: 2, total: 3, percentage: 67 }], strongestTopics: ["Overfitting and Underfitting"], weakerTopics: ["Regularization and Optimization"], recommendedRevisionTopics: ["Regularization and Optimization"] },
      message: DEMO_MESSAGE,
    };
  }
  if (clean === "/student/online-classes") return { success: true, classes: onlineClasses };
  if (clean === "/student/study-planner/assessments")
    return { success: true, assessments: [{ quizId: "demo-quiz-1", title: quizzes[0].title, subjectId: "demo-sub-ml", subjectCode: "AD3501", subjectName: "Deep Learning", examDate: "2026-12-24", daysRemaining: 8, questionCount: 3, timeLimitMinutes: 15 }] };
  if (clean.startsWith("/student/study-plans")) {
    if (method === "GET" && seg.length === 2)
      return { success: true, plans: [{ ...studyPlan, subject_code: "AD3501", subject_name: "Deep Learning", total_items: "3", completed_items: "1" }] };
    return { success: true, plan: studyPlan, items: studyPlanItems, message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/student/study-plan-items"))
    return { success: true, item: { ...studyPlanItems[0], is_completed: Boolean(body.isCompleted) }, message: DEMO_MESSAGE };

  /* RAG */
  if (clean.startsWith("/rag/"))
    return { success: true, answer: "Demo answer grounded in approved sample material. No AI service was called.", citations: [citation] };

  /* Staff assignments (assignmentApi) */
  if (clean === "/staff/assignments/parse-student-pdf")
    return { students: [{ registerNumber: "DEMO-2026-001", name: "Aarav Sharma" }], truncated: false, total: 1, source: "text" };
  if (/^\/staff\/assignments\/[^/]+\/papers\/[^/]+$/.test(clean))
    return { success: true, paper: { id: seg[4], assignmentId: seg[2], studentUserId: "demo-student", studentName: "Aarav Sharma", registerNumber: "DEMO-2026-001", paperIndex: 1, totalQuestions: 5, succeededQuestions: 5, failedQuestions: 0, questions: questionBank.map((q, i) => ({ id: `demo-paper-q-${i + 1}`, paperId: seg[4], questionIndex: i + 1, unitId: "demo-sub-ml-unit-1", unitTitle: "Deep Networks Basics", questionType: q.question_type, marks: q.marks, questionText: q.question_text, generationStatus: "success", failureReason: null })) } };
  if (/^\/staff\/assignments\/[^/]+\/papers$/.test(clean))
    return { success: true, papers: [{ id: "demo-student-paper-1", assignmentId: seg[2], studentUserId: "demo-student", studentName: "Aarav Sharma", registerNumber: "DEMO-2026-001", paperIndex: 1, totalQuestions: 5, succeededQuestions: 5, failedQuestions: 0 }], total: 1, page: 1, limit: 20 };
  if (clean.endsWith("/generation-status"))
    return { success: true, assignmentId: seg[2], status: "published", totalSlots: 42, succeededSlots: 42, failedSlots: 0 };
  if (clean.startsWith("/staff/assignments")) {
    if (method === "GET" && seg.length === 2)
      return { success: true, items: [assignment], total: 1, page: 1, limit: 20 };
    return { success: true, assignment: { ...assignment, ...body }, message: DEMO_MESSAGE };
  }

  /* Staff subjects and children */
  if (clean === "/staff/subjects") return { success: true, subjects };
  if (/^\/staff\/subjects\/[^/]+$/.test(clean)) {
    const s = subjects.find((x) => x.id === seg[2]) ?? subjects[0];
    return { success: true, subject: s };
  }
  if (clean.includes("/subjects/") && clean.endsWith("/units"))
    return method === "GET"
      ? { success: true, units: unitsFor(seg[2]) }
      : { success: true, unit: { ...unitsFor(seg[2])[0], ...body }, message: DEMO_MESSAGE };
  if (clean.includes("/subjects/") && clean.endsWith("/course-outcomes"))
    return method === "GET"
      ? { success: true, courseOutcomes: courseOutcomesFor(seg[2]) }
      : { success: true, courseOutcome: { ...courseOutcomesFor(seg[2])[0], ...body }, message: DEMO_MESSAGE };
  if (clean.includes("/subjects/") && (clean.endsWith("/documents") || clean.endsWith("/assignment-documents"))) {
    if (method === "GET")
      return {
        success: true,
        // Only this subject's documents — AD3301 must not list
        // AD3501/CS3402/CS3591 files.
        documents: documentStore().filter((d) => d.subjectId === seg[2]),
      };
    const uploaded = demoDocumentUpload(seg[2], options);
    return { success: true, document: uploaded.document, message: uploaded.message };
  }
  if (clean.endsWith("/enrollable-students"))
    return { success: true, students: adminUsers.filter((u) => u.role === "student").map((u) => ({ id: u.id, fullName: u.fullName, registerNumber: u.registerNumber })) };
  if (clean.includes("/subjects/") && clean.endsWith("/readiness"))
    return { success: true, readiness: readiness(seg[2]) };
  if (clean.includes("/subjects/") && clean.endsWith("/question-bank/generate"))
    return { success: true, insufficientMaterial: false, questions: questionBank, skippedDuplicates: 0, citations: [citation], message: DEMO_MESSAGE };
  if (clean.includes("/subjects/") && clean.endsWith("/question-bank"))
    return method === "GET"
      ? page(questionBank)
      : { success: true, question: { ...questionBank[0], ...body }, message: DEMO_MESSAGE };
  if (clean.includes("/subjects/") && clean.endsWith("/quizzes/generate"))
    return { success: true, quiz: quizzes[0], questions: quizQuestions, message: DEMO_MESSAGE };
  if (clean.includes("/subjects/") && clean.endsWith("/quizzes")) {
    const subjectRow = subjects.find((s) => s.id === seg[2]) ?? subjects[0];
    return method === "GET"
      ? page(
          quizzes
            .filter((q) => q.subject_id === subjectRow.id)
            .map((q) => ({ ...q, subject_code: subjectRow.subject_code, subject_name: subjectRow.subject_name, attempt_count: "42" }))
        )
      : { success: true, quiz: { ...quizzes[0], ...body }, questions: quizQuestions, message: DEMO_MESSAGE };
  }
  if (clean.includes("/subjects/") && clean.endsWith("/online-classes"))
    return { success: true, onlineClass: { ...onlineClasses[0], ...body }, message: DEMO_MESSAGE };

  /* Staff single resources */
  if (clean.startsWith("/staff/units/")) {
    if (clean.endsWith("/topics"))
      return method === "GET"
        ? { success: true, topics: topicsFor(seg[2]) }
        : { success: true, topic: { ...topicsFor(seg[2])[0], ...body }, message: DEMO_MESSAGE };
    return { success: true, unit: { ...unitsFor("demo-sub-ml")[0], ...body }, message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/staff/topics/"))
    return { success: true, topic: { ...topicsFor("demo-sub-ml-unit-1")[0], ...body }, message: DEMO_MESSAGE };
  if (clean.startsWith("/staff/course-outcomes/"))
    return { success: true, courseOutcome: { ...courseOutcomesFor("demo-sub-ml")[0], ...body }, message: DEMO_MESSAGE };
  if (clean.startsWith("/staff/documents/")) {
    const store = documentStore();
    const index = store.findIndex((d) => d.id === seg[2]);
    if (method === "DELETE") {
      if (index === -1)
        return { success: false, message: "Document not found (Demo Mode)." };
      const [removed] = store.splice(index, 1);
      return {
        success: true,
        document: removed,
        message: `Document deleted successfully (Demo Mode — "${removed.originalFileName}" removed for this session).`,
      };
    }
    if (index === -1)
      return { success: false, message: "Document not found (Demo Mode)." };
    const doc = store[index];
    if (clean.endsWith("/approval")) {
      doc.isApproved = Boolean(body.isApproved);
      doc.updatedAt = new Date().toISOString();
      return {
        success: true,
        document: doc,
        message: doc.isApproved
          ? "Document approved (Demo Mode)."
          : "Document unapproved (Demo Mode).",
      };
    }
    if (clean.endsWith("/reprocess")) {
      doc.processingStatus = "completed";
      doc.processingError = null;
      doc.processedAt = new Date().toISOString();
      doc.updatedAt = doc.processedAt;
      return {
        success: true,
        document: doc,
        message: "Document reprocessing complete (Demo Mode).",
      };
    }
    return { success: true, document: doc, message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/staff/question-bank/"))
    return { success: true, question: { ...questionBank[0], ...body }, message: DEMO_MESSAGE };
  if (clean === "/staff/quizzes")
    return page(
      quizzes.map((q) => {
        const subjectRow = subjects.find((s) => s.id === q.subject_id) ?? subjects[0];
        return { ...q, subject_code: subjectRow.subject_code, subject_name: subjectRow.subject_name, attempt_count: "42" };
      })
    );
  if (/^\/staff\/quizzes\/[^/]+\/results$/.test(clean))
    return {
      success: true,
      attempts: [{ id: attempt.id, student_id: "demo-student", student_name: "Aarav Sharma", register_number: "DEMO-2026-001", started_at: NOW, submitted_at: NOW, score: 2, total_questions: 3, correct_count: 2, wrong_count: 1, percentage: "66.67" }],
      summary: { eligibleStudents: 42, attemptCount: 38, submittedCount: 36, averagePercentage: 74 },
    };
  if (clean.startsWith("/staff/quizzes/")) {
    if (clean.endsWith("/questions") && method === "POST")
      return { success: true, question: { ...quizQuestions[0], ...body }, message: DEMO_MESSAGE };
    const q = quizzes.find((x) => x.id === seg[2]) ?? quizzes[0];
    return { success: true, quiz: { ...q, ...body, status: clean.endsWith("/publish") ? "published" : clean.endsWith("/close") ? "closed" : q.status }, questions: quizQuestions, message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/staff/quiz-questions/"))
    return { success: true, question: { ...quizQuestions[0], ...body }, message: DEMO_MESSAGE };
  if (clean === "/staff/online-classes") return { success: true, classes: onlineClasses };
  if (clean.startsWith("/staff/online-classes/"))
    return { success: true, onlineClass: { ...onlineClasses[0], ...body, status: clean.endsWith("/cancel") ? "cancelled" : clean.endsWith("/complete") ? "completed" : onlineClasses[0].status }, message: DEMO_MESSAGE };

  /* Question papers — generation honours maximumMarks/maxMarks,
     sections, department and CO selection/distribution from the body
     and auto-balances so question marks sum exactly to the requested
     maximum (previously the body was ignored and a static 50-mark
     paper was always returned). */
  if (clean === "/staff/question-papers/validate-blueprint") {
    const maximumMarks =
      [body.maximumMarks, body.maxMarks, body.totalMarks].find(
        (v) => typeof v === "number" && Number.isInteger(v) && v > 0
      ) ?? 50;
    const sections = Array.isArray(body.sections) ? body.sections : [];
    const effectiveTotal = sections.reduce((sum, raw) => {
      const section = (raw ?? {}) as Record<string, unknown>;
      const count = Number(section.questionCount) || 0;
      const marks = Number(section.marksPerQuestion) || 0;
      const answerable =
        section.answerRule === "answer_any"
          ? Math.min(Number(section.answerAnyCount) || count, count)
          : count;
      return sum + answerable * marks;
    }, 0);
    const errors: string[] = [];
    const warnings: string[] = [];
    if (body.preset && maximumMarks !== 100)
      errors.push("Regulation presets must have exactly 100 maximum marks.");
    if (sections.length > 0 && effectiveTotal !== maximumMarks) {
      const message = `Section marks total (${effectiveTotal} effective marks) does not match Maximum Marks (${maximumMarks}).`;
      if (body.preset) errors.push(message);
      else
        warnings.push(
          `${message} Sections will be auto-balanced to ${maximumMarks} marks on generation.`
        );
    }
    return { success: true, valid: errors.length === 0, errors, warnings };
  }
  if (clean === "/staff/question-papers/generate") {
    const bundles = generateDemoQuestionPapers(body);
    return {
      success: true,
      papers: bundles.map((bundle) => bundle.paper),
      message: DEMO_MESSAGE,
    };
  }
  if (clean === "/staff/question-papers") {
    const bundles = demoGeneratedPaperBundles();
    return page(bundles ? bundles.map((bundle) => bundle.paper) : [paper]);
  }
  if (clean.endsWith("/quality-report")) {
    const bundle = demoQuestionPaperBundleById(seg[2] ?? "");
    const achieved = bundle.questions.reduce(
      (sum, q) => sum + (Number(q.marks) || 0),
      0
    );
    return { success: true, report: { checks: [{ key: "marks", label: "Total marks", status: achieved === bundle.paper.maximum_marks ? "pass" : "fail", message: `Question marks total ${achieved} of ${bundle.paper.maximum_marks} maximum marks (demo).` }], overallScore: 92, overallStatus: "ready_for_approval", duplicateQuestionGroups: [], missingAnswerKeyQuestionNumbers: [] } };
  }
  if (clean.endsWith("/answer-key/generate")) {
    const bundle = demoQuestionPaperBundleById(seg[2] ?? "");
    return { success: true, answerKeys: bundle.answerKeys, warnings: [], message: DEMO_MESSAGE };
  }
  if (clean.startsWith("/staff/question-papers/")) {
    const bundle = demoQuestionPaperBundleById(seg[2] ?? "");
    return {
      success: true,
      paper: {
        ...bundle.paper,
        ...body,
        maximum_marks: bundle.paper.maximum_marks,
        validation_report: bundle.paper.validation_report,
      },
      sections: bundle.sections,
      questions: bundle.questions,
      answerKeys: bundle.answerKeys,
      message: DEMO_MESSAGE,
    };
  }
  if (clean.startsWith("/staff/question-paper-questions/"))
    return { success: true, question: { ...paperQuestions[0], ...body }, message: DEMO_MESSAGE };
  if (clean.startsWith("/staff/answer-keys/"))
    return { success: true, answerKey: { ...answerKeys[0], ...body }, message: DEMO_MESSAGE };

  /* Benign fallback — never crash a demo flow. */
  void last;
  return {
    success: true,
    message: DEMO_MESSAGE,
    items: [],
    subjects,
    classes: onlineClasses,
    documents: documentStore(),
    user,
  };
}

export const FRIENDLY_SERVER_MESSAGE = DEMO_MODE_ENABLED
  ? "The live server is temporarily unavailable. Please try again shortly, or explore instantly with Demo Mode from the login page."
  : SERVER_WAKING_MESSAGE;
