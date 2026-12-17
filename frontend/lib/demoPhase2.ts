/** Phase-2 LMS demo stores: attendance, gradebook, resources,
 * discussions and quiz lists. Split from lib/demo.ts for
 * deployment upload size; behavior unchanged. */
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_MESSAGE, attempt, quizzes, subjects } from "./demoCore.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_ROSTER, getClassAssignmentStore, hoursFrom } from "./demoCanvas.ts";

/* ------------------------------------------------------------------ */
/* Phase-2 LMS bundle: attendance, gradebook/grades, resources,       */
/* discussions and the student quiz list (Demo Mode, in-memory only;  */
/* dates relative to first request like the stores above).            */
/* ------------------------------------------------------------------ */

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function subjectRowOf(subjectId: string) {
  return subjects.find((s) => s.id === subjectId) ?? subjects[0];
}

function subjectSummary(subjectId: string) {
  const s = subjectRowOf(subjectId);
  return { id: s.id, code: s.subject_code, name: s.subject_name };
}

/* ---- Attendance ---- */

type DemoAttendanceStatus = "present" | "absent" | "late";

/** Keyed by `${subjectId}|${date}` -> studentId -> status. */
let attendanceStore: Map<string, Map<string, DemoAttendanceStatus>> | null = null;

function dateKeyOf(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function todayKey(): string {
  return dateKeyOf(new Date());
}

/** The `count` most recent class days before today (weekends skipped). */
function pastClassDays(count: number): string[] {
  const days: string[] = [];
  const cursor = new Date();
  while (days.length < count) {
    cursor.setUTCDate(cursor.getUTCDate() - 1);
    const day = cursor.getUTCDay();
    if (day !== 0 && day !== 6) days.push(dateKeyOf(cursor));
  }
  return days.reverse();
}

/**
 * Demo student's seeded pattern over the 15 past class days per subject
 * (day indexes, oldest first). Percentage counts present + late as
 * attended: ML 14/15, DV 13/15, DBMS 12/15, CN 10/15 — CN is the
 * below-75% warning demo, the rest sit in the 80–95% band.
 */
const DEMO_STUDENT_ATTENDANCE: Record<
  string,
  { absent: number[]; late: number[] }
> = {
  "demo-sub-ml": { absent: [3], late: [9] },
  "demo-sub-dv": { absent: [2, 11], late: [6] },
  "demo-sub-dbms": { absent: [1, 7, 12], late: [5] },
  "demo-sub-cn": { absent: [0, 4, 6, 10, 13], late: [8] },
};

function seedAttendance(): Map<string, Map<string, DemoAttendanceStatus>> {
  const store = new Map<string, Map<string, DemoAttendanceStatus>>();
  const days = pastClassDays(15);
  subjects.forEach((subjectRow, subjectIndex) => {
    days.forEach((date, dayIndex) => {
      const records = new Map<string, DemoAttendanceStatus>();
      DEMO_ROSTER.forEach((student, studentIndex) => {
        if (student.id === "demo-student") {
          const pattern = DEMO_STUDENT_ATTENDANCE[subjectRow.id];
          records.set(
            student.id,
            pattern.absent.includes(dayIndex)
              ? "absent"
              : pattern.late.includes(dayIndex)
                ? "late"
                : "present"
          );
          return;
        }
        // Deterministic-ish classmates: mostly present, occasional
        // absence/late so staff summaries look like a real class.
        const roll = (studentIndex * 7 + subjectIndex * 3 + dayIndex * 5) % 17;
        records.set(
          student.id,
          roll === 0 ? "absent" : roll === 8 ? "late" : "present"
        );
      });
      store.set(`${subjectRow.id}|${date}`, records);
    });
  });
  // Today: ML partially marked (first 6 roster students), the other
  // subjects unmarked so staff can try marking from scratch.
  const today = new Map<string, DemoAttendanceStatus>();
  DEMO_ROSTER.slice(0, 6).forEach((student, i) => {
    today.set(student.id, i === 4 ? "late" : "present");
  });
  store.set(`demo-sub-ml|${todayKey()}`, today);
  return store;
}

function getAttendanceStore(): Map<string, Map<string, DemoAttendanceStatus>> {
  if (!attendanceStore) attendanceStore = seedAttendance();
  return attendanceStore;
}

function staffAttendancePayload(subjectId: string, date: string) {
  const records = getAttendanceStore().get(`${subjectId}|${date}`);
  const roster = DEMO_ROSTER.map((student) => ({
    studentId: student.id,
    studentName: student.fullName,
    registerNumber: student.registerNumber,
    status: records?.get(student.id) ?? null,
  }));
  const count = (status: DemoAttendanceStatus) =>
    roster.filter((r) => r.status === status).length;
  return {
    success: true,
    subject: subjectSummary(subjectId),
    date,
    roster,
    summary: {
      present: count("present"),
      absent: count("absent"),
      late: count("late"),
      total: roster.length,
      marked: roster.filter((r) => r.status !== null).length,
    },
    message: DEMO_MESSAGE,
  };
}

export function demoAttendanceResponse(
  cleanPath: string,
  method: string,
  body: Record<string, unknown>,
  query: string
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");

  if (path === "/staff/attendance") {
    const params = new URLSearchParams(query);
    const subjectId = subjectRowOf(
      String(body.subjectId ?? params.get("subjectId") ?? subjects[0].id)
    ).id;
    const rawDate = String(body.date ?? params.get("date") ?? todayKey());
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : todayKey();
    if (method === "POST") {
      const key = `${subjectId}|${date}`;
      const store = getAttendanceStore();
      const records = store.get(key) ?? new Map<string, DemoAttendanceStatus>();
      const entries: [string, unknown][] = Array.isArray(body.records)
        ? (body.records as Record<string, unknown>[]).map((r) => [
            String(r.studentId ?? r.id ?? ""),
            r.status,
          ])
        : body.records && typeof body.records === "object"
          ? Object.entries(body.records as Record<string, unknown>)
          : [];
      for (const [studentId, status] of entries) {
        if (!DEMO_ROSTER.some((s) => s.id === studentId)) continue;
        if (status === "present" || status === "absent" || status === "late")
          records.set(studentId, status);
        else if (status === null) records.delete(studentId);
      }
      store.set(key, records);
    }
    return staffAttendancePayload(subjectId, date);
  }

  if (path === "/student/attendance" && method === "GET") {
    const store = getAttendanceStore();
    const history: {
      date: string;
      subjectCode: string;
      subjectName: string;
      status: DemoAttendanceStatus;
    }[] = [];
    const subjectRows = subjects.map((subjectRow) => {
      let present = 0;
      let absent = 0;
      let late = 0;
      for (const [key, records] of store) {
        const [recordSubjectId, date] = key.split("|");
        if (recordSubjectId !== subjectRow.id) continue;
        const status = records.get("demo-student");
        if (!status) continue;
        if (status === "present") present += 1;
        else if (status === "absent") absent += 1;
        else late += 1;
        history.push({
          date,
          subjectCode: subjectRow.subject_code,
          subjectName: subjectRow.subject_name,
          status,
        });
      }
      const total = present + absent + late;
      return {
        subjectId: subjectRow.id,
        subjectCode: subjectRow.subject_code,
        subjectName: subjectRow.subject_name,
        present,
        absent,
        late,
        total,
        percentage: total ? round1(((present + late) / total) * 100) : 0,
      };
    });
    history.sort((x, y) => y.date.localeCompare(x.date));
    // Overall is computed from the subject rows themselves so the
    // headline always matches the cards below it.
    const totals = subjectRows.reduce(
      (acc, r) => ({
        present: acc.present + r.present,
        absent: acc.absent + r.absent,
        late: acc.late + r.late,
        total: acc.total + r.total,
      }),
      { present: 0, absent: 0, late: 0, total: 0 }
    );
    const attended = totals.present + totals.late;
    return {
      success: true,
      subjects: subjectRows,
      history,
      overall: {
        ...totals,
        percentage: totals.total ? round1((attended / totals.total) * 100) : 0,
      },
      message: DEMO_MESSAGE,
    };
  }

  return null;
}

/* ---- Gradebook + student grades ---- */

/** Seeded quiz scores out of 10, aligned with DEMO_ROSTER order. */
const DEMO_QUIZ_SCORES: Record<string, { maxMarks: number; hoursAgo: number; scores: number[] }> = {
  "demo-quiz-1": { maxMarks: 10, hoursAgo: 5 * 24, scores: [7, 9, 6, 8, 5, 9, 6, 8, 7, 8] },
  "demo-quiz-2": { maxMarks: 10, hoursAgo: 2 * 24, scores: [8, 9, 7, 8, 6, 9, 5, 8, 7, 9] },
  "demo-quiz-3": { maxMarks: 10, hoursAgo: 3 * 24, scores: [8, 10, 7, 8, 6, 9, 7, 8, 7, 9] },
  "demo-quiz-4": { maxMarks: 10, hoursAgo: 4 * 24, scores: [6, 9, 7, 6, 8, 9, 5, 7, 8, 6] },
};

interface DemoGradeColumn {
  id: string;
  type: "assignment" | "quiz";
  title: string;
  maxMarks: number;
}

function gradeColumnsFor(subjectId: string): DemoGradeColumn[] {
  const assignmentColumns = getClassAssignmentStore()
    .filter((a) => a.subjectId === subjectId && a.status !== "draft")
    .map((a) => ({
      id: a.id,
      type: "assignment" as const,
      title: a.title,
      maxMarks: a.maxMarks,
    }));
  const quizColumns = quizzes
    .filter((q) => q.subject_id === subjectId && DEMO_QUIZ_SCORES[q.id])
    .map((q) => ({
      id: q.id,
      type: "quiz" as const,
      title: q.title,
      maxMarks: DEMO_QUIZ_SCORES[q.id].maxMarks,
    }));
  return [...assignmentColumns, ...quizColumns];
}

function gradeScoreFor(column: DemoGradeColumn, studentId: string): number | null {
  if (column.type === "quiz") {
    const index = DEMO_ROSTER.findIndex((s) => s.id === studentId);
    return DEMO_QUIZ_SCORES[column.id]?.scores[index] ?? null;
  }
  const assignment = getClassAssignmentStore().find((a) => a.id === column.id);
  const submission = assignment?.submissions[studentId];
  return submission && submission.status === "graded" ? submission.marks : null;
}

export function demoGradebookResponse(
  cleanPath: string,
  method: string,
  query: string
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  if (method !== "GET") return null;

  if (path === "/staff/gradebook") {
    const params = new URLSearchParams(query);
    const subjectId = subjectRowOf(params.get("subjectId") ?? subjects[0].id).id;
    const columns = gradeColumnsFor(subjectId);
    const rows = DEMO_ROSTER.map((student) => {
      const scores: Record<string, number | null> = {};
      let total = 0;
      let maxTotal = 0;
      for (const column of columns) {
        const score = gradeScoreFor(column, student.id);
        scores[column.id] = score;
        if (score !== null) {
          total += score;
          maxTotal += column.maxMarks;
        }
      }
      return {
        studentId: student.id,
        studentName: student.fullName,
        registerNumber: student.registerNumber,
        scores,
        total,
        maxTotal,
        percentage: maxTotal ? round1((total / maxTotal) * 100) : 0,
      };
    });
    const gradedRows = rows.filter((r) => r.maxTotal > 0);
    const classAverage = gradedRows.length
      ? round1(gradedRows.reduce((sum, r) => sum + r.percentage, 0) / gradedRows.length)
      : 0;
    return {
      success: true,
      subject: subjectSummary(subjectId),
      columns,
      rows,
      classAverage,
      classAveragePercentage: classAverage,
      message: DEMO_MESSAGE,
    };
  }

  if (path === "/student/grades") {
    const subjectRows = subjects.map((subjectRow) => {
      const items: {
        id: string;
        type: "assignment" | "quiz";
        title: string;
        marks: number;
        maxMarks: number;
        gradedAt: string;
      }[] = [];
      for (const column of gradeColumnsFor(subjectRow.id)) {
        const marks = gradeScoreFor(column, "demo-student");
        if (marks === null) continue;
        let gradedAt: string;
        if (column.type === "quiz") {
          gradedAt = hoursFrom(Date.now(), -DEMO_QUIZ_SCORES[column.id].hoursAgo);
        } else {
          const assignment = getClassAssignmentStore().find((a) => a.id === column.id);
          gradedAt =
            assignment?.submissions["demo-student"]?.gradedAt ??
            hoursFrom(Date.now(), -24);
        }
        items.push({
          id: column.id,
          type: column.type,
          title: column.title,
          marks,
          maxMarks: column.maxMarks,
          gradedAt,
        });
      }
      items.sort((x, y) => Date.parse(y.gradedAt) - Date.parse(x.gradedAt));
      const total = items.reduce((sum, i) => sum + i.marks, 0);
      const maxTotal = items.reduce((sum, i) => sum + i.maxMarks, 0);
      return {
        subjectId: subjectRow.id,
        subjectCode: subjectRow.subject_code,
        subjectName: subjectRow.subject_name,
        items,
        total,
        maxTotal,
        percentage: maxTotal ? round1((total / maxTotal) * 100) : 0,
      };
    });
    const total = subjectRows.reduce((sum, r) => sum + r.total, 0);
    const maxTotal = subjectRows.reduce((sum, r) => sum + r.maxTotal, 0);
    const percentage = maxTotal ? round1((total / maxTotal) * 100) : 0;
    return {
      success: true,
      subjects: subjectRows,
      overall: {
        total,
        maxTotal,
        percentage,
        gpa: Math.round(Math.min(percentage / 10, 10) * 100) / 100,
      },
      message: DEMO_MESSAGE,
    };
  }

  return null;
}

/* ---- Resources ---- */

type DemoResourceType = "pdf" | "ppt" | "image" | "link";

interface DemoResource {
  id: string;
  subjectId: string;
  staffName: string;
  title: string;
  description: string;
  resourceType: DemoResourceType;
  url: string | null;
  fileName: string | null;
  fileSize: number | null;
  createdAt: string;
}

let resourceStore: DemoResource[] | null = null;
let resourceCounter = 0;

function seedResources(): DemoResource[] {
  const base = Date.now();
  const make = (
    seed: Omit<DemoResource, "staffName" | "createdAt"> & { hoursAgo: number }
  ): DemoResource => {
    const { hoursAgo, ...rest } = seed;
    return { ...rest, staffName: "Dr. Meera Nair", createdAt: hoursFrom(base, -hoursAgo) };
  };
  return [
    make({
      id: "demo-res-ml-notes",
      subjectId: "demo-sub-ml",
      title: "Unit 1 Notes — Deep Networks Basics (Demo)",
      description: "Class notes covering deep feedforward networks, overfitting, validation sets, stochastic gradient descent and regularization.",
      resourceType: "pdf",
      url: null,
      fileName: "AD3501-Unit-1-Deep-Networks-Basics-notes.pdf",
      fileSize: 1_240_000,
      hoursAgo: 9 * 24,
    }),
    make({
      id: "demo-res-ml-sklearn",
      subjectId: "demo-sub-ml",
      title: "PyTorch Documentation (Demo link)",
      description: "Official documentation for building and training the deep learning models used in the mini-project.",
      resourceType: "link",
      url: "https://pytorch.org/docs/stable/index.html",
      fileName: null,
      fileSize: null,
      hoursAgo: 8 * 24,
    }),
    make({
      id: "demo-res-dv-slides",
      subjectId: "demo-sub-dv",
      title: "Visual Encoding — Lecture Slides (Demo)",
      description: "Slides on position, length, colour and other visual channels.",
      resourceType: "ppt",
      url: null,
      fileName: "AD3301-visual-encoding-slides.pptx",
      fileSize: 3_860_000,
      hoursAgo: 6 * 24,
    }),
    make({
      id: "demo-res-dv-checklist",
      subjectId: "demo-sub-dv",
      title: "Chart Choice Checklist (Demo)",
      description: "One-page image checklist for picking the right chart type.",
      resourceType: "image",
      url: null,
      fileName: "chart-choice-checklist.png",
      fileSize: 486_000,
      hoursAgo: 5 * 24,
    }),
    make({
      id: "demo-res-dbms-normalisation",
      subjectId: "demo-sub-dbms",
      title: "Normalisation Worked Examples (Demo)",
      description: "Step-by-step 1NF to BCNF examples with functional dependencies.",
      resourceType: "pdf",
      url: null,
      fileName: "CS3402-normalisation-examples.pdf",
      fileSize: 920_000,
      hoursAgo: 4 * 24,
    }),
    make({
      id: "demo-res-dbms-postgres",
      subjectId: "demo-sub-dbms",
      title: "PostgreSQL Tutorial (Demo link)",
      description: "Official tutorial for the SQL queries practised in the lab.",
      resourceType: "link",
      url: "https://www.postgresql.org/docs/current/tutorial.html",
      fileName: null,
      fileSize: null,
      hoursAgo: 3 * 24,
    }),
    make({
      id: "demo-res-cn-wireshark",
      subjectId: "demo-sub-cn",
      title: "Wireshark Lab Guide (Demo)",
      description: "Capture filters and display filters for the packet-analysis lab.",
      resourceType: "pdf",
      url: null,
      fileName: "CS3591-wireshark-lab-guide.pdf",
      fileSize: 1_510_000,
      hoursAgo: 2 * 24,
    }),
    make({
      id: "demo-res-cn-tcpip",
      subjectId: "demo-sub-cn",
      title: "TCP/IP Layering — Lecture Slides (Demo)",
      description: "Slides mapping OSI layers to the TCP/IP stack with examples.",
      resourceType: "ppt",
      url: null,
      fileName: "CS3591-tcpip-layering-slides.pptx",
      fileSize: 2_940_000,
      hoursAgo: 26,
    }),
  ];
}

function getResourceStore(): DemoResource[] {
  if (!resourceStore) resourceStore = seedResources();
  return resourceStore;
}

function serializeResource(resource: DemoResource) {
  const subjectRow = subjectRowOf(resource.subjectId);
  return {
    ...resource,
    subjectCode: subjectRow.subject_code,
    subjectName: subjectRow.subject_name,
  };
}

function resourceTypeForFileName(fileName: string): DemoResourceType {
  const ext = fileName.split(".").pop()?.toLowerCase() ?? "";
  if (ext === "ppt" || ext === "pptx") return "ppt";
  if (["png", "jpg", "jpeg", "webp", "gif"].includes(ext)) return "image";
  return "pdf";
}

function demoResourceDownload(resource: DemoResource) {
  const subjectRow = subjectRowOf(resource.subjectId);
  const slug =
    resource.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") ||
    "resource";
  const lines = [
    "DEMO RESOURCE — EduGen AI Demo Mode",
    "This is sample data only. In the live system this download is the actual resource file; Demo Mode provides this labelled summary instead.",
    "",
    `Title: ${resource.title}`,
    `Subject: ${subjectRow.subject_code} — ${subjectRow.subject_name}`,
    `Type: ${resource.resourceType}`,
    `Shared by: ${resource.staffName}`,
    `Description: ${resource.description || "(none)"}`,
  ];
  if (resource.fileName)
    lines.push(
      `File: ${resource.fileName}` +
        (resource.fileSize ? ` (${(resource.fileSize / 1024).toFixed(0)} KB)` : "")
    );
  if (resource.url) lines.push(`Link: ${resource.url}`);
  return {
    success: true,
    filename: `${slug}-demo.txt`,
    content: lines.join("\n") + "\n",
    message: DEMO_MESSAGE,
  };
}

export function demoResourceResponse(
  cleanPath: string,
  method: string,
  body: Record<string, unknown>,
  options: RequestInit,
  query: string
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  const seg = path.split("/").filter(Boolean);
  const isStaff = seg[0] === "staff" && seg[1] === "resources";
  const isStudent = seg[0] === "student" && seg[1] === "resources";
  if (!isStaff && !isStudent) return null;

  const store = getResourceStore();

  if (seg.length === 2) {
    if (isStaff && method === "POST") {
      // Accept JSON or FormData (file upload); read whichever arrived.
      const fields: Record<string, unknown> = { ...body };
      let uploaded: { fileName: string; fileSize: number } | null = null;
      if (typeof FormData !== "undefined" && options.body instanceof FormData) {
        for (const [key, value] of options.body.entries()) {
          if (typeof value === "string") fields[key] = value;
          else if (value && typeof value === "object" && "name" in value) {
            const file = value as File;
            if (file.name)
              uploaded = { fileName: file.name, fileSize: file.size || 512_000 };
          }
        }
      }
      const url =
        typeof fields.url === "string" && fields.url.trim() ? fields.url.trim() : null;
      const declaredType = fields.resourceType ?? fields.type;
      const resourceType: DemoResourceType =
        declaredType === "pdf" ||
        declaredType === "ppt" ||
        declaredType === "image" ||
        declaredType === "link"
          ? declaredType
          : uploaded
            ? resourceTypeForFileName(uploaded.fileName)
            : url
              ? "link"
              : "pdf";
      resourceCounter += 1;
      const created: DemoResource = {
        id: `demo-res-${Date.now()}-${resourceCounter}`,
        subjectId: subjectRowOf(String(fields.subjectId ?? subjects[0].id)).id,
        staffName: "Dr. Meera Nair",
        title:
          typeof fields.title === "string" && fields.title.trim()
            ? fields.title.trim()
            : uploaded?.fileName ?? "Untitled Resource (Demo)",
        description: typeof fields.description === "string" ? fields.description : "",
        resourceType,
        url,
        fileName: uploaded?.fileName ?? null,
        fileSize: uploaded?.fileSize ?? null,
        createdAt: new Date().toISOString(),
      };
      store.unshift(created);
      return { success: true, resource: serializeResource(created), message: DEMO_MESSAGE };
    }
    const params = new URLSearchParams(query);
    let rows = [...store];
    const subjectId = params.get("subjectId");
    const search = params.get("search")?.toLowerCase();
    if (subjectId) rows = rows.filter((r) => r.subjectId === subjectId);
    if (search)
      rows = rows.filter(
        (r) =>
          r.title.toLowerCase().includes(search) ||
          r.description.toLowerCase().includes(search)
      );
    rows.sort((x, y) => Date.parse(y.createdAt) - Date.parse(x.createdAt));
    return { success: true, resources: rows.map(serializeResource), message: DEMO_MESSAGE };
  }

  const resource = store.find((r) => r.id === seg[2]);

  if (seg.length === 4 && seg[3] === "download" && method === "GET") {
    if (!resource)
      return { success: false, message: "Resource not found (Demo Mode sample data)." };
    return demoResourceDownload(resource);
  }

  if (isStaff && seg.length === 3 && method === "DELETE") {
    const index = store.findIndex((r) => r.id === seg[2]);
    if (index >= 0) store.splice(index, 1);
    return { success: true, message: DEMO_MESSAGE };
  }

  return {
    success: true,
    resource: resource ? serializeResource(resource) : null,
    message: DEMO_MESSAGE,
  };
}

/* ---- Discussions ---- */

interface DemoDiscussionReply {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: "student" | "staff";
  body: string;
  createdAt: string;
}

interface DemoDiscussionThread {
  id: string;
  subjectId: string;
  authorId: string;
  authorName: string;
  authorRole: "student" | "staff";
  title: string;
  body: string;
  isPinned: boolean;
  isLocked: boolean;
  createdAt: string;
  updatedAt: string;
  replies: DemoDiscussionReply[];
}

let discussionStore: DemoDiscussionThread[] | null = null;
let discussionCounter = 0;

function seedDiscussions(): DemoDiscussionThread[] {
  const base = Date.now();
  return [
    {
      id: "demo-disc-ml-internal",
      subjectId: "demo-sub-ml",
      authorId: "demo-staff",
      authorName: "Dr. Meera Nair",
      authorRole: "staff",
      title: "Internal Assessment I — ask your doubts here",
      body: "Post your doubts on Units 1–2 (Deep Networks Basics and Convolutional Neural Networks) in this thread so everyone can see the answers. (Demo discussion)",
      isPinned: true,
      isLocked: false,
      createdAt: hoursFrom(base, -50),
      updatedAt: hoursFrom(base, -30),
      replies: [
        {
          id: "demo-disc-ml-internal-r1",
          authorId: "demo-student",
          authorName: "Aarav Sharma",
          authorRole: "student",
          body: "Ma'am, will CNN pooling and convolution variants be asked as a 13-mark question? (Demo reply)",
          createdAt: hoursFrom(base, -34),
        },
        {
          id: "demo-disc-ml-internal-r2",
          authorId: "demo-staff",
          authorName: "Dr. Meera Nair",
          authorRole: "staff",
          body: "It can appear as a 5-mark or part of a 13-mark question — revise the confusion-matrix examples. (Demo reply)",
          createdAt: hoursFrom(base, -30),
        },
      ],
    },
    {
      id: "demo-disc-dv-chart",
      subjectId: "demo-sub-dv",
      authorId: "demo-student-2",
      authorName: "Priya Reddy",
      authorRole: "student",
      title: "Which chart for a monthly sales trend?",
      body: "For the dashboard, is a line chart or a bar chart better for showing monthly sales over two years? (Demo discussion)",
      isPinned: false,
      isLocked: false,
      createdAt: hoursFrom(base, -28),
      updatedAt: hoursFrom(base, -20),
      replies: [
        {
          id: "demo-disc-dv-chart-r1",
          authorId: "demo-student-3",
          authorName: "Karthik Raja",
          authorRole: "student",
          body: "Line chart for the trend, bars if you want to compare individual months. (Demo reply)",
          createdAt: hoursFrom(base, -24),
        },
        {
          id: "demo-disc-dv-chart-r2",
          authorId: "demo-staff",
          authorName: "Dr. Meera Nair",
          authorRole: "staff",
          body: "Karthik is right — and whichever you pick, start the axis at zero for bars. (Demo reply)",
          createdAt: hoursFrom(base, -20),
        },
      ],
    },
    {
      id: "demo-disc-dbms-viva",
      subjectId: "demo-sub-dbms",
      authorId: "demo-staff",
      authorName: "Dr. Meera Nair",
      authorRole: "staff",
      title: "ER diagram viva slots (closed)",
      body: "Viva slots for the library-management ER diagram are now closed. The final slot list is on the notice board. (Demo discussion)",
      isPinned: false,
      isLocked: true,
      createdAt: hoursFrom(base, -96),
      updatedAt: hoursFrom(base, -72),
      replies: [
        {
          id: "demo-disc-dbms-viva-r1",
          authorId: "demo-student-5",
          authorName: "Vikram Singh",
          authorRole: "student",
          body: "Thank you ma'am, noted my slot. (Demo reply)",
          createdAt: hoursFrom(base, -72),
        },
      ],
    },
    {
      id: "demo-disc-cn-retransmission",
      subjectId: "demo-sub-cn",
      authorId: "demo-student",
      authorName: "Aarav Sharma",
      authorRole: "student",
      title: "Wireshark capture shows TCP retransmissions — is that normal?",
      body: "My capture has a few TCP retransmission packets on the college Wi-Fi. Should I mention them in the analysis or recapture? (Demo discussion)",
      isPinned: false,
      isLocked: false,
      createdAt: hoursFrom(base, -10),
      updatedAt: hoursFrom(base, -6),
      replies: [
        {
          id: "demo-disc-cn-retransmission-r1",
          authorId: "demo-staff",
          authorName: "Dr. Meera Nair",
          authorRole: "staff",
          body: "Mention them — explaining why retransmissions happen on Wi-Fi shows real understanding. (Demo reply)",
          createdAt: hoursFrom(base, -6),
        },
      ],
    },
  ];
}

function getDiscussionStore(): DemoDiscussionThread[] {
  if (!discussionStore) discussionStore = seedDiscussions();
  return discussionStore;
}

function serializeDiscussionThread(thread: DemoDiscussionThread) {
  const subjectRow = subjectRowOf(thread.subjectId);
  const { replies, ...rest } = thread;
  return {
    ...rest,
    subjectCode: subjectRow.subject_code,
    subjectName: subjectRow.subject_name,
    replyCount: replies.length,
  };
}

export function demoDiscussionResponse(
  cleanPath: string,
  method: string,
  body: Record<string, unknown>,
  query: string
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  const seg = path.split("/").filter(Boolean);
  const role =
    seg[0] === "staff" && seg[1] === "discussions"
      ? "staff"
      : seg[0] === "student" && seg[1] === "discussions"
        ? "student"
        : null;
  if (!role) return null;

  const store = getDiscussionStore();
  const author =
    role === "staff"
      ? { authorId: "demo-staff", authorName: "Dr. Meera Nair", authorRole: "staff" as const }
      : { authorId: "demo-student", authorName: "Aarav Sharma", authorRole: "student" as const };
  const textOf = (value: unknown) =>
    typeof value === "string" && value.trim() ? value.trim() : "";

  if (seg.length === 2) {
    if (method === "POST") {
      discussionCounter += 1;
      const now = new Date().toISOString();
      const created: DemoDiscussionThread = {
        id: `demo-disc-${Date.now()}-${discussionCounter}`,
        subjectId: subjectRowOf(String(body.subjectId ?? subjects[0].id)).id,
        ...author,
        title: textOf(body.title) || "Untitled Discussion (Demo)",
        body: textOf(body.body ?? body.message),
        isPinned: role === "staff" && body.isPinned === true,
        isLocked: false,
        createdAt: now,
        updatedAt: now,
        replies: [],
      };
      store.unshift(created);
      return {
        success: true,
        thread: serializeDiscussionThread(created),
        replies: [],
        message: DEMO_MESSAGE,
      };
    }
    const params = new URLSearchParams(query);
    let rows = [...store];
    const subjectId = params.get("subjectId");
    const search = params.get("search")?.toLowerCase();
    if (subjectId) rows = rows.filter((t) => t.subjectId === subjectId);
    if (search)
      rows = rows.filter(
        (t) =>
          t.title.toLowerCase().includes(search) || t.body.toLowerCase().includes(search)
      );
    rows.sort((x, y) => {
      if (x.isPinned !== y.isPinned) return x.isPinned ? -1 : 1;
      return Date.parse(y.updatedAt) - Date.parse(x.updatedAt);
    });
    return {
      success: true,
      threads: rows.map(serializeDiscussionThread),
      message: DEMO_MESSAGE,
    };
  }

  const thread = store.find((t) => t.id === seg[2]);
  if (!thread)
    return { success: false, message: "Discussion not found (Demo Mode sample data)." };

  if (seg.length === 4 && seg[3] === "replies" && method === "POST") {
    if (thread.isLocked && role === "student")
      return {
        success: false,
        message: "This discussion is locked, so new replies are not allowed.",
      };
    const text = textOf(body.body ?? body.message ?? body.text);
    if (!text) return { success: false, message: "Reply cannot be empty." };
    discussionCounter += 1;
    const reply: DemoDiscussionReply = {
      id: `demo-disc-reply-${Date.now()}-${discussionCounter}`,
      ...author,
      body: text,
      createdAt: new Date().toISOString(),
    };
    thread.replies.push(reply);
    thread.updatedAt = reply.createdAt;
    return {
      success: true,
      reply: { ...reply },
      thread: serializeDiscussionThread(thread),
      replies: thread.replies.map((r) => ({ ...r })),
      message: DEMO_MESSAGE,
    };
  }

  if (seg.length === 5 && seg[3] === "replies" && method === "DELETE") {
    const index = thread.replies.findIndex((r) => r.id === seg[4]);
    if (index >= 0) thread.replies.splice(index, 1);
    thread.updatedAt = new Date().toISOString();
    return {
      success: true,
      thread: serializeDiscussionThread(thread),
      replies: thread.replies.map((r) => ({ ...r })),
      message: DEMO_MESSAGE,
    };
  }

  if (seg.length === 3) {
    if (method === "DELETE") {
      const index = store.findIndex((t) => t.id === seg[2]);
      if (index >= 0) store.splice(index, 1);
      return { success: true, message: DEMO_MESSAGE };
    }
    if (role === "staff" && (method === "PATCH" || method === "PUT")) {
      if (typeof body.isPinned === "boolean") thread.isPinned = body.isPinned;
      if (typeof body.isLocked === "boolean") thread.isLocked = body.isLocked;
      if (textOf(body.title)) thread.title = textOf(body.title);
      if (typeof body.body === "string") thread.body = body.body;
      thread.updatedAt = new Date().toISOString();
    }
    return {
      success: true,
      thread: serializeDiscussionThread(thread),
      replies: thread.replies.map((r) => ({ ...r })),
      message: DEMO_MESSAGE,
    };
  }

  return {
    success: true,
    thread: serializeDiscussionThread(thread),
    replies: thread.replies.map((r) => ({ ...r })),
    message: DEMO_MESSAGE,
  };
}

/* ---- Quiz lists (global-search friendly shapes) ---- */

export function demoQuizListResponse(
  cleanPath: string,
  method: string,
  query: string
): unknown | null {
  const path = cleanPath.replace(/^\/api(?=\/)/, "").replace(/\/$/, "");
  if (method !== "GET") return null;
  const params = new URLSearchParams(query);
  const subjectId = params.get("subjectId");
  const rows = subjectId
    ? quizzes.filter((q) => q.subject_id === subjectId)
    : [...quizzes];

  if (path === "/student/quizzes") {
    // Same AssignedQuizListItem shape as /student/subjects/:id/quizzes,
    // with subject code/name on the quiz for search/list rendering.
    const assigned = rows.map((q) => {
      const subjectRow = subjectRowOf(q.subject_id);
      return {
        quiz: {
          ...q,
          subject_code: subjectRow.subject_code,
          subject_name: subjectRow.subject_name,
        },
        staffName: "Dr. Meera Nair",
        availability: "available",
        attemptsUsed: q.id === "demo-quiz-1" ? 1 : 0,
        hasSubmittedAttempt: q.id === "demo-quiz-1",
        lastAttemptId: q.id === "demo-quiz-1" ? attempt.id : null,
        isLastAttemptSubmitted: q.id === "demo-quiz-1",
        canStartNewAttempt: true,
      };
    });
    return { success: true, quizzes: assigned, items: assigned, message: DEMO_MESSAGE };
  }

  if (path === "/staff/quizzes") {
    const items = rows.map((q) => {
      const subjectRow = subjectRowOf(q.subject_id);
      return {
        ...q,
        subject_code: subjectRow.subject_code,
        subject_name: subjectRow.subject_name,
        attempt_count: "42",
      };
    });
    return {
      success: true,
      items,
      quizzes: items,
      page: 1,
      limit: Math.max(items.length, 10),
      total: items.length,
      totalPages: 1,
      message: DEMO_MESSAGE,
    };
  }

  return null;
}

