/** Canvas-style demo stores: class assignments, announcements,
 * comments, calendar and notifications. Split from lib/demo.ts
 * for deployment upload size; behavior unchanged. */
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_MESSAGE, onlineClasses, quizzes, subjects } from "./demoCore.ts";

/* ------------------------------------------------------------------ */
/* Canvas-style class assignments (Demo Mode, in-memory only)          */
/*                                                                     */
/* Staff create assignments, students submit a file, staff grade from  */
/* the roster. Everything lives in a module-level store for the page   */
/* session, so create / submit / grade / delete are reflected by later */
/* list and detail calls. Deadlines are computed relative to the first */
/* request so the demo always shows open, due-soon and overdue work.   */
/* ------------------------------------------------------------------ */

type DemoAllowedType = "pdf" | "ppt" | "image";
type DemoClassAssignmentStatus = "draft" | "published" | "closed";

interface DemoRubricCriterion {
  id: string;
  criterion: string;
  points: number;
}

interface DemoSubmission {
  id: string;
  assignmentId: string;
  studentId: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  /** Deterministic demo hash; identical hash (or name+size) flags duplicates. */
  fileHash: string;
  submittedAt: string;
  isLate: boolean;
  status: "submitted" | "graded";
  marks: number | null;
  feedback: string | null;
  gradedAt: string | null;
  /** Per-criterion scores keyed by rubric criterion id, when graded by rubric. */
  rubricScores: Record<string, number> | null;
}

interface DemoClassAssignment {
  id: string;
  staffId: string;
  subjectId: string;
  title: string;
  instructions: string;
  deadline: string;
  maxMarks: number;
  allowedTypes: DemoAllowedType[];
  allowLate: boolean;
  status: DemoClassAssignmentStatus;
  createdAt: string;
  updatedAt: string;
  /** Grading rubric; criterion points should sum to maxMarks. */
  rubric: DemoRubricCriterion[] | null;
  /** Keyed by studentId; the demo student is "demo-student". */
  submissions: Record<string, DemoSubmission>;
}

export const DEMO_ROSTER = [
  { id: "demo-student", fullName: "Aarav Sharma", registerNumber: "DEMO-2026-001", email: "student@demo.edugen.ai" },
  { id: "demo-student-2", fullName: "Priya Reddy", registerNumber: "DEMO-2026-002", email: "priya@demo.edugen.ai" },
  { id: "demo-student-3", fullName: "Karthik Raja", registerNumber: "DEMO-2026-003", email: "karthik@demo.edugen.ai" },
  { id: "demo-student-4", fullName: "Sneha Patel", registerNumber: "DEMO-2026-004", email: "sneha@demo.edugen.ai" },
  { id: "demo-student-5", fullName: "Vikram Singh", registerNumber: "DEMO-2026-005", email: "vikram@demo.edugen.ai" },
  { id: "demo-student-6", fullName: "Ananya Iyer", registerNumber: "DEMO-2026-006", email: "ananya@demo.edugen.ai" },
  { id: "demo-student-7", fullName: "Rohit Kumar", registerNumber: "DEMO-2026-007", email: "rohit@demo.edugen.ai" },
  { id: "demo-student-8", fullName: "Divya Nair", registerNumber: "DEMO-2026-008", email: "divya@demo.edugen.ai" },
  { id: "demo-student-9", fullName: "Arjun Menon", registerNumber: "DEMO-2026-009", email: "arjun@demo.edugen.ai" },
  { id: "demo-student-10", fullName: "Kavya Reddy", registerNumber: "DEMO-2026-010", email: "kavya@demo.edugen.ai" },
];

export function hoursFrom(base: number, hours: number): string {
  return new Date(base + hours * 3_600_000).toISOString();
}

function mimeForFileName(fileName: string): string {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "pdf") return "application/pdf";
  if (ext === "ppt" || ext === "pptx")
    return "application/vnd.openxmlformats-officedocument.presentationml.presentation";
  if (ext === "png") return "image/png";
  if (ext === "jpg" || ext === "jpeg") return "image/jpeg";
  if (ext === "webp") return "image/webp";
  return "application/octet-stream";
}

interface DemoSeedSubmission {
  student: number; // index into DEMO_ROSTER
  /** Hours relative to the deadline; positive means submitted late. */
  offsetHours: number;
  marks?: number;
  feedback?: string;
  rubricScores?: Record<string, number>;
  /** Overrides used to seed one possible-duplicate pair (same name+size+hash). */
  fileName?: string;
  fileSize?: number;
  fileHash?: string;
}

function seedClassAssignments(): DemoClassAssignment[] {
  const base = Date.now();
  const make = (
    seed: Omit<DemoClassAssignment, "staffId" | "submissions" | "rubric"> & {
      rubric?: DemoRubricCriterion[];
      fileSuffix: string;
      seedSubmissions: DemoSeedSubmission[];
    }
  ): DemoClassAssignment => {
    const { fileSuffix, seedSubmissions, rubric, ...assignment } = seed;
    const deadlineMs = Date.parse(assignment.deadline);
    const submissions: Record<string, DemoSubmission> = {};
    for (const entry of seedSubmissions) {
      const student = DEMO_ROSTER[entry.student];
      const submittedAt = hoursFrom(deadlineMs, entry.offsetHours);
      const fileName = entry.fileName ?? `${student.fullName.split(" ")[0]}_${fileSuffix}`;
      submissions[student.id] = {
        id: `${assignment.id}-sub-${entry.student + 1}`,
        assignmentId: assignment.id,
        studentId: student.id,
        fileName,
        mimeType: mimeForFileName(fileName),
        fileSize: entry.fileSize ?? 640_000 + entry.student * 137_000,
        fileHash: entry.fileHash ?? `demo-hash-${assignment.id}-${student.id}`,
        submittedAt,
        isLate: entry.offsetHours > 0,
        status: entry.marks !== undefined ? "graded" : "submitted",
        marks: entry.marks ?? null,
        feedback: entry.feedback ?? null,
        gradedAt: entry.marks !== undefined ? hoursFrom(Date.parse(submittedAt), 20) : null,
        rubricScores: entry.rubricScores ?? null,
      };
    }
    return { ...assignment, staffId: "demo-staff", rubric: rubric ?? null, submissions };
  };

  return [
    make({
      id: "demo-ca-ml-report",
      subjectId: "demo-sub-ml",
      title: "Deep Learning Mini-Project Report",
      instructions:
        "Submit a 6–8 page PDF report on your mini-project: problem statement, dataset, model choice, evaluation metrics and error analysis. Include at least one results table and one chart. (Demo assignment)",
      deadline: hoursFrom(base, 7 * 24),
      maxMarks: 20,
      allowedTypes: ["pdf"],
      allowLate: true,
      status: "published",
      createdAt: hoursFrom(base, -12 * 24),
      updatedAt: hoursFrom(base, -12 * 24),
      fileSuffix: "DeepLearning_MiniProject_Report.pdf",
      rubric: [
        { id: "ml-rubric-problem", criterion: "Problem understanding", points: 5 },
        { id: "ml-rubric-model", criterion: "Model implementation", points: 8 },
        { id: "ml-rubric-results", criterion: "Results & analysis", points: 4 },
        { id: "ml-rubric-report", criterion: "Report quality", points: 3 },
      ],
      // Demo student has submitted (awaiting grade); one classmate graded.
      // Offsets are relative to the deadline (7 days from now), so they must
      // be more than 7 days before it for submittedAt to be in the past:
      // e.g. -7d-5h means submitted 5 hours ago, -11d means 4 days ago.
      seedSubmissions: [
        { student: 0, offsetHours: -7 * 24 - 5 },
        { student: 1, offsetHours: -11 * 24, marks: 18, feedback: "Strong evaluation section — the confusion-matrix discussion was clear and honest.", rubricScores: { "ml-rubric-problem": 5, "ml-rubric-model": 7, "ml-rubric-results": 3, "ml-rubric-report": 3 } },
        // Possible-duplicate pair (demo): Karthik and Sneha submitted a file
        // with the identical name, size and hash, so both roster rows are
        // flagged possibleDuplicate for staff to review. The demo student
        // is deliberately not part of the pair.
        { student: 2, offsetHours: -10 * 24, fileName: "DeepLearning_MiniProject_Report_final.pdf", fileSize: 1_240_000, fileHash: "demo-hash-ml-duplicate-001" },
        { student: 3, offsetHours: -9 * 24, fileName: "DeepLearning_MiniProject_Report_final.pdf", fileSize: 1_240_000, fileHash: "demo-hash-ml-duplicate-001" },
        { student: 5, offsetHours: -8 * 24 },
        { student: 7, offsetHours: -7 * 24 - 26 },
      ],
    }),
    make({
      id: "demo-ca-dv-dashboard",
      subjectId: "demo-sub-dv",
      title: "Data Visualization Dashboard Presentation",
      instructions:
        "Present your dashboard as a PPT (8–10 slides): audience, data sources, chart choices and why, key insights, and one slide on misleading-visualisation pitfalls you avoided. (Demo assignment)",
      deadline: hoursFrom(base, 36),
      maxMarks: 15,
      allowedTypes: ["ppt", "pdf"],
      allowLate: true,
      status: "published",
      createdAt: hoursFrom(base, -6 * 24),
      updatedAt: hoursFrom(base, -6 * 24),
      fileSuffix: "DV_Dashboard.pptx",
      // Due soon; demo student has not submitted yet.
      seedSubmissions: [
        { student: 1, offsetHours: -5 * 24, marks: 13, feedback: "Clean slide flow; label your axes on slide 6." },
        { student: 3, offsetHours: -3 * 24 },
        { student: 4, offsetHours: -2 * 24 },
        // Deadline is 36h from now, so -40h = submitted 4 hours ago.
        { student: 8, offsetHours: -40 },
      ],
    }),
    make({
      id: "demo-ca-dbms-er",
      subjectId: "demo-sub-dbms",
      title: "DBMS ER Diagram — Library Management System",
      instructions:
        "Draw the ER diagram for a library management system (members, books, copies, loans, fines) with cardinalities, then convert it to relational tables showing primary and foreign keys. PDF or a clear photo/scan image. (Demo assignment)",
      deadline: hoursFrom(base, -4 * 24),
      maxMarks: 20,
      allowedTypes: ["pdf", "image"],
      allowLate: false,
      status: "closed",
      createdAt: hoursFrom(base, -14 * 24),
      updatedAt: hoursFrom(base, -3 * 24),
      fileSuffix: "DBMS_ER_Diagram.pdf",
      rubric: [
        { id: "dbms-rubric-entities", criterion: "Entities & attributes", points: 5 },
        { id: "dbms-rubric-relationships", criterion: "Relationships & cardinality", points: 6 },
        { id: "dbms-rubric-keys", criterion: "Keys & weak entities", points: 5 },
        { id: "dbms-rubric-normalisation", criterion: "Normalisation & presentation", points: 4 },
      ],
      // Closed and mostly graded; demo student graded with feedback, one late.
      seedSubmissions: [
        { student: 0, offsetHours: -26, marks: 17, feedback: "Good normalisation. Weak entity for book copies was handled well; add the fine calculation rule next time.", rubricScores: { "dbms-rubric-entities": 4, "dbms-rubric-relationships": 5, "dbms-rubric-keys": 4, "dbms-rubric-normalisation": 4 } },
        { student: 1, offsetHours: -50, marks: 19, feedback: "Excellent — cardinalities and key choices all justified." },
        { student: 2, offsetHours: -30, marks: 15, feedback: "Missing the reservation relationship; otherwise solid." },
        { student: 3, offsetHours: -12, marks: 16, feedback: "Clear diagram; table conversion has one redundant attribute." },
        { student: 4, offsetHours: 9, marks: 12, feedback: "Submitted late. Core entities are right, but loans/fines need work." },
        { student: 5, offsetHours: -40, marks: 18, feedback: "Very neat presentation and correct weak-entity handling." },
        { student: 6, offsetHours: -8 },
        { student: 8, offsetHours: -18, marks: 14, feedback: "Cardinalities on member–loan need revisiting." },
      ],
    }),
    make({
      id: "demo-ca-cn-wireshark",
      subjectId: "demo-sub-cn",
      title: "Computer Networks — Wireshark Packet Capture Analysis",
      instructions:
        "Capture a short browsing session in Wireshark and submit a PDF analysing the DNS, TCP three-way handshake and HTTP request/response packets, with annotated screenshots. Late submissions are accepted with a penalty. (Demo assignment)",
      deadline: hoursFrom(base, -2 * 24),
      maxMarks: 10,
      allowedTypes: ["pdf", "image"],
      allowLate: true,
      status: "published",
      createdAt: hoursFrom(base, -10 * 24),
      updatedAt: hoursFrom(base, -10 * 24),
      fileSuffix: "CN_Wireshark_Analysis.pdf",
      // Overdue for the demo student (late submission still allowed).
      seedSubmissions: [
        { student: 1, offsetHours: -3 * 24, marks: 9, feedback: "Handshake annotation was spot on." },
        { student: 2, offsetHours: -28 },
        { student: 4, offsetHours: -10 },
        { student: 6, offsetHours: 14 },
        { student: 9, offsetHours: -16 },
      ],
    }),
  ];
}

let classAssignmentStore: DemoClassAssignment[] | null = null;
let classAssignmentCounter = 0;

export function getClassAssignmentStore(): DemoClassAssignment[] {
  if (!classAssignmentStore) classAssignmentStore = seedClassAssignments();
  return classAssignmentStore;
}

function derivedClassAssignmentStatus(a: DemoClassAssignment): string {
  if (a.status === "draft") return "draft";
  if (a.status === "closed") return "closed";
  const msLeft = Date.parse(a.deadline) - Date.now();
  if (msLeft < 0) return "overdue";
  if (msLeft <= 48 * 3_600_000) return "due_soon";
  return "open";
}

/**
 * Student ids whose submission looks like a duplicate of another student's
 * on the same assignment: identical fileHash, or identical fileName+fileSize.
 */
function duplicateStudentIds(a: DemoClassAssignment): Set<string> {
  const byHash = new Map<string, string[]>();
  const byNameSize = new Map<string, string[]>();
  for (const s of Object.values(a.submissions)) {
    if (s.fileHash) byHash.set(s.fileHash, [...(byHash.get(s.fileHash) ?? []), s.studentId]);
    const key = `${s.fileName.toLowerCase()}|${s.fileSize}`;
    byNameSize.set(key, [...(byNameSize.get(key) ?? []), s.studentId]);
  }
  const flagged = new Set<string>();
  for (const group of [...byHash.values(), ...byNameSize.values()])
    if (group.length > 1) for (const id of group) flagged.add(id);
  return flagged;
}

function serializeSubmission(a: DemoClassAssignment, s: DemoSubmission) {
  return { ...s, possibleDuplicate: duplicateStudentIds(a).has(s.studentId) };
}

function serializeClassAssignment(a: DemoClassAssignment) {
  const subjectRow = subjects.find((s) => s.id === a.subjectId) ?? subjects[0];
  const mySubmission = a.submissions["demo-student"] ?? null;
  return {
    id: a.id,
    staffId: a.staffId,
    staffName: "Dr. Meera Nair",
    subjectId: a.subjectId,
    subjectCode: subjectRow.subject_code,
    subjectName: subjectRow.subject_name,
    title: a.title,
    instructions: a.instructions,
    deadline: a.deadline,
    maxMarks: a.maxMarks,
    allowedTypes: [...a.allowedTypes],
    allowLate: a.allowLate,
    status: a.status,
    derivedStatus: derivedClassAssignmentStatus(a),
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    rubric: a.rubric ? a.rubric.map((r) => ({ ...r })) : null,
    submittedCount: Object.keys(a.submissions).length,
    totalStudents: DEMO_ROSTER.length,
    mySubmission: mySubmission ? serializeSubmission(a, mySubmission) : null,
  };
}

function classAssignmentSummary(a: DemoClassAssignment) {
  const all = Object.values(a.submissions);
  const graded = all.filter((s) => s.status === "graded" && s.marks !== null);
  return {
    totalStudents: DEMO_ROSTER.length,
    eligibleStudents: DEMO_ROSTER.length,
    submittedCount: all.length,
    notSubmittedCount: DEMO_ROSTER.length - all.length,
    lateCount: all.filter((s) => s.isLate).length,
    gradedCount: graded.length,
    ungradedCount: all.length - graded.length,
    averageMarks: graded.length
      ? Math.round((graded.reduce((sum, s) => sum + (s.marks ?? 0), 0) / graded.length) * 10) / 10
      : null,
    submissionRate: Math.round((all.length / DEMO_ROSTER.length) * 100),
  };
}

function serializeClassAssignmentRoster(a: DemoClassAssignment) {
  const duplicates = duplicateStudentIds(a);
  return DEMO_ROSTER.map((student) => {
    const submission = a.submissions[student.id] ?? null;
    return {
      id: student.id,
      studentId: student.id,
      studentName: student.fullName,
      fullName: student.fullName,
      name: student.fullName,
      registerNumber: student.registerNumber,
      email: student.email,
      submitted: submission !== null,
      status: submission ? submission.status : "not_submitted",
      isLate: submission?.isLate ?? false,
      submissionId: submission?.id ?? null,
      fileName: submission?.fileName ?? null,
      fileSize: submission?.fileSize ?? null,
      fileHash: submission?.fileHash ?? null,
      submittedAt: submission?.submittedAt ?? null,
      marks: submission?.marks ?? null,
      feedback: submission?.feedback ?? null,
      rubricScores: submission?.rubricScores ?? null,
      commentCount: commentCountFor(a.id, student.id),
      possibleDuplicate: submission !== null && duplicates.has(student.id),
      submission: submission ? serializeSubmission(a, submission) : null,
    };
  });
}

function normalizeAllowedTypes(input: unknown, fallback: DemoAllowedType[]): DemoAllowedType[] {
  if (!Array.isArray(input)) return [...fallback];
  const mapped = input
    .map((value) => String(value).toLowerCase().replace(/^\./, ""))
    .map((value): DemoAllowedType | null => {
      if (value === "pdf") return "pdf";
      if (value === "ppt" || value === "pptx" || value === "presentation") return "ppt";
      if (["image", "png", "jpg", "jpeg", "webp"].includes(value)) return "image";
      return null;
    })
    .filter((value): value is DemoAllowedType => value !== null);
  return mapped.length ? [...new Set(mapped)] : [...fallback];
}

function normalizeRubric(input: unknown): DemoRubricCriterion[] | null {
  if (!Array.isArray(input)) return null;
  const rows = input
    .map((raw, i): DemoRubricCriterion | null => {
      if (!raw || typeof raw !== "object") return null;
      const row = raw as Record<string, unknown>;
      const criterion = [row.criterion, row.title, row.name, row.label].find(
        (v): v is string => typeof v === "string" && v.trim().length > 0
      );
      const points = Number(row.points ?? row.maxPoints ?? row.marks);
      if (!criterion || !Number.isFinite(points) || points <= 0) return null;
      return {
        id: typeof row.id === "string" && row.id ? row.id : `demo-rubric-${i + 1}`,
        criterion: criterion.trim(),
        points,
      };
    })
    .filter((r): r is DemoRubricCriterion => r !== null);
  return rows.length ? rows : null;
}

/** Accepts {criterionId: score} or [{id, score|points}]; clamps to rubric. */
function normalizeRubricScores(
  input: unknown,
  rubric: DemoRubricCriterion[] | null
): Record<string, number> | null {
  const raw: Record<string, unknown> = {};
  if (Array.isArray(input)) {
    for (const entry of input) {
      if (entry && typeof entry === "object") {
        const row = entry as Record<string, unknown>;
        const id = row.id ?? row.criterionId;
        if (typeof id === "string") raw[id] = row.score ?? row.points ?? row.marks;
      }
    }
  } else if (input && typeof input === "object") {
    Object.assign(raw, input as Record<string, unknown>);
  } else {
    return null;
  }
  const scores: Record<string, number> = {};
  for (const [id, value] of Object.entries(raw)) {
    const score = Number(value);
    if (!Number.isFinite(score)) continue;
    const cap = rubric?.find((r) => r.id === id)?.points;
    scores[id] = Math.max(0, cap !== undefined ? Math.min(score, cap) : score);
  }
  return Object.keys(scores).length ? scores : null;
}

function applyClassAssignmentBody(a: DemoClassAssignment, body: Record<string, unknown>): void {
  if (typeof body.title === "string" && body.title.trim()) a.title = body.title.trim();
  if (typeof body.instructions === "string") a.instructions = body.instructions;
  const deadline = body.deadline ?? body.dueDate;
  if (typeof deadline === "string" && !Number.isNaN(Date.parse(deadline)))
    a.deadline = new Date(deadline).toISOString();
  const maxMarks = Number(body.maxMarks);
  if (Number.isFinite(maxMarks) && maxMarks > 0) a.maxMarks = maxMarks;
  if (body.allowedTypes !== undefined)
    a.allowedTypes = normalizeAllowedTypes(body.allowedTypes, a.allowedTypes);
  if (typeof body.allowLate === "boolean") a.allowLate = body.allowLate;
  if (body.status === "draft" || body.status === "published" || body.status === "closed")
    a.status = body.status;
  if (typeof body.subjectId === "string" && subjects.some((s) => s.id === body.subjectId))
    a.subjectId = body.subjectId;
  if (body.rubric !== undefined) a.rubric = normalizeRubric(body.rubric);
  a.updatedAt = new Date().toISOString();
}

function extractDemoUpload(
  options: RequestInit,
  body: Record<string, unknown>
): { fileName: string; fileSize: number; mimeType: string } {
  if (typeof FormData !== "undefined" && options.body instanceof FormData) {
    const preferred = options.body.get("file");
    const candidates = preferred ? [preferred] : [...options.body.values()];
    for (const value of candidates) {
      if (value && typeof value === "object" && "name" in value) {
        const file = value as File;
        return {
          fileName: file.name || "submission.pdf",
          fileSize: file.size || 512_000,
          mimeType: file.type || mimeForFileName(file.name || "submission.pdf"),
        };
      }
    }
  }
  const fileName =
    typeof body.fileName === "string" && body.fileName ? body.fileName : "submission.pdf";
  return {
    fileName,
    fileSize: Number(body.fileSize) > 0 ? Number(body.fileSize) : 512_000,
    mimeType:
      typeof body.mimeType === "string" && body.mimeType
        ? body.mimeType
        : mimeForFileName(fileName),
  };
}

/**
 * Handles /staff/class-assignments* and /student/class-assignments*.
 * Returns null for any other path so demoResponse can continue.
 */
export function demoClassAssignmentResponse(
  cleanPath: string,
  method: string,
  body: Record<string, unknown>,
  options: RequestInit,
  query: string
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  const seg = path.split("/").filter(Boolean);
  const isStaff = seg[0] === "staff" && seg[1] === "class-assignments";
  const isStudent = seg[0] === "student" && seg[1] === "class-assignments";
  if (!isStaff && !isStudent) return null;

  const store = getClassAssignmentStore();
  const find = (id: string) => store.find((a) => a.id === id);

  /* List / create */
  if (seg.length === 2) {
    if (isStaff && method === "POST") {
      classAssignmentCounter += 1;
      const created: DemoClassAssignment = {
        id: `demo-ca-${Date.now()}-${classAssignmentCounter}`,
        staffId: "demo-staff",
        subjectId: subjects[0].id,
        title: "Untitled Assignment (Demo)",
        instructions: "",
        deadline: hoursFrom(Date.now(), 7 * 24),
        maxMarks: 10,
        allowedTypes: ["pdf"],
        allowLate: true,
        status: "published",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        rubric: null,
        submissions: {},
      };
      applyClassAssignmentBody(created, body);
      store.unshift(created);
      return { success: true, assignment: serializeClassAssignment(created), message: DEMO_MESSAGE };
    }
    const params = new URLSearchParams(query);
    let rows = isStudent ? store.filter((a) => a.status !== "draft") : [...store];
    const subjectId = params.get("subjectId");
    const status = params.get("status");
    const search = params.get("search")?.toLowerCase();
    if (subjectId) rows = rows.filter((a) => a.subjectId === subjectId);
    if (status) rows = rows.filter((a) => a.status === status || derivedClassAssignmentStatus(a) === status);
    if (search) rows = rows.filter((a) => a.title.toLowerCase().includes(search));
    rows.sort((x, y) =>
      isStudent
        ? Date.parse(x.deadline) - Date.parse(y.deadline)
        : Date.parse(y.createdAt) - Date.parse(x.createdAt)
    );
    return { success: true, assignments: rows.map(serializeClassAssignment), message: DEMO_MESSAGE };
  }

  const assignment = find(seg[2]);
  /* Benign demo convention: unknown ids fall back to a sample assignment. */
  const fallback = assignment ?? store[0];

  /* Comment threads: student sees/posts on their own thread; staff reads
     and replies on a named student's thread. Both share one store, so a
     staff reply to the demo student appears in the student thread. */
  const isStudentComments = isStudent && seg.length === 4 && seg[3] === "comments";
  const isStaffComments =
    isStaff && seg.length === 6 && seg[3] === "students" && seg[5] === "comments";
  if (isStudentComments || isStaffComments) {
    const studentId = isStudentComments ? "demo-student" : seg[4];
    if (method === "POST") {
      const text = [body.body, body.message, body.text, body.comment].find(
        (v): v is string => typeof v === "string" && v.trim().length > 0
      );
      const comment = text
        ? addDemoComment(seg[2], studentId, isStudentComments ? "student" : "staff", text.trim())
        : null;
      return {
        success: true,
        comment,
        comments: demoCommentsFor(seg[2], studentId),
        message: DEMO_MESSAGE,
      };
    }
    return { success: true, comments: demoCommentsFor(seg[2], studentId), message: DEMO_MESSAGE };
  }

  /* Bulk download: Demo Mode cannot zip real files, so return a clearly
     labelled manifest the client saves as a .txt blob download. */
  if (
    isStaff &&
    method === "GET" &&
    seg.length === 5 &&
    seg[3] === "submissions" &&
    seg[4] === "download-all"
  ) {
    if (!fallback) return { success: true, filename: "submissions-demo-manifest.txt", content: "DEMO manifest — no submissions.", message: DEMO_MESSAGE };
    const slug =
      fallback.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") ||
      "assignment";
    return {
      success: true,
      filename: `${slug}-submissions-demo-manifest.txt`,
      content: demoSubmissionsManifest(fallback),
      message: DEMO_MESSAGE,
    };
  }

  /* Downloads: api.ts downloadFile already serves a demo .txt in Demo
     Mode; if a client routes a download through request() instead,
     answer with the same benign envelope rather than an error. */
  if (method === "GET" && seg.includes("download")) {
    const submissionId = seg[3] === "submissions" ? seg[4] : undefined;
    const submission = fallback
      ? Object.values(fallback.submissions).find(
          (s) => s.id === submissionId || s.studentId === submissionId
        ) ?? fallback.submissions["demo-student"] ?? null
      : null;
    return {
      success: true,
      message: DEMO_MESSAGE,
      fileName: (submission?.fileName ?? "submission.pdf").replace(/\.[^.]+$/, "") + "-demo.txt",
      submission: submission && fallback ? serializeSubmission(fallback, submission) : null,
    };
  }

  /* Grade one roster submission (accept submission id or student id). */
  if (isStaff && seg.length === 6 && seg[3] === "submissions" && seg[5] === "grade") {
    if (!assignment) return { success: true, submission: null, message: DEMO_MESSAGE };
    let submission = Object.values(assignment.submissions).find(
      (s) => s.id === seg[4] || s.studentId === seg[4]
    );
    if (!submission && DEMO_ROSTER.some((s) => s.id === seg[4])) {
      submission = {
        id: `${assignment.id}-sub-${seg[4]}`,
        assignmentId: assignment.id,
        studentId: seg[4],
        fileName: "submission.pdf",
        mimeType: "application/pdf",
        fileSize: 512_000,
        fileHash: `demo-hash-${assignment.id}-${seg[4]}`,
        submittedAt: new Date().toISOString(),
        isLate: Date.now() > Date.parse(assignment.deadline),
        status: "submitted",
        marks: null,
        feedback: null,
        gradedAt: null,
        rubricScores: null,
      };
      assignment.submissions[seg[4]] = submission;
    }
    if (!submission) return { success: true, submission: null, message: DEMO_MESSAGE };
    const rubricScores = normalizeRubricScores(body.rubricScores, assignment.rubric);
    if (rubricScores) {
      submission.rubricScores = rubricScores;
      const sum = Object.values(rubricScores).reduce((total, v) => total + v, 0);
      submission.marks = Math.min(Math.max(sum, 0), assignment.maxMarks);
    } else {
      const marks = Number(body.marks ?? body.score);
      if (Number.isFinite(marks))
        submission.marks = Math.min(Math.max(marks, 0), assignment.maxMarks);
    }
    const feedback = body.feedback ?? body.comment;
    if (typeof feedback === "string") submission.feedback = feedback;
    submission.status = "graded";
    submission.gradedAt = new Date().toISOString();
    assignment.updatedAt = submission.gradedAt;
    return {
      success: true,
      submission: serializeSubmission(assignment, submission),
      assignment: serializeClassAssignment(assignment),
      message: DEMO_MESSAGE,
    };
  }

  /* Student submits (or resubmits) a file. */
  if (isStudent && seg.length === 4 && seg[3] === "submit" && method === "POST") {
    if (!assignment) return { success: true, submission: null, mySubmission: null, message: DEMO_MESSAGE };
    const upload = extractDemoUpload(options, body);
    const existing = assignment.submissions["demo-student"];
    const submission: DemoSubmission = {
      id: existing?.id ?? `${assignment.id}-sub-demo-student`,
      assignmentId: assignment.id,
      studentId: "demo-student",
      fileName: upload.fileName,
      mimeType: upload.mimeType,
      fileSize: upload.fileSize,
      // Same name+size as a classmate's file yields the same demo hash, so
      // duplicate flagging reacts to resubmissions too.
      fileHash: `demo-hash-${upload.fileName.toLowerCase()}-${upload.fileSize}`,
      submittedAt: new Date().toISOString(),
      isLate: Date.now() > Date.parse(assignment.deadline),
      status: "submitted",
      marks: null,
      feedback: null,
      gradedAt: null,
      rubricScores: null,
    };
    assignment.submissions["demo-student"] = submission;
    assignment.updatedAt = submission.submittedAt;
    return {
      success: true,
      submission: serializeSubmission(assignment, submission),
      mySubmission: serializeSubmission(assignment, submission),
      assignment: serializeClassAssignment(assignment),
      message: DEMO_MESSAGE,
    };
  }

  /* Detail / update / delete */
  if (seg.length === 3) {
    if (method === "DELETE") {
      const index = store.findIndex((a) => a.id === seg[2]);
      if (index >= 0) store.splice(index, 1);
      return { success: true, message: DEMO_MESSAGE };
    }
    if ((method === "PATCH" || method === "PUT") && assignment)
      applyClassAssignmentBody(assignment, body);
    if (!fallback) return { success: true, assignment: null, message: DEMO_MESSAGE };
    if (isStaff)
      return {
        success: true,
        assignment: serializeClassAssignment(fallback),
        roster: serializeClassAssignmentRoster(fallback),
        summary: classAssignmentSummary(fallback),
        message: DEMO_MESSAGE,
      };
    const serialized = serializeClassAssignment(fallback);
    return {
      success: true,
      assignment: serialized,
      mySubmission: serialized.mySubmission,
      message: DEMO_MESSAGE,
    };
  }

  /* Any other sub-path under class-assignments stays benign. */
  return {
    success: true,
    assignment: fallback ? serializeClassAssignment(fallback) : null,
    message: DEMO_MESSAGE,
  };
}

/* ------------------------------------------------------------------ */
/* Canvas bundle: announcements, submission comments, bulk-download   */
/* manifest, calendar and deadline-reminder notification (Demo Mode,   */
/* in-memory only; dates relative to first request like assignments).  */
/* ------------------------------------------------------------------ */

/* ---- Announcements ---- */

interface DemoAnnouncement {
  id: string;
  subjectId: string;
  staffId: string;
  title: string;
  message: string;
  isPinned: boolean;
  status: "draft" | "published";
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  /** Read state for the demo student (the only demo reader). */
  isRead: boolean;
}

let announcementStore: DemoAnnouncement[] | null = null;
let announcementCounter = 0;

function seedAnnouncements(): DemoAnnouncement[] {
  const base = Date.now();
  const make = (
    seed: Omit<DemoAnnouncement, "staffId" | "publishedAt" | "updatedAt"> & {
      publishedHoursAgo: number | null;
    }
  ): DemoAnnouncement => {
    const { publishedHoursAgo, ...rest } = seed;
    return {
      ...rest,
      staffId: "demo-staff",
      publishedAt: publishedHoursAgo === null ? null : hoursFrom(base, -publishedHoursAgo),
      updatedAt: rest.createdAt,
    };
  };
  return [
    make({
      id: "demo-ann-ml-internal",
      subjectId: "demo-sub-ml",
      title: "Internal Assessment I — syllabus and schedule",
      message:
        "Internal Assessment I for Deep Learning (AD3501) covers Units 1–2 (Deep Networks Basics and Convolutional Neural Networks). Bring your mini-project report draft for a quick review after the test. (Demo announcement)",
      isPinned: true,
      status: "published",
      createdAt: hoursFrom(base, -50),
      publishedHoursAgo: 48,
      isRead: false,
    }),
    make({
      id: "demo-ann-dv-dashboard",
      subjectId: "demo-sub-dv",
      title: "Dashboard presentation — submission reminder",
      message:
        "Your Data Visualization dashboard presentation is due soon. Keep it to 8–10 slides and label every axis — unlabelled charts will lose marks. (Demo announcement)",
      isPinned: false,
      status: "published",
      createdAt: hoursFrom(base, -6),
      publishedHoursAgo: 6,
      isRead: false,
    }),
    make({
      id: "demo-ann-ml-quiz",
      subjectId: "demo-sub-ml",
      title: "Unit 1 quiz results are out",
      message:
        "Results for the Deep Learning Unit 1 Deep Networks Basics check are published. Review the overfitting, validation-set and regularization questions before the next class. (Demo announcement)",
      isPinned: false,
      status: "published",
      createdAt: hoursFrom(base, -26),
      publishedHoursAgo: 25,
      isRead: true,
    }),
    make({
      id: "demo-ann-dbms-lab",
      subjectId: "demo-sub-dbms",
      title: "DBMS lab — bring your ER diagram printout",
      message:
        "Please bring a printed copy of your library-management ER diagram to this week's DBMS lab for the viva. (Demo announcement)",
      isPinned: false,
      status: "published",
      createdAt: hoursFrom(base, -74),
      publishedHoursAgo: 72,
      isRead: true,
    }),
    make({
      id: "demo-ann-cn-wireshark",
      subjectId: "demo-sub-cn",
      title: "Wireshark analysis — late submissions",
      message:
        "Late Wireshark packet-capture submissions are still accepted with a small penalty. Annotate the TCP handshake screenshots clearly. (Demo announcement)",
      isPinned: false,
      status: "published",
      createdAt: hoursFrom(base, -122),
      publishedHoursAgo: 120,
      isRead: true,
    }),
    make({
      id: "demo-ann-cn-draft",
      subjectId: "demo-sub-cn",
      title: "Guest lecture on network security (draft)",
      message:
        "Draft: a guest lecture on network security is being planned. Details to be confirmed before publishing. (Demo draft)",
      isPinned: false,
      status: "draft",
      createdAt: hoursFrom(base, -3),
      publishedHoursAgo: null,
      isRead: false,
    }),
  ];
}

function getAnnouncementStore(): DemoAnnouncement[] {
  if (!announcementStore) announcementStore = seedAnnouncements();
  return announcementStore;
}

function serializeAnnouncement(a: DemoAnnouncement) {
  const subjectRow = subjects.find((s) => s.id === a.subjectId) ?? subjects[0];
  return {
    id: a.id,
    subjectId: a.subjectId,
    subjectCode: subjectRow.subject_code,
    subjectName: subjectRow.subject_name,
    staffId: a.staffId,
    staffName: "Dr. Meera Nair",
    title: a.title,
    message: a.message,
    isPinned: a.isPinned,
    status: a.status,
    publishedAt: a.publishedAt,
    createdAt: a.createdAt,
    updatedAt: a.updatedAt,
    isRead: a.isRead,
  };
}

/** Pinned first, then newest published (drafts by creation time). */
function sortAnnouncements(rows: DemoAnnouncement[]): DemoAnnouncement[] {
  return [...rows].sort((x, y) => {
    if (x.isPinned !== y.isPinned) return x.isPinned ? -1 : 1;
    const xTime = Date.parse(x.publishedAt ?? x.createdAt);
    const yTime = Date.parse(y.publishedAt ?? y.createdAt);
    return yTime - xTime;
  });
}

function applyAnnouncementBody(a: DemoAnnouncement, body: Record<string, unknown>): void {
  if (typeof body.subjectId === "string" && subjects.some((s) => s.id === body.subjectId))
    a.subjectId = body.subjectId;
  if (typeof body.title === "string" && body.title.trim()) a.title = body.title.trim();
  if (typeof body.message === "string") a.message = body.message;
  if (typeof body.isPinned === "boolean") a.isPinned = body.isPinned;
  if (body.status === "draft" || body.status === "published") {
    if (body.status === "published" && a.status !== "published")
      a.publishedAt = new Date().toISOString();
    if (body.status === "draft") a.publishedAt = null;
    a.status = body.status;
  }
  a.updatedAt = new Date().toISOString();
}

export function demoAnnouncementResponse(
  cleanPath: string,
  method: string,
  body: Record<string, unknown>,
  query: string
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  const seg = path.split("/").filter(Boolean);
  const isStaff = seg[0] === "staff" && seg[1] === "announcements";
  const isStudent = seg[0] === "student" && seg[1] === "announcements";
  if (!isStaff && !isStudent) return null;

  const store = getAnnouncementStore();

  if (seg.length === 2) {
    if (isStaff && method === "POST") {
      announcementCounter += 1;
      const now = new Date().toISOString();
      const created: DemoAnnouncement = {
        id: `demo-ann-${Date.now()}-${announcementCounter}`,
        subjectId: subjects[0].id,
        staffId: "demo-staff",
        title: "Untitled Announcement (Demo)",
        message: "",
        isPinned: false,
        status: "draft",
        publishedAt: null,
        createdAt: now,
        updatedAt: now,
        isRead: false,
      };
      // Default to published unless the caller explicitly sends a status.
      applyAnnouncementBody(created, { status: "published", ...body });
      store.unshift(created);
      return { success: true, announcement: serializeAnnouncement(created), message: DEMO_MESSAGE };
    }
    const params = new URLSearchParams(query);
    let rows = isStudent ? store.filter((a) => a.status === "published") : [...store];
    const subjectId = params.get("subjectId");
    const status = params.get("status");
    const search = params.get("search")?.toLowerCase();
    if (subjectId) rows = rows.filter((a) => a.subjectId === subjectId);
    if (status) rows = rows.filter((a) => a.status === status);
    if (search)
      rows = rows.filter(
        (a) => a.title.toLowerCase().includes(search) || a.message.toLowerCase().includes(search)
      );
    const announcements = sortAnnouncements(rows).map(serializeAnnouncement);
    return {
      success: true,
      announcements,
      unreadCount: announcements.filter((a) => !a.isRead).length,
      message: DEMO_MESSAGE,
    };
  }

  const announcement = store.find((a) => a.id === seg[2]);

  if (isStudent && seg.length === 4 && seg[3] === "read" && method === "POST") {
    if (announcement) announcement.isRead = true;
    return {
      success: true,
      announcement: announcement ? serializeAnnouncement(announcement) : null,
      message: DEMO_MESSAGE,
    };
  }

  if (isStaff && seg.length === 3) {
    if (method === "DELETE") {
      const index = store.findIndex((a) => a.id === seg[2]);
      if (index >= 0) store.splice(index, 1);
      return { success: true, message: DEMO_MESSAGE };
    }
    if ((method === "PATCH" || method === "PUT") && announcement)
      applyAnnouncementBody(announcement, body);
    return {
      success: true,
      announcement: announcement ? serializeAnnouncement(announcement) : null,
      message: DEMO_MESSAGE,
    };
  }

  return { success: true, announcements: [], message: DEMO_MESSAGE };
}

/* ---- Submission comments ---- */

interface DemoComment {
  id: string;
  assignmentId: string;
  studentId: string;
  authorId: string;
  authorRole: "student" | "staff";
  authorName: string;
  body: string;
  createdAt: string;
}

/** Keyed by `${assignmentId}:${studentId}` — one thread per student. */
let commentStore: Map<string, DemoComment[]> | null = null;
let commentCounter = 0;

function seedComments(): Map<string, DemoComment[]> {
  const base = Date.now();
  const thread = (assignmentId: string, studentId: string, rows: DemoComment[]) =>
    [`${assignmentId}:${studentId}`, rows] as const;
  return new Map([
    thread("demo-ca-ml-report", "demo-student", [
      {
        id: "demo-comment-ml-1",
        assignmentId: "demo-ca-ml-report",
        studentId: "demo-student",
        authorId: "demo-student",
        authorRole: "student",
        authorName: "Aarav Sharma",
        body: "Ma'am, should the error analysis section include the confusion matrix for both models, or only the final one? (Demo comment)",
        createdAt: hoursFrom(base, -30),
      },
      {
        id: "demo-comment-ml-2",
        assignmentId: "demo-ca-ml-report",
        studentId: "demo-student",
        authorId: "demo-staff",
        authorRole: "staff",
        authorName: "Dr. Meera Nair",
        body: "Include both, Aarav — comparing the two confusion matrices is exactly what shows why you picked the final model. (Demo reply)",
        createdAt: hoursFrom(base, -26),
      },
    ]),
    thread("demo-ca-ml-report", "demo-student-2", [
      {
        id: "demo-comment-ml-3",
        assignmentId: "demo-ca-ml-report",
        studentId: "demo-student-2",
        authorId: "demo-staff",
        authorRole: "staff",
        authorName: "Dr. Meera Nair",
        body: "Nice work, Priya — the evaluation section was clear and honest about the model's limits. (Demo comment)",
        createdAt: hoursFrom(base, -20),
      },
    ]),
  ]);
}

function getCommentStore(): Map<string, DemoComment[]> {
  if (!commentStore) commentStore = seedComments();
  return commentStore;
}

function demoCommentsFor(assignmentId: string, studentId: string): DemoComment[] {
  return (getCommentStore().get(`${assignmentId}:${studentId}`) ?? []).map((c) => ({ ...c }));
}

function commentCountFor(assignmentId: string, studentId: string): number {
  return getCommentStore().get(`${assignmentId}:${studentId}`)?.length ?? 0;
}

function addDemoComment(
  assignmentId: string,
  studentId: string,
  authorRole: "student" | "staff",
  text: string
): DemoComment {
  commentCounter += 1;
  const rosterStudent = DEMO_ROSTER.find((s) => s.id === studentId);
  const comment: DemoComment = {
    id: `demo-comment-${Date.now()}-${commentCounter}`,
    assignmentId,
    studentId,
    authorId: authorRole === "staff" ? "demo-staff" : studentId,
    authorRole,
    authorName:
      authorRole === "staff" ? "Dr. Meera Nair" : rosterStudent?.fullName ?? "Demo Student",
    body: text,
    createdAt: new Date().toISOString(),
  };
  const key = `${assignmentId}:${studentId}`;
  const store = getCommentStore();
  store.set(key, [...(store.get(key) ?? []), comment]);
  return { ...comment };
}

/* ---- Bulk-download manifest ---- */

function demoSubmissionsManifest(a: DemoClassAssignment): string {
  const subjectRow = subjects.find((s) => s.id === a.subjectId) ?? subjects[0];
  const duplicates = duplicateStudentIds(a);
  const submitted = DEMO_ROSTER.filter((s) => a.submissions[s.id]);
  const lines = [
    "DEMO MANIFEST — EduGen AI Demo Mode",
    "This is sample data only. In the live system this download is a ZIP of the actual submission files; Demo Mode lists them instead.",
    "",
    `Assignment: ${a.title}`,
    `Subject: ${subjectRow.subject_code} — ${subjectRow.subject_name}`,
    `Deadline: ${a.deadline}`,
    `Max marks: ${a.maxMarks}`,
    `Submitted: ${submitted.length} of ${DEMO_ROSTER.length} students`,
    "",
    "Submissions:",
  ];
  if (submitted.length === 0) lines.push("- (none yet)");
  for (const student of submitted) {
    const s = a.submissions[student.id];
    const flags = [
      s.isLate ? "LATE" : "on time",
      duplicates.has(student.id) ? "POSSIBLE DUPLICATE" : null,
      s.status === "graded" ? `graded ${s.marks}/${a.maxMarks}` : "not graded yet",
    ]
      .filter(Boolean)
      .join(", ");
    lines.push(
      `- ${student.fullName} (${student.registerNumber}) — ${s.fileName} — ${(s.fileSize / 1024).toFixed(0)} KB — submitted ${s.submittedAt} — ${flags}`
    );
  }
  const missing = DEMO_ROSTER.filter((s) => !a.submissions[s.id]);
  if (missing.length > 0) {
    lines.push("", "Not submitted:");
    for (const student of missing)
      lines.push(`- ${student.fullName} (${student.registerNumber})`);
  }
  return lines.join("\n") + "\n";
}

/* ---- Calendar ---- */

interface DemoCalendarEvent {
  id: string;
  type: "assignment" | "online_class" | "quiz";
  title: string;
  subjectCode: string;
  subjectName: string;
  startAt: string;
  endAt: string;
  href: string;
  status: string;
}

/**
 * Assignment deadlines come from the class-assignment store. The demo
 * online classes / quizzes carry no usable dates (fixed date / null
 * window), so their calendar events are seeded relative to now — some
 * past, some upcoming — reusing the same ids, titles and subjects.
 */
function demoCalendarEvents(role: "student" | "staff"): DemoCalendarEvent[] {
  const base = Date.now();
  const subjectOf = (subjectId: string) =>
    subjects.find((s) => s.id === subjectId) ?? subjects[0];

  const assignmentEvents: DemoCalendarEvent[] = getClassAssignmentStore()
    .filter((a) => role === "staff" || a.status !== "draft")
    .map((a) => {
      const s = subjectOf(a.subjectId);
      return {
        id: `calendar-assignment-${a.id}`,
        type: "assignment" as const,
        title: a.title,
        subjectCode: s.subject_code,
        subjectName: s.subject_name,
        startAt: a.deadline,
        endAt: a.deadline,
        href:
          role === "student"
            ? `/student/assignments/${a.id}`
            : `/staff/class-assignments/${a.id}`,
        status: derivedClassAssignmentStatus(a),
      };
    });

  const classSeeds = [
    { id: onlineClasses[0].id, subjectId: "demo-sub-ml", title: onlineClasses[0].title, startHours: 2 * 24 + 1, durationMinutes: 60 },
    { id: onlineClasses[1].id, subjectId: "demo-sub-dv", title: onlineClasses[1].title, startHours: -3 * 24, durationMinutes: 60 },
    { id: "demo-class-3", subjectId: "demo-sub-dbms", title: "Database Management Systems — Doubt-Clearing Session (Demo)", startHours: 5 * 24 + 2, durationMinutes: 45 },
  ];
  const classEvents: DemoCalendarEvent[] = classSeeds.map((seed) => {
    const s = subjectOf(seed.subjectId);
    const startAt = hoursFrom(base, seed.startHours);
    return {
      id: `calendar-class-${seed.id}`,
      type: "online_class" as const,
      title: seed.title,
      subjectCode: s.subject_code,
      subjectName: s.subject_name,
      startAt,
      endAt: hoursFrom(Date.parse(startAt), seed.durationMinutes / 60),
      href: role === "student" ? "/student/online-classes" : "/staff/online-classes",
      status: seed.startHours < 0 ? "completed" : "scheduled",
    };
  });

  const quizSeeds = [
    { id: quizzes[0].id, subjectId: "demo-sub-ml", title: quizzes[0].title, startHours: 3 * 24, durationMinutes: 60 },
    { id: quizzes[1].id, subjectId: "demo-sub-dv", title: quizzes[1].title, startHours: -24, durationMinutes: 60 },
    { id: "demo-quiz-3", subjectId: "demo-sub-dbms", title: "Database Management Systems — Normalisation Check (Demo)", startHours: 6 * 24, durationMinutes: 60 },
  ];
  const quizEvents: DemoCalendarEvent[] = quizSeeds.map((seed) => {
    const s = subjectOf(seed.subjectId);
    const startAt = hoursFrom(base, seed.startHours);
    return {
      id: `calendar-quiz-${seed.id}`,
      type: "quiz" as const,
      title: seed.title,
      subjectCode: s.subject_code,
      subjectName: s.subject_name,
      startAt,
      endAt: hoursFrom(Date.parse(startAt), seed.durationMinutes / 60),
      href: role === "student" ? "/student/quizzes" : "/staff/quizzes",
      status: seed.startHours < 0 ? "closed" : "published",
    };
  });

  return [...assignmentEvents, ...classEvents, ...quizEvents].sort(
    (x, y) => Date.parse(x.startAt) - Date.parse(y.startAt)
  );
}

export function demoCalendarResponse(
  cleanPath: string,
  method: string,
  query: string
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  if (method !== "GET") return null;
  const role =
    path === "/student/calendar" ? "student" : path === "/staff/calendar" ? "staff" : null;
  if (!role) return null;
  const params = new URLSearchParams(query);
  const from = params.get("from") ?? params.get("start");
  const to = params.get("to") ?? params.get("end");
  let events = demoCalendarEvents(role);
  if (from && !Number.isNaN(Date.parse(from)))
    events = events.filter((e) => Date.parse(e.endAt) >= Date.parse(from));
  if (to && !Number.isNaN(Date.parse(to)))
    events = events.filter((e) => Date.parse(e.startAt) <= Date.parse(to));
  return { success: true, events, message: DEMO_MESSAGE };
}

/* ---- Notifications (incl. deadline-reminder sample) ---- */

interface DemoNotification {
  id: string;
  type: string;
  title: string;
  body: string;
  link: string | null;
  isRead: boolean;
  createdAt: string;
}

let notificationStore: DemoNotification[] | null = null;

function getNotificationStore(): DemoNotification[] {
  if (!notificationStore) {
    const base = Date.now();
    notificationStore = [
      {
        id: "demo-notif-reminder-dv",
        type: "assignment_deadline_reminder",
        title: "Assignment due in 24 hours (Demo)",
        body: "Data Visualization Dashboard Presentation (AD3301) is due soon — submit your slides before the deadline. Sample deadline reminder shown in Demo Mode.",
        link: "/student/assignments/demo-ca-dv-dashboard",
        isRead: false,
        createdAt: hoursFrom(base, -2),
      },
      {
        id: "demo-notif-1",
        type: "general",
        title: "Welcome to EduGen AI Demo",
        body: "Sample notification — explore your dashboard.",
        link: null,
        isRead: false,
        createdAt: hoursFrom(base, -26),
      },
    ];
  }
  return notificationStore;
}

export function demoNotificationResponse(cleanPath: string, method: string): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  const seg = path.split("/").filter(Boolean);
  if (seg[0] !== "notifications") return null;
  const store = getNotificationStore();
  if (method === "GET" && seg.length === 1) {
    const notifications = store.map((n) => ({
      ...n,
      is_read: n.isRead,
      created_at: n.createdAt,
    }));
    return {
      success: true,
      notifications,
      unreadCount: store.filter((n) => !n.isRead).length,
      pagination: { page: 1, limit: 20, total: store.length, totalPages: 1 },
    };
  }
  if (seg.length === 2 && seg[1] === "read-all" && method === "POST") {
    for (const n of store) n.isRead = true;
    return { success: true, message: DEMO_MESSAGE };
  }
  if (seg.length === 3 && seg[2] === "read" && (method === "POST" || method === "PATCH")) {
    const found = store.find((n) => n.id === seg[1]);
    if (found) found.isRead = true;
    return { success: true, message: DEMO_MESSAGE };
  }
  return { success: true, message: DEMO_MESSAGE };
}

