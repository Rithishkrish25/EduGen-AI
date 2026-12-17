import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoResponse } from "../lib/demo.ts";

/**
 * Phase-2 LMS demo-mode contract tests: attendance, gradebook/grades,
 * resources, discussions, rubrics and the quiz lists global search reads
 * — all served by demoResponse() with in-memory stores.
 *
 * Tests in this file share the module-level demo stores and run in order:
 * seed-state assertions come before the mutating flows, and created rows
 * are cleaned up where the contract allows it.
 */

type AttendanceStatus = "present" | "absent" | "late";

interface StudentAttendanceSubject {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  present: number;
  absent: number;
  late: number;
  total: number;
  percentage: number;
}

interface StaffAttendance {
  subject: { id: string; code: string; name: string };
  date: string;
  roster: {
    studentId: string;
    studentName: string;
    registerNumber: string;
    status: AttendanceStatus | null;
  }[];
  summary: { present: number; absent: number; late: number; total: number; marked: number };
}

interface GradeColumn {
  id: string;
  type: "assignment" | "quiz";
  title: string;
  maxMarks: number;
}

interface GradebookRow {
  studentId: string;
  studentName: string;
  registerNumber: string;
  scores: Record<string, number | null>;
  total: number;
  maxTotal: number;
  percentage: number;
}

interface DemoResource {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  staffName: string;
  title: string;
  description: string;
  resourceType: "pdf" | "ppt" | "image" | "link";
  url: string | null;
  fileName: string | null;
  fileSize: number | null;
  createdAt: string;
}

interface DiscussionThread {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  authorId: string;
  authorName: string;
  authorRole: "student" | "staff";
  title: string;
  body: string;
  isPinned: boolean;
  isLocked: boolean;
  replyCount: number;
  createdAt: string;
  updatedAt: string;
}

interface DiscussionReply {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: "student" | "staff";
  body: string;
  createdAt: string;
}

function post(path: string, body: Record<string, unknown>) {
  return demoResponse(path, { method: "POST", body: JSON.stringify(body) });
}

function patch(path: string, body: Record<string, unknown>) {
  return demoResponse(path, { method: "PATCH", body: JSON.stringify(body) });
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function todayKey(): string {
  return new Date().toISOString().slice(0, 10);
}

/* ---------------- Attendance: seed state ---------------- */

test("student attendance: 4 subjects, CN below 75%, others 80-95%, math holds", () => {
  const out = demoResponse("/student/attendance") as {
    subjects: StudentAttendanceSubject[];
    history: { date: string; subjectCode: string; subjectName: string; status: AttendanceStatus }[];
    overall: {
      present: number;
      absent: number;
      late: number;
      percentage: number;
      total: number;
    };
  };
  assert.equal(out.subjects.length, 4);
  const byId = new Map(out.subjects.map((s) => [s.subjectId, s]));

  // ~15 seeded class days per subject (ML also has today partially marked,
  // and the demo student is among those marked).
  assert.equal(byId.get("demo-sub-ml")?.total, 16);
  for (const id of ["demo-sub-dv", "demo-sub-dbms", "demo-sub-cn"])
    assert.equal(byId.get(id)?.total, 15, `${id} seeded with 15 class days`);

  // Warning demo: exactly one subject below 75%, the rest in 80-95%.
  const below = out.subjects.filter((s) => s.percentage < 75);
  assert.equal(below.length, 1);
  assert.equal(below[0].subjectId, "demo-sub-cn");
  for (const s of out.subjects) {
    if (s.subjectId !== "demo-sub-cn")
      assert.ok(s.percentage >= 80 && s.percentage <= 95, `${s.subjectCode} at ${s.percentage}%`);
    assert.equal(s.present + s.absent + s.late, s.total);
    assert.equal(s.percentage, round1(((s.present + s.late) / s.total) * 100));
    assert.ok(s.subjectCode && s.subjectName);
  }

  // History covers every marked day, newest first.
  assert.equal(out.history.length, out.overall.total);
  assert.equal(out.overall.total, out.subjects.reduce((sum, s) => sum + s.total, 0));
  for (let i = 1; i < out.history.length; i++)
    assert.ok(out.history[i - 1].date >= out.history[i].date, "history newest-first");
  for (const row of out.history) {
    assert.match(row.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(["present", "absent", "late"].includes(row.status));
  }
  const attended = out.subjects.reduce((sum, s) => sum + s.present + s.late, 0);
  assert.equal(out.overall.percentage, round1((attended / out.overall.total) * 100));
  // Headline counts are exactly the subject-card sums.
  for (const key of ["present", "absent", "late"] as const)
    assert.equal(
      out.overall[key],
      out.subjects.reduce((sum, s) => sum + s[key], 0),
      `overall.${key} matches subject sum`
    );
});

test("staff attendance: today ML partially marked, CN unmarked, past day full", () => {
  const today = todayKey();
  const ml = demoResponse(`/staff/attendance?subjectId=demo-sub-ml&date=${today}`) as StaffAttendance;
  assert.deepEqual(ml.subject, { id: "demo-sub-ml", code: "AD3501", name: "Deep Learning" });
  assert.equal(ml.date, today);
  assert.equal(ml.roster.length, 10);
  assert.equal(ml.summary.total, 10);
  assert.equal(ml.summary.marked, 6, "today partially marked for ML");
  assert.equal(
    ml.summary.present + ml.summary.absent + ml.summary.late,
    ml.summary.marked
  );
  assert.ok(ml.roster.some((r) => r.status === null), "some students still unmarked today");

  const cn = demoResponse(`/staff/attendance?subjectId=demo-sub-cn&date=${today}`) as StaffAttendance;
  assert.equal(cn.summary.marked, 0, "CN today starts unmarked");

  // A seeded past class day is fully marked (date taken from history).
  const student = demoResponse("/student/attendance") as {
    history: { date: string; subjectCode: string }[];
  };
  const pastDate = student.history.find(
    (h) => h.subjectCode === "AD3501" && h.date !== today
  )?.date;
  assert.ok(pastDate);
  const past = demoResponse(
    `/staff/attendance?subjectId=demo-sub-ml&date=${pastDate}`
  ) as StaffAttendance;
  assert.equal(past.summary.marked, 10);
  assert.ok(past.roster.every((r) => r.status !== null && r.registerNumber));
});

/* ---------------- Gradebook + grades: seed state ---------------- */

test("staff gradebook: assignment + quiz columns, totals and class average", () => {
  const dbms = demoResponse("/staff/gradebook?subjectId=demo-sub-dbms") as {
    subject: { id: string; code: string; name: string };
    columns: GradeColumn[];
    rows: GradebookRow[];
    classAverage: number;
  };
  assert.equal(dbms.subject.code, "CS3402");
  assert.deepEqual(
    dbms.columns.map((c) => c.type).sort(),
    ["assignment", "quiz"]
  );
  const assignmentCol = dbms.columns.find((c) => c.type === "assignment");
  const quizCol = dbms.columns.find((c) => c.type === "quiz");
  assert.equal(assignmentCol?.id, "demo-ca-dbms-er");
  assert.equal(assignmentCol?.maxMarks, 20);
  assert.equal(dbms.rows.length, 10);

  // Demo student: DBMS assignment 17/20 + quiz 8/10.
  const me = dbms.rows.find((r) => r.studentId === "demo-student");
  assert.equal(me?.scores["demo-ca-dbms-er"], 17);
  assert.equal(me?.scores[quizCol?.id ?? ""], 8);
  assert.equal(me?.total, 25);
  assert.equal(me?.maxTotal, 30);
  assert.equal(me?.percentage, round1((25 / 30) * 100));

  // Every row's total/maxTotal/percentage recomputes from its scores.
  for (const row of dbms.rows) {
    let total = 0;
    let maxTotal = 0;
    for (const column of dbms.columns) {
      const score = row.scores[column.id];
      if (score !== null && score !== undefined) {
        total += score;
        maxTotal += column.maxMarks;
      }
    }
    assert.equal(row.total, total);
    assert.equal(row.maxTotal, maxTotal);
    assert.equal(row.percentage, maxTotal ? round1((total / maxTotal) * 100) : 0);
  }
  const graded = dbms.rows.filter((r) => r.maxTotal > 0);
  assert.equal(
    dbms.classAverage,
    round1(graded.reduce((sum, r) => sum + r.percentage, 0) / graded.length)
  );

  // ML: demo student's mini-project is submitted but ungraded -> null
  // score, so only the quiz counts toward their total.
  const ml = demoResponse("/staff/gradebook?subjectId=demo-sub-ml") as typeof dbms;
  const mlMe = ml.rows.find((r) => r.studentId === "demo-student");
  assert.equal(mlMe?.scores["demo-ca-ml-report"], null);
  assert.equal(mlMe?.total, 7);
  assert.equal(mlMe?.maxTotal, 10);
  const priya = ml.rows.find((r) => r.studentId === "demo-student-2");
  assert.equal(priya?.scores["demo-ca-ml-report"], 18);
  assert.equal(priya?.total, 27);
  assert.equal(priya?.maxTotal, 30);
});

test("student grades: DBMS 17/20 item, overall + GPA math holds", () => {
  const out = demoResponse("/student/grades") as {
    subjects: {
      subjectId: string;
      subjectCode: string;
      subjectName: string;
      items: {
        id: string;
        type: "assignment" | "quiz";
        title: string;
        marks: number;
        maxMarks: number;
        gradedAt: string;
      }[];
      total: number;
      maxTotal: number;
      percentage: number;
    }[];
    overall: { total: number; maxTotal: number; percentage: number; gpa: number };
  };
  assert.equal(out.subjects.length, 4);
  const dbms = out.subjects.find((s) => s.subjectId === "demo-sub-dbms");
  const erItem = dbms?.items.find((i) => i.id === "demo-ca-dbms-er");
  assert.equal(erItem?.type, "assignment");
  assert.equal(erItem?.marks, 17);
  assert.equal(erItem?.maxMarks, 20);
  assert.ok(erItem && !Number.isNaN(Date.parse(erItem.gradedAt)));

  for (const subject of out.subjects) {
    assert.equal(subject.total, subject.items.reduce((sum, i) => sum + i.marks, 0));
    assert.equal(subject.maxTotal, subject.items.reduce((sum, i) => sum + i.maxMarks, 0));
    assert.equal(
      subject.percentage,
      subject.maxTotal ? round1((subject.total / subject.maxTotal) * 100) : 0
    );
    for (const item of subject.items) assert.ok(item.title && item.marks <= item.maxMarks);
  }
  assert.equal(out.overall.total, out.subjects.reduce((sum, s) => sum + s.total, 0));
  assert.equal(out.overall.maxTotal, out.subjects.reduce((sum, s) => sum + s.maxTotal, 0));
  assert.equal(
    out.overall.percentage,
    round1((out.overall.total / out.overall.maxTotal) * 100)
  );
  assert.equal(
    out.overall.gpa,
    Math.round(Math.min(out.overall.percentage / 10, 10) * 100) / 100
  );
  assert.ok(out.overall.gpa > 0 && out.overall.gpa <= 10);
});

/* ---------------- Resources: seed state ---------------- */

test("resources seed: 8 across subjects incl. 2 links, subject filter works", () => {
  const out = demoResponse("/student/resources") as { resources: DemoResource[] };
  assert.equal(out.resources.length, 8);
  assert.equal(out.resources.filter((r) => r.resourceType === "link").length, 2);
  assert.ok(new Set(out.resources.map((r) => r.subjectId)).size >= 4);
  for (const r of out.resources) {
    assert.ok(r.title && r.subjectCode && r.subjectName && r.staffName);
    assert.ok(!Number.isNaN(Date.parse(r.createdAt)));
    if (r.resourceType === "link") {
      assert.match(r.url ?? "", /^https:\/\//);
      assert.equal(r.fileName, null);
    } else {
      assert.ok(r.fileName && (r.fileSize ?? 0) > 0);
    }
  }
  const ml = demoResponse("/staff/resources?subjectId=demo-sub-ml") as typeof out;
  assert.equal(ml.resources.length, 2);
  assert.ok(ml.resources.every((r) => r.subjectId === "demo-sub-ml"));
});

/* ---------------- Discussions: seed state ---------------- */

test("discussions seed: 4 threads, pinned staff first, 1 locked, replies match", () => {
  const out = demoResponse("/student/discussions") as { threads: DiscussionThread[] };
  assert.equal(out.threads.length, 4);
  assert.equal(out.threads[0].isPinned, true, "pinned thread first");
  assert.equal(out.threads[0].authorRole, "staff");
  assert.equal(out.threads.filter((t) => t.isPinned).length, 1);
  assert.equal(out.threads.filter((t) => t.isLocked).length, 1);
  for (const thread of out.threads) {
    assert.ok(thread.title && thread.body && thread.subjectCode && thread.authorName);
    const detail = demoResponse(`/student/discussions/${thread.id}`) as {
      thread: DiscussionThread;
      replies: DiscussionReply[];
    };
    assert.equal(detail.thread.id, thread.id);
    assert.equal(detail.replies.length, thread.replyCount);
    for (const reply of detail.replies)
      assert.ok(reply.body && reply.authorName && reply.createdAt);
  }
  const ml = demoResponse("/staff/discussions?subjectId=demo-sub-ml") as typeof out;
  assert.ok(ml.threads.length >= 1);
  assert.ok(ml.threads.every((t) => t.subjectId === "demo-sub-ml"));
});

/* ---------------- Rubrics: seed state ---------------- */

test("rubric seeds: ML + DBMS criteria sum to 20, seeded scores sum to marks", () => {
  const ml = demoResponse("/staff/class-assignments/demo-ca-ml-report") as {
    assignment: {
      maxMarks: number;
      rubric: { id: string; criterion: string; points: number }[] | null;
    };
    roster: {
      studentId: string;
      marks: number | null;
      rubricScores: Record<string, number> | null;
    }[];
  };
  assert.deepEqual(
    ml.assignment.rubric?.map((r) => [r.criterion, r.points]),
    [
      ["Problem understanding", 5],
      ["Model implementation", 8],
      ["Results & analysis", 4],
      ["Report quality", 3],
    ]
  );
  assert.equal(
    ml.assignment.rubric?.reduce((sum, r) => sum + r.points, 0),
    ml.assignment.maxMarks
  );
  // Demo student submitted but ungraded; Priya graded by rubric (sum 18).
  const mlMe = ml.roster.find((r) => r.studentId === "demo-student");
  assert.equal(mlMe?.marks, null);
  assert.equal(mlMe?.rubricScores, null);
  const priya = ml.roster.find((r) => r.studentId === "demo-student-2");
  assert.ok(priya?.rubricScores);
  assert.equal(
    Object.values(priya.rubricScores ?? {}).reduce((sum, v) => sum + v, 0),
    18
  );
  assert.equal(priya?.marks, 18);

  const dbms = demoResponse("/student/class-assignments/demo-ca-dbms-er") as {
    assignment: {
      maxMarks: number;
      rubric: { id: string; criterion: string; points: number }[] | null;
      mySubmission: {
        marks: number | null;
        rubricScores: Record<string, number> | null;
      } | null;
    };
  };
  assert.equal(
    dbms.assignment.rubric?.reduce((sum, r) => sum + r.points, 0),
    20
  );
  assert.equal(dbms.assignment.maxMarks, 20);
  assert.ok(dbms.assignment.mySubmission?.rubricScores);
  assert.equal(
    Object.values(dbms.assignment.mySubmission?.rubricScores ?? {}).reduce(
      (sum, v) => sum + v,
      0
    ),
    17,
    "demo student rubric scores sum to the graded 17"
  );
  assert.equal(dbms.assignment.mySubmission?.marks, 17);
});

/* ---------------- Quiz lists + searchable list endpoints ---------------- */

test("quiz lists and search-source lists return titled, subject-tagged rows", () => {
  const student = demoResponse("/student/quizzes") as {
    quizzes: {
      quiz: { id: string; title: string; subject_id: string; subject_code: string; subject_name: string };
      staffName: string;
      availability: string;
    }[];
  };
  assert.ok(student.quizzes.length >= 4);
  for (const row of student.quizzes) {
    assert.ok(row.quiz.title && row.quiz.subject_code && row.quiz.subject_name);
    assert.ok(row.staffName && row.availability);
  }

  // Per-subject student quiz lists (what global search indexes) contain
  // only that subject's quizzes — no title repeated under other subjects.
  const seenQuizIds = new Set<string>();
  for (const subjectId of ["demo-sub-ml", "demo-sub-dv", "demo-sub-dbms", "demo-sub-cn"]) {
    const perSubject = demoResponse(`/student/subjects/${subjectId}/quizzes`) as {
      quizzes: { quiz: { id: string; subject_id: string } }[];
    };
    assert.ok(perSubject.quizzes.length >= 1, `${subjectId} has its quiz`);
    for (const row of perSubject.quizzes) {
      assert.equal(row.quiz.subject_id, subjectId);
      assert.ok(!seenQuizIds.has(row.quiz.id), `${row.quiz.id} indexed once`);
      seenQuizIds.add(row.quiz.id);
    }
  }

  const staff = demoResponse("/staff/quizzes") as {
    items: { id: string; title: string; subject_code: string; subject_name: string }[];
    quizzes: { id: string }[];
  };
  assert.equal(staff.items.length, staff.quizzes.length);
  const dbmsQuiz = staff.items.find((q) => q.id === "demo-quiz-3");
  assert.equal(dbmsQuiz?.subject_code, "CS3402", "per-subject code, not hardcoded ML");

  // The other list endpoints global search reads from.
  const subjects = demoResponse("/student/subjects") as {
    subjects: { subject_name: string }[];
  };
  assert.ok(subjects.subjects.length >= 4 && subjects.subjects[0].subject_name);
  const assignments = demoResponse("/student/class-assignments") as {
    assignments: { title: string }[];
  };
  assert.ok(assignments.assignments.length >= 4 && assignments.assignments[0].title);
  const announcements = demoResponse("/student/announcements") as {
    announcements: { title: string }[];
  };
  assert.ok(announcements.announcements.length >= 4 && announcements.announcements[0].title);
  const resources = demoResponse("/student/resources") as { resources: DemoResource[] };
  assert.ok(resources.resources.length >= 6 && resources.resources[0].title);
});

test("globalSearch.searchItems over demo lists (skipped until lib lands)", async (t) => {
  let mod: Record<string, unknown> | null = null;
  try {
    const specifier = "../lib/globalSearch.ts";
    mod = (await import(specifier)) as Record<string, unknown>;
  } catch {
    mod = null;
  }
  if (!mod || typeof mod.searchItems !== "function") {
    t.skip("lib/globalSearch.ts not present/importable yet");
    return;
  }
  const searchItems = mod.searchItems as (
    items: { id: string; group: string; title: string; subtitle?: string; href: string; keywords?: string }[],
    query: string
  ) => { id: string; group: string; title: string; score: number }[];

  // Build search items from the demo list endpoints the same way the
  // dashboard search does, proving every source list is searchable.
  const items = [
    ...(demoResponse("/student/subjects") as {
      subjects: { id: string; subject_code: string; subject_name: string }[];
    }).subjects.map((s) => ({
      id: s.id,
      group: "Subjects",
      title: s.subject_name,
      subtitle: s.subject_code,
      href: `/student/subjects/${s.id}`,
    })),
    ...(demoResponse("/student/class-assignments") as {
      assignments: { id: string; title: string; subjectName: string }[];
    }).assignments.map((a) => ({
      id: a.id,
      group: "Assignments",
      title: a.title,
      subtitle: a.subjectName,
      href: `/student/assignments/${a.id}`,
    })),
    ...(demoResponse("/student/announcements") as {
      announcements: { id: string; title: string; subjectName: string }[];
    }).announcements.map((a) => ({
      id: a.id,
      group: "Announcements",
      title: a.title,
      subtitle: a.subjectName,
      href: "/student/announcements",
    })),
    ...(demoResponse("/student/resources") as { resources: DemoResource[] }).resources.map(
      (r) => ({
        id: r.id,
        group: "Resources",
        title: r.title,
        subtitle: r.subjectName,
        href: "/student/resources",
        keywords: r.resourceType,
      })
    ),
    ...(demoResponse("/student/quizzes") as {
      quizzes: { quiz: { id: string; title: string; subject_name: string } }[];
    }).quizzes.map((row) => ({
      id: row.quiz.id,
      group: "Quizzes",
      title: row.quiz.title,
      subtitle: row.quiz.subject_name,
      href: "/student/quizzes",
    })),
  ];
  assert.ok(items.length >= 20, "all five demo lists contribute search items");

  const results = searchItems(items, "deep learning");
  assert.ok(results.length > 0, "search finds Deep Learning rows");
  const groups = new Set(results.map((r) => r.group));
  for (const group of ["Subjects", "Assignments", "Resources", "Quizzes"])
    assert.ok(groups.has(group), `${group} represented in Deep Learning results`);
  assert.equal(results[0].title, "Deep Learning", "exact subject match ranks first");
  for (let i = 1; i < results.length; i++)
    assert.ok(results[i - 1].score >= results[i].score, "results ranked by score");
});

/* ---------------- Attendance: staff save reflected ---------------- */

test("staff attendance save (array + map forms) reflected on re-GET and student view", () => {
  const today = todayKey();
  const roster = (
    demoResponse(`/staff/attendance?subjectId=demo-sub-cn&date=${today}`) as StaffAttendance
  ).roster;
  const records = roster.map((r) => ({
    studentId: r.studentId,
    status: r.studentId === "demo-student" ? "absent" : "present",
  }));
  const saved = post("/staff/attendance", {
    subjectId: "demo-sub-cn",
    date: today,
    records,
  }) as StaffAttendance;
  assert.equal(saved.summary.marked, 10);
  assert.equal(saved.summary.absent, 1);
  assert.equal(saved.summary.present, 9);

  const reread = demoResponse(
    `/staff/attendance?subjectId=demo-sub-cn&date=${today}`
  ) as StaffAttendance;
  assert.equal(reread.summary.marked, 10);
  assert.equal(
    reread.roster.find((r) => r.studentId === "demo-student")?.status,
    "absent"
  );

  // Student view picks up the newly marked day.
  const student = demoResponse("/student/attendance") as {
    subjects: StudentAttendanceSubject[];
  };
  const cn = student.subjects.find((s) => s.subjectId === "demo-sub-cn");
  assert.equal(cn?.total, 16);
  assert.equal(cn?.absent, 6);

  // Object-map records form also saves.
  const dv = post("/staff/attendance", {
    subjectId: "demo-sub-dv",
    date: today,
    records: { "demo-student": "late", "demo-student-2": "present" },
  }) as StaffAttendance;
  assert.equal(dv.summary.marked, 2);
  assert.equal(dv.summary.late, 1);
});

/* ---------------- Resources: CRUD + download ---------------- */

test("resources CRUD: JSON link + FormData file create, download manifest, delete", () => {
  const link = post("/staff/resources", {
    subjectId: "demo-sub-cn",
    title: "TCP Congestion Control Visualiser (Demo)",
    description: "Interactive demo link added from the staff page.",
    resourceType: "link",
    url: "https://example.com/tcp-congestion",
  }) as { resource: DemoResource };
  assert.equal(link.resource.resourceType, "link");
  assert.equal(link.resource.subjectCode, "CS3591");
  assert.equal(link.resource.url, "https://example.com/tcp-congestion");

  const form = new FormData();
  form.set("subjectId", "demo-sub-ml");
  form.set("title", "Revision Slides — Week 5 (Demo)");
  form.set("description", "Uploaded from the staff resources page.");
  form.set(
    "file",
    new File(["demo slides"], "week5-revision-slides.pptx", {
      type: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    })
  );
  const uploaded = demoResponse("/staff/resources", {
    method: "POST",
    body: form,
  }) as { resource: DemoResource };
  assert.equal(uploaded.resource.title, "Revision Slides — Week 5 (Demo)");
  assert.equal(uploaded.resource.fileName, "week5-revision-slides.pptx");
  assert.equal(uploaded.resource.resourceType, "ppt", "type inferred from file extension");
  assert.ok((uploaded.resource.fileSize ?? 0) > 0);

  // Both visible to students, newest first.
  const list = demoResponse("/student/resources") as { resources: DemoResource[] };
  assert.equal(list.resources.length, 10);
  assert.ok(list.resources.some((r) => r.id === link.resource.id));
  assert.ok(list.resources.some((r) => r.id === uploaded.resource.id));

  // Download returns a labelled demo manifest for staff and student.
  for (const role of ["staff", "student"] as const) {
    const download = demoResponse(
      `/${role}/resources/${uploaded.resource.id}/download`
    ) as { filename: string; content: string };
    assert.match(download.filename, /-demo\.txt$/);
    assert.match(download.content, /DEMO RESOURCE/);
    assert.match(download.content, /Revision Slides — Week 5/);
    assert.match(download.content, /week5-revision-slides\.pptx/);
  }
  const linkDownload = demoResponse(
    `/student/resources/${link.resource.id}/download`
  ) as { content: string };
  assert.match(linkDownload.content, /https:\/\/example\.com\/tcp-congestion/);

  // Delete removes it everywhere.
  demoResponse(`/staff/resources/${link.resource.id}`, { method: "DELETE" });
  demoResponse(`/staff/resources/${uploaded.resource.id}`, { method: "DELETE" });
  const after = demoResponse("/student/resources") as { resources: DemoResource[] };
  assert.equal(after.resources.length, 8);
  assert.ok(!after.resources.some((r) => r.id === link.resource.id));
});

/* ---------------- Discussions: full flow ---------------- */

test("discussion flow: post, reply, pin, lock blocks student, delete reply + thread", () => {
  // Locked seed already refuses a student reply with an error shape.
  const lockedSeed = post("/student/discussions/demo-disc-dbms-viva/replies", {
    body: "Can I swap my viva slot? (Demo)",
  }) as { success: boolean; message: string };
  assert.equal(lockedSeed.success, false);
  assert.match(lockedSeed.message, /locked/i);

  const created = post("/student/discussions", {
    subjectId: "demo-sub-ml",
    title: "How to pick k in k-means for the mini-project?",
    body: "Elbow method or silhouette score — which is expected in the report? (Demo)",
  }) as { thread: DiscussionThread; replies: DiscussionReply[] };
  const id = created.thread.id;
  assert.equal(created.thread.authorRole, "student");
  assert.equal(created.thread.authorName, "Aarav Sharma");
  assert.equal(created.thread.subjectCode, "AD3501");
  assert.equal(created.thread.replyCount, 0);

  const staffReply = post(`/staff/discussions/${id}/replies`, {
    body: "Show the elbow plot and mention the silhouette score as a cross-check. (Demo)",
  }) as { reply: DiscussionReply; thread: DiscussionThread };
  assert.equal(staffReply.reply.authorRole, "staff");
  assert.equal(staffReply.thread.replyCount, 1);

  // Visible in the student detail view.
  const detail = demoResponse(`/student/discussions/${id}`) as {
    thread: DiscussionThread;
    replies: DiscussionReply[];
  };
  assert.equal(detail.replies.length, 1);
  assert.equal(detail.replies[0].id, staffReply.reply.id);

  // Staff pins it: pinned threads sort ahead of unpinned ones.
  const pinned = patch(`/staff/discussions/${id}`, { isPinned: true }) as {
    thread: DiscussionThread;
  };
  assert.equal(pinned.thread.isPinned, true);
  const list = demoResponse("/student/discussions") as { threads: DiscussionThread[] };
  const pinnedIds = list.threads.filter((t) => t.isPinned).map((t) => t.id);
  assert.ok(pinnedIds.includes(id));
  assert.ok(
    list.threads.slice(0, pinnedIds.length).every((t) => t.isPinned),
    "all pinned threads come first"
  );

  // Lock it: student reply refused, staff reply still allowed.
  patch(`/staff/discussions/${id}`, { isLocked: true });
  const refused = post(`/student/discussions/${id}/replies`, {
    body: "One more doubt… (Demo)",
  }) as { success: boolean; message: string };
  assert.equal(refused.success, false);
  assert.match(refused.message, /locked/i);
  const staffNote = post(`/staff/discussions/${id}/replies`, {
    body: "Locking this thread — see the pinned summary. (Demo)",
  }) as { success: boolean; reply: DiscussionReply };
  assert.equal(staffNote.success, true);

  // Delete the staff note reply, then the whole thread.
  const afterReplyDelete = demoResponse(
    `/staff/discussions/${id}/replies/${staffNote.reply.id}`,
    { method: "DELETE" }
  ) as { replies: DiscussionReply[]; thread: DiscussionThread };
  assert.equal(afterReplyDelete.replies.length, 1);
  assert.equal(afterReplyDelete.thread.replyCount, 1);

  demoResponse(`/student/discussions/${id}`, { method: "DELETE" });
  const after = demoResponse("/student/discussions") as { threads: DiscussionThread[] };
  assert.equal(after.threads.length, 4);
  assert.ok(!after.threads.some((t) => t.id === id));
});

/* ---------------- Rubrics: create + grade by rubric ---------------- */

test("rubric create + grade-by-rubric: marks = score sum in roster, grades, gradebook", () => {
  const created = post("/staff/class-assignments", {
    subjectId: "demo-sub-dv",
    title: "Chart Critique Write-up (Demo)",
    instructions: "Critique two published charts. (Demo assignment)",
    maxMarks: 10,
    allowedTypes: ["pdf"],
    allowLate: true,
    status: "published",
    rubric: [
      { id: "critique-analysis", criterion: "Analysis depth", points: 4 },
      { id: "critique-redesign", criterion: "Redesign quality", points: 6 },
    ],
  }) as {
    assignment: {
      id: string;
      rubric: { id: string; criterion: string; points: number }[] | null;
    };
  };
  const id = created.assignment.id;
  assert.deepEqual(
    created.assignment.rubric?.map((r) => [r.criterion, r.points]),
    [
      ["Analysis depth", 4],
      ["Redesign quality", 6],
    ]
  );

  // Grade a roster student by rubric only (no marks field sent).
  const graded = post(`/staff/class-assignments/${id}/submissions/demo-student-3/grade`, {
    rubricScores: { "critique-analysis": 3, "critique-redesign": 5 },
    feedback: "Sharp critique; redesign labels could be larger. (Demo)",
  }) as {
    submission: { marks: number | null; rubricScores: Record<string, number> | null };
  };
  assert.deepEqual(graded.submission.rubricScores, {
    "critique-analysis": 3,
    "critique-redesign": 5,
  });
  assert.equal(graded.submission.marks, 8, "marks derived as rubric score sum");

  // Scores above a criterion's points are clamped to the criterion cap.
  const clamped = post(`/staff/class-assignments/${id}/submissions/demo-student-4/grade`, {
    rubricScores: { "critique-analysis": 99, "critique-redesign": 6 },
  }) as { submission: { marks: number | null; rubricScores: Record<string, number> | null } };
  assert.equal(clamped.submission.rubricScores?.["critique-analysis"], 4);
  assert.equal(clamped.submission.marks, 10);

  // Grade the demo student: reflected in roster, student grades, gradebook.
  post(`/staff/class-assignments/${id}/submissions/demo-student/grade`, {
    rubricScores: { "critique-analysis": 4, "critique-redesign": 5 },
  });
  const detail = demoResponse(`/staff/class-assignments/${id}`) as {
    roster: {
      studentId: string;
      marks: number | null;
      rubricScores: Record<string, number> | null;
    }[];
  };
  const me = detail.roster.find((r) => r.studentId === "demo-student");
  assert.equal(me?.marks, 9);
  assert.deepEqual(me?.rubricScores, {
    "critique-analysis": 4,
    "critique-redesign": 5,
  });

  const grades = demoResponse("/student/grades") as {
    subjects: {
      subjectId: string;
      items: { id: string; marks: number; maxMarks: number }[];
    }[];
  };
  const dvItem = grades.subjects
    .find((s) => s.subjectId === "demo-sub-dv")
    ?.items.find((i) => i.id === id);
  assert.equal(dvItem?.marks, 9);
  assert.equal(dvItem?.maxMarks, 10);

  const gradebook = demoResponse("/staff/gradebook?subjectId=demo-sub-dv") as {
    columns: GradeColumn[];
    rows: GradebookRow[];
  };
  assert.ok(gradebook.columns.some((c) => c.id === id && c.type === "assignment"));
  assert.equal(
    gradebook.rows.find((r) => r.studentId === "demo-student")?.scores[id],
    9
  );

  // Clean up so later files/runs see the seeded assignment set.
  demoResponse(`/staff/class-assignments/${id}`, { method: "DELETE" });
});
