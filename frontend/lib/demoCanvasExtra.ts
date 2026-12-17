/**
 * Canvas extras demo stores (Task C): outcome mastery, course modules
 * + completion, and staff<->student inbox. In-memory only, clearly
 * sample data; mutations (linking an assessment to a CO, reordering
 * modules, ticking a resource, replying in the inbox) persist for the
 * page session exactly like the real API contract in
 * lib/canvasExtraApi.ts.
 */
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_MESSAGE, NOW, courseOutcomesFor, getDemoUser, subjects } from "./demoCore.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { DEMO_ROSTER } from "./demoCanvas.ts";

type AssessmentType = "assignment" | "quiz";
type ModuleItemType = "resource" | "assignment" | "quiz";
type MasteryLevel =
  | "no_evidence"
  | "beginning"
  | "developing"
  | "proficient"
  | "mastered";

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function masteryLevel(percentage: number | null): MasteryLevel {
  if (percentage === null) return "no_evidence";
  if (percentage >= 85) return "mastered";
  if (percentage >= 70) return "proficient";
  if (percentage >= 50) return "developing";
  return "beginning";
}

function subjectRowOf(subjectId: string) {
  return subjects.find((s) => s.id === subjectId) ?? subjects[0];
}

function subjectRef(subjectId: string) {
  const s = subjectRowOf(subjectId);
  return { id: s.id, code: s.subject_code, name: s.subject_name };
}

function hoursAgo(hours: number): string {
  return new Date(Date.now() - hours * 3_600_000).toISOString();
}

let sequence = 1000;
function nextId(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

/* ------------------------------------------------------------------ */
/* Outcomes                                                            */
/* ------------------------------------------------------------------ */

interface DemoAssessment {
  id: string;
  type: AssessmentType;
  title: string;
  maxMarks: number;
  status: string;
  unitNumber: number | null;
}

interface DemoLink {
  id: string;
  courseOutcomeId: string;
  assessmentType: AssessmentType;
  assessmentId: string;
  weight: number;
}

function assessmentsFor(subjectId: string): DemoAssessment[] {
  const code = subjectRowOf(subjectId).subject_code;
  return [
    {
      id: `${subjectId}-assess-a1`,
      type: "assignment",
      title: `${code} Assignment 1 — Foundations`,
      maxMarks: 20,
      status: "published",
      unitNumber: null,
    },
    {
      id: `${subjectId}-assess-a2`,
      type: "assignment",
      title: `${code} Assignment 2 — Methods`,
      maxMarks: 20,
      status: "published",
      unitNumber: null,
    },
    {
      id: `${subjectId}-assess-q3`,
      type: "quiz",
      title: `${code} Unit 3 Quiz — Applications`,
      maxMarks: 10,
      status: "published",
      unitNumber: 3,
    },
    {
      id: `${subjectId}-assess-q4`,
      type: "quiz",
      title: `${code} Unit 4 Quiz — Advanced Topics`,
      maxMarks: 10,
      status: "closed",
      unitNumber: 4,
    },
  ];
}

let linkStore: DemoLink[] | null = null;
function links(): DemoLink[] {
  if (!linkStore) {
    linkStore = subjects.flatMap((subject) => [
      {
        id: `${subject.id}-link-a1-co1`,
        courseOutcomeId: `${subject.id}-co-1`,
        assessmentType: "assignment" as const,
        assessmentId: `${subject.id}-assess-a1`,
        weight: 1,
      },
      {
        id: `${subject.id}-link-a2-co2`,
        courseOutcomeId: `${subject.id}-co-2`,
        assessmentType: "assignment" as const,
        assessmentId: `${subject.id}-assess-a2`,
        weight: 1,
      },
      // Quizzes intentionally unlinked: CO3/CO4 are inferred from
      // their unit, CO5 has no evidence until staff link something.
    ]);
  }
  return linkStore;
}

/** Deterministic sample percentage for a roster student + assessment. */
function scorePercentage(
  subjectIndex: number,
  studentIndex: number,
  assessmentIndex: number
): number | null {
  // A few missing grades so evidence counts vary across the heatmap.
  if (studentIndex > 0 && (studentIndex * 3 + assessmentIndex) % 11 === 0) {
    return null;
  }
  if (studentIndex === 0) {
    // Demo student: mastered / proficient / developing / mastered mix.
    return [90, 75, 60, 90][assessmentIndex] ?? 80;
  }
  const base = 42 + ((studentIndex * 17 + assessmentIndex * 23 + subjectIndex * 7) % 55);
  return Math.min(98, base);
}

function scoreFor(
  subjectId: string,
  assessment: DemoAssessment,
  studentId: string
): { earned: number; possible: number } | null {
  const subjectIndex = subjects.findIndex((s) => s.id === subjectId);
  const studentIndex = DEMO_ROSTER.findIndex((s) => s.id === studentId);
  const assessmentIndex = assessmentsFor(subjectId).findIndex(
    (a) => a.id === assessment.id
  );
  if (studentIndex < 0 || assessmentIndex < 0) return null;
  const percentage = scorePercentage(subjectIndex, studentIndex, assessmentIndex);
  if (percentage === null) return null;
  return {
    earned: round1((percentage / 100) * assessment.maxMarks),
    possible: assessment.maxMarks,
  };
}

interface Mapping {
  assessment: DemoAssessment;
  weight: number;
  source: "explicit" | "unit";
}

function mappingsFor(subjectId: string): Map<string, Mapping[]> {
  const outcomes = courseOutcomesFor(subjectId);
  const assessments = assessmentsFor(subjectId);
  const byId = new Map(assessments.map((a) => [a.id, a]));
  const subjectLinks = links().filter((link) =>
    outcomes.some((o) => o.id === link.courseOutcomeId)
  );
  const result = new Map<string, Mapping[]>(outcomes.map((o) => [o.id, []]));
  for (const link of subjectLinks) {
    const assessment = byId.get(link.assessmentId);
    if (assessment) {
      result.get(link.courseOutcomeId)?.push({
        assessment,
        weight: link.weight,
        source: "explicit",
      });
    }
  }
  for (const assessment of assessments) {
    const hasExplicit = subjectLinks.some(
      (link) => link.assessmentId === assessment.id
    );
    if (!hasExplicit && assessment.unitNumber !== null) {
      const outcome = outcomes.find(
        (o) => o.co_code === `CO${assessment.unitNumber}`
      );
      if (outcome) {
        result.get(outcome.id)?.push({
          assessment,
          weight: 1,
          source: "unit",
        });
      }
    }
  }
  return result;
}

function cellFor(subjectId: string, outcomeId: string, studentId: string) {
  const mappings = mappingsFor(subjectId).get(outcomeId) ?? [];
  let weighted = 0;
  let weightTotal = 0;
  let earned = 0;
  let possible = 0;
  let count = 0;
  for (const mapping of mappings) {
    const score = scoreFor(subjectId, mapping.assessment, studentId);
    if (!score) continue;
    weighted += (score.earned / score.possible) * 100 * mapping.weight;
    weightTotal += mapping.weight;
    earned += score.earned;
    possible += score.possible;
    count += 1;
  }
  const percentage = weightTotal > 0 ? round1(weighted / weightTotal) : null;
  return {
    percentage,
    level: masteryLevel(percentage),
    evidenceCount: count,
    earned: round1(earned),
    possible: round1(possible),
  };
}

function average(values: Array<number | null>): number | null {
  const present = values.filter((v): v is number => v !== null);
  return present.length
    ? round1(present.reduce((sum, v) => sum + v, 0) / present.length)
    : null;
}

function staffOutcomes(subjectId: string) {
  const outcomes = courseOutcomesFor(subjectId);
  const assessments = assessmentsFor(subjectId);
  const subjectLinks = links().filter((link) =>
    outcomes.some((o) => o.id === link.courseOutcomeId)
  );
  const rows = DEMO_ROSTER.map((student) => {
    const cells: Record<string, ReturnType<typeof cellFor>> = {};
    for (const outcome of outcomes) {
      cells[outcome.id] = cellFor(subjectId, outcome.id, student.id);
    }
    return {
      studentId: student.id,
      studentName: student.fullName,
      registerNumber: student.registerNumber,
      cells,
      overallPercentage: average(outcomes.map((o) => cells[o.id].percentage)),
    };
  });
  return {
    success: true,
    subject: subjectRef(subjectId),
    outcomes: outcomes.map((outcome) => {
      const cells = rows.map((row) => row.cells[outcome.id]);
      const distribution: Record<MasteryLevel, number> = {
        no_evidence: 0,
        beginning: 0,
        developing: 0,
        proficient: 0,
        mastered: 0,
      };
      for (const cell of cells) distribution[cell.level] += 1;
      return {
        id: outcome.id,
        code: outcome.co_code,
        description: outcome.description,
        averagePercentage: average(cells.map((c) => c.percentage)),
        assessedStudents: cells.filter((c) => c.evidenceCount > 0).length,
        distribution,
      };
    }),
    assessments: assessments.map((assessment) => {
      const linkedOutcomeIds = subjectLinks
        .filter((link) => link.assessmentId === assessment.id)
        .map((link) => link.courseOutcomeId);
      const inferred =
        linkedOutcomeIds.length === 0 && assessment.unitNumber !== null
          ? outcomes.find((o) => o.co_code === `CO${assessment.unitNumber}`)
              ?.id ?? null
          : null;
      return { ...assessment, linkedOutcomeIds, inferredOutcomeId: inferred };
    }),
    links: subjectLinks,
    rows,
  };
}

function studentOutcomes(subjectId: string | null) {
  const subjectIds = subjectId ? [subjectRowOf(subjectId).id] : subjects.map((s) => s.id);
  return {
    success: true,
    subjects: subjectIds.map((id) => {
      const mappings = mappingsFor(id);
      const outcomes = courseOutcomesFor(id).map((outcome) => ({
        id: outcome.id,
        code: outcome.co_code,
        description: outcome.description,
        mastery: cellFor(id, outcome.id, "demo-student"),
        evidence: (mappings.get(outcome.id) ?? []).flatMap((mapping) => {
          const score = scoreFor(id, mapping.assessment, "demo-student");
          if (!score) return [];
          return [
            {
              assessmentId: mapping.assessment.id,
              type: mapping.assessment.type,
              title: mapping.assessment.title,
              earned: score.earned,
              possible: score.possible,
              percentage: round1((score.earned / score.possible) * 100),
              weight: mapping.weight,
              source: mapping.source,
            },
          ];
        }),
      }));
      return {
        subject: subjectRef(id),
        outcomes,
        overallPercentage: average(outcomes.map((o) => o.mastery.percentage)),
      };
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Modules                                                             */
/* ------------------------------------------------------------------ */

interface DemoModuleItem {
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

interface DemoModule {
  id: string;
  subjectId: string;
  title: string;
  description: string | null;
  position: number;
  status: "draft" | "published";
  createdAt: string;
  updatedAt: string;
  items: DemoModuleItem[];
}

function availableItemsFor(subjectId: string) {
  const code = subjectRowOf(subjectId).subject_code;
  return [
    {
      itemType: "resource" as const,
      targetId: `${subjectId}-res-notes`,
      title: `${code} Unit Notes (PDF)`,
      status: "available",
      detail: "pdf",
    },
    {
      itemType: "resource" as const,
      targetId: `${subjectId}-res-slides`,
      title: `${code} Lecture Slides`,
      status: "available",
      detail: "ppt",
    },
    {
      itemType: "resource" as const,
      targetId: `${subjectId}-res-video`,
      title: `${code} Worked Examples (link)`,
      status: "available",
      detail: "link",
    },
    ...assessmentsFor(subjectId).map((assessment) => ({
      itemType: assessment.type as ModuleItemType,
      targetId: assessment.id,
      title: assessment.title,
      status: assessment.status,
      detail:
        assessment.type === "assignment"
          ? `${assessment.maxMarks} marks`
          : `${assessment.maxMarks} questions`,
    })),
  ];
}

let moduleStore: DemoModule[] | null = null;
function modules(): DemoModule[] {
  if (!moduleStore) {
    moduleStore = subjects.flatMap((subject) => {
      const available = availableItemsFor(subject.id);
      const pick = (targetSuffix: string) =>
        available.find((item) => item.targetId.endsWith(targetSuffix))!;
      const makeItem = (
        moduleId: string,
        suffix: string,
        position: number,
        isRequired = true
      ): DemoModuleItem => {
        const source = pick(suffix);
        return {
          id: `${moduleId}-item-${position + 1}`,
          moduleId,
          itemType: source.itemType,
          targetId: source.targetId,
          title: source.title,
          position,
          isRequired,
          targetStatus: source.status,
          detail: source.detail,
          dueAt:
            source.itemType === "assignment"
              ? hoursAgo(-72)
              : source.itemType === "quiz"
                ? hoursAgo(-24)
                : null,
        };
      };
      const m1 = `${subject.id}-module-1`;
      const m2 = `${subject.id}-module-2`;
      const m3 = `${subject.id}-module-3`;
      return [
        {
          id: m1,
          subjectId: subject.id,
          title: "Module 1 — Foundations",
          description: "Core concepts, first assignment and the Unit 3 quiz.",
          position: 0,
          status: "published" as const,
          createdAt: NOW,
          updatedAt: NOW,
          items: [
            makeItem(m1, "-res-notes", 0),
            makeItem(m1, "-assess-a1", 1),
            makeItem(m1, "-assess-q3", 2),
            makeItem(m1, "-res-video", 3, false),
          ],
        },
        {
          id: m2,
          subjectId: subject.id,
          title: "Module 2 — Methods & Applications",
          description: "Lecture slides, second assignment and the Unit 4 quiz.",
          position: 1,
          status: "published" as const,
          createdAt: NOW,
          updatedAt: NOW,
          items: [
            makeItem(m2, "-res-slides", 0),
            makeItem(m2, "-assess-a2", 1),
            makeItem(m2, "-assess-q4", 2),
          ],
        },
        {
          id: m3,
          subjectId: subject.id,
          title: "Module 3 — Revision (draft)",
          description: "Still being prepared — students cannot see this yet.",
          position: 2,
          status: "draft" as const,
          createdAt: NOW,
          updatedAt: NOW,
          items: [makeItem(m3, "-res-video", 0)],
        },
      ];
    });
  }
  return moduleStore;
}

/** Manual resource ticks: itemId -> studentIds. */
let manualCompletions: Map<string, Set<string>> | null = null;
function manual(): Map<string, Set<string>> {
  if (!manualCompletions) {
    manualCompletions = new Map();
    for (const courseModule of modules()) {
      for (const item of courseModule.items) {
        if (item.itemType !== "resource") continue;
        const done = new Set<string>();
        DEMO_ROSTER.forEach((student, index) => {
          // Demo student finished Module 1 resources, not Module 2 yet.
          if (student.id === "demo-student") {
            if (courseModule.position === 0) done.add(student.id);
          } else if ((index + item.position) % 3 !== 0) {
            done.add(student.id);
          }
        });
        manualCompletions.set(item.id, done);
      }
    }
  }
  return manualCompletions;
}

function completedStudentIds(item: DemoModuleItem): Set<string> {
  if (item.itemType === "resource") {
    return manual().get(item.id) ?? new Set();
  }
  // Assignment submission / quiz attempt derived from sample scores:
  // a graded score implies the work was submitted.
  const subjectId = modules().find((m) => m.id === item.moduleId)?.subjectId;
  const assessment = subjectId
    ? assessmentsFor(subjectId).find((a) => a.id === item.targetId)
    : undefined;
  const done = new Set<string>();
  if (!subjectId || !assessment) return done;
  for (const student of DEMO_ROSTER) {
    if (scoreFor(subjectId, assessment, student.id)) done.add(student.id);
  }
  return done;
}

function sortedModules(subjectId: string): DemoModule[] {
  return modules()
    .filter((m) => m.subjectId === subjectId)
    .sort((a, b) => a.position - b.position || a.createdAt.localeCompare(b.createdAt));
}

function staffModules(subjectId: string) {
  const rosterSize = DEMO_ROSTER.length;
  return {
    success: true,
    subject: subjectRef(subjectId),
    availableItems: availableItemsFor(subjectId),
    modules: sortedModules(subjectId).map((courseModule) => {
      const items = [...courseModule.items]
        .sort((a, b) => a.position - b.position)
        .map((item) => {
          const completedStudents = completedStudentIds(item).size;
          return {
            ...item,
            completedStudents,
            eligibleStudents: rosterSize,
            completionPercentage: round1((completedStudents / rosterSize) * 100),
          };
        });
      const required = items.filter((i) => i.isRequired);
      const perStudent = DEMO_ROSTER.map(
        (student) =>
          required.filter((item) =>
            completedStudentIds(
              courseModule.items.find((i) => i.id === item.id) as DemoModuleItem
            ).has(student.id)
          ).length
      );
      const averageCompletionPercentage =
        required.length === 0
          ? 0
          : round1(
              (perStudent.reduce((sum, count) => sum + count / required.length, 0) /
                rosterSize) *
                100
            );
      const { items: _items, ...rest } = courseModule;
      void _items;
      return {
        ...rest,
        items,
        eligibleStudents: rosterSize,
        fullyCompletedStudents:
          required.length === 0
            ? 0
            : perStudent.filter((count) => count >= required.length).length,
        averageCompletionPercentage,
      };
    }),
  };
}

function studentModules(subjectId: string) {
  const published = sortedModules(subjectId).filter(
    (m) => m.status === "published"
  );
  const moduleViews = published.map((courseModule) => {
    const items = [...courseModule.items]
      .sort((a, b) => a.position - b.position)
      .map((item) => {
        const completed = completedStudentIds(item).has("demo-student");
        return {
          ...item,
          completed,
          completionSource: completed
            ? item.itemType === "resource"
              ? "manual"
              : item.itemType === "assignment"
                ? "submission"
                : "attempt"
            : null,
        };
      });
    const required = items.filter((i) => i.isRequired);
    const completed = required.filter((i) => i.completed).length;
    const { items: _items, ...rest } = courseModule;
      void _items;
    return {
      ...rest,
      items,
      progress: {
        completed,
        total: required.length,
        percentage: required.length
          ? round1((completed / required.length) * 100)
          : 0,
      },
    };
  });
  const allRequired = moduleViews.flatMap((m) =>
    m.items.filter((i) => i.isRequired)
  );
  const completedTotal = allRequired.filter((i) => i.completed).length;
  return {
    success: true,
    subject: subjectRef(subjectId),
    modules: moduleViews,
    overall: {
      completed: completedTotal,
      total: allRequired.length,
      percentage: allRequired.length
        ? round1((completedTotal / allRequired.length) * 100)
        : 0,
    },
  };
}

/* ------------------------------------------------------------------ */
/* Inbox                                                               */
/* ------------------------------------------------------------------ */

interface DemoMessage {
  id: string;
  threadId: string;
  senderId: string;
  senderName: string;
  senderRole: string;
  body: string;
  readAt: string | null;
  createdAt: string;
}

interface DemoThread {
  id: string;
  title: string;
  subjectId: string | null;
  staffId: string;
  staffName: string;
  studentId: string;
  studentName: string;
  studentRegisterNumber: string | null;
  createdAt: string;
  messages: DemoMessage[];
}

const DEMO_STAFF = [
  { id: "demo-staff", name: "Dr. Meera Nair", employeeId: "DEMO-FAC-001" },
  { id: "demo-staff-2", name: "Prof. Arun Kumar", employeeId: "DEMO-FAC-002" },
];

let threadStore: DemoThread[] | null = null;
function threads(): DemoThread[] {
  if (!threadStore) {
    const ml = subjects[0];
    threadStore = [
      {
        id: "demo-thread-1",
        title: "Doubt in Unit 3 applications",
        subjectId: ml.id,
        staffId: "demo-staff",
        staffName: "Dr. Meera Nair",
        studentId: "demo-student",
        studentName: "Aarav Sharma",
        studentRegisterNumber: "DEMO-2026-001",
        createdAt: hoursAgo(50),
        messages: [
          {
            id: "demo-thread-1-msg-1",
            threadId: "demo-thread-1",
            senderId: "demo-student",
            senderName: "Aarav Sharma",
            senderRole: "student",
            body: "Good morning mam, in the Unit 3 quiz I confused precision and recall. Could you share one worked example?",
            readAt: hoursAgo(49),
            createdAt: hoursAgo(50),
          },
          {
            id: "demo-thread-1-msg-2",
            threadId: "demo-thread-1",
            senderId: "demo-staff",
            senderName: "Dr. Meera Nair",
            senderRole: "staff",
            body: "Good question, Aarav. Precision asks: of the items I flagged, how many were right? Recall asks: of all the right items, how many did I flag? Try the worked example in Module 1 resources and reply with your answer.",
            readAt: null,
            createdAt: hoursAgo(5),
          },
        ],
      },
      {
        id: "demo-thread-2",
        title: "Assignment 2 submission",
        subjectId: ml.id,
        staffId: "demo-staff",
        staffName: "Dr. Meera Nair",
        studentId: "demo-student-2",
        studentName: "Priya Reddy",
        studentRegisterNumber: "DEMO-2026-002",
        createdAt: hoursAgo(30),
        messages: [
          {
            id: "demo-thread-2-msg-1",
            threadId: "demo-thread-2",
            senderId: "demo-student-2",
            senderName: "Priya Reddy",
            senderRole: "student",
            body: "Mam, I have submitted Assignment 2. Please let me know if the file opens correctly.",
            readAt: null,
            createdAt: hoursAgo(3),
          },
        ],
      },
      {
        id: "demo-thread-3",
        title: "Welcome to the course",
        subjectId: subjects[1].id,
        staffId: "demo-staff-2",
        staffName: "Prof. Arun Kumar",
        studentId: "demo-student",
        studentName: "Aarav Sharma",
        studentRegisterNumber: "DEMO-2026-001",
        createdAt: hoursAgo(120),
        messages: [
          {
            id: "demo-thread-3-msg-1",
            threadId: "demo-thread-3",
            senderId: "demo-staff-2",
            senderName: "Prof. Arun Kumar",
            senderRole: "staff",
            body: "Welcome to Data Visualization. Modules are published in order — start with Module 1 this week.",
            readAt: hoursAgo(100),
            createdAt: hoursAgo(120),
          },
        ],
      },
    ];
  }
  return threadStore;
}

function personaId(role: "staff" | "student"): string {
  const user = getDemoUser();
  if (user && user.role === role && (user.id === "demo-staff" || user.id === "demo-student")) {
    return user.id;
  }
  return role === "staff" ? "demo-staff" : "demo-student";
}

function threadSummary(thread: DemoThread, me: string) {
  const last = thread.messages[thread.messages.length - 1];
  const iAmStaff = thread.staffId === me;
  return {
    id: thread.id,
    title: thread.title,
    subject: thread.subjectId ? subjectRef(thread.subjectId) : null,
    otherParty: iAmStaff
      ? {
          id: thread.studentId,
          name: thread.studentName,
          role: "student",
          registerNumber: thread.studentRegisterNumber,
          employeeId: null,
        }
      : {
          id: thread.staffId,
          name: thread.staffName,
          role: "staff",
          registerNumber: null,
          employeeId:
            DEMO_STAFF.find((s) => s.id === thread.staffId)?.employeeId ?? null,
        },
    lastMessagePreview: last?.body ?? null,
    lastMessageAt: last?.createdAt ?? thread.createdAt,
    unreadCount: thread.messages.filter(
      (m) => m.senderId !== me && m.readAt === null
    ).length,
    createdAt: thread.createdAt,
  };
}

function threadDetail(thread: DemoThread, me: string) {
  return {
    success: true,
    thread: threadSummary(thread, me),
    messages: thread.messages.map((message) => ({
      ...message,
      mine: message.senderId === me,
    })),
  };
}

function inboxContacts(role: "staff" | "student") {
  if (role === "student") {
    return {
      success: true,
      contacts: DEMO_STAFF.map((staff) => ({
        id: staff.id,
        name: staff.name,
        role: "staff",
        registerNumber: null,
        employeeId: staff.employeeId,
      })),
    };
  }
  return {
    success: true,
    contacts: DEMO_ROSTER.map((student) => ({
      id: student.id,
      name: student.fullName,
      role: "student",
      registerNumber: student.registerNumber,
      employeeId: null,
    })),
  };
}

/* ------------------------------------------------------------------ */
/* Router                                                              */
/* ------------------------------------------------------------------ */

export function demoCanvasExtraResponse(
  cleanPath: string,
  method: string,
  body: Record<string, unknown>,
  query: string
): unknown | null {
  const params = new URLSearchParams(query);
  const subjectId = params.get("subjectId") ?? subjects[0].id;
  const seg = cleanPath.split("/").filter(Boolean);
  const role: "staff" | "student" | null =
    seg[0] === "staff" ? "staff" : seg[0] === "student" ? "student" : null;
  if (!role) return null;
  const rest = seg.slice(1);

  /* Outcomes */
  if (rest[0] === "outcomes") {
    if (role === "staff" && method === "GET" && rest.length === 1) {
      return staffOutcomes(subjectRowOf(subjectId).id);
    }
    if (role === "student" && method === "GET" && rest.length === 1) {
      return studentOutcomes(params.get("subjectId"));
    }
    if (role === "staff" && method === "POST" && rest[1] === "links") {
      const courseOutcomeId = String(body.courseOutcomeId ?? "");
      const assessmentId = String(body.assessmentId ?? "");
      const assessmentType = body.assessmentType as AssessmentType;
      const weight = Number(body.weight ?? 1);
      if (!courseOutcomeId || !assessmentId || !(weight > 0 && weight <= 10)) {
        return { success: false, message: "Invalid outcome link (Demo Mode)." };
      }
      const existing = links().find(
        (link) =>
          link.courseOutcomeId === courseOutcomeId &&
          link.assessmentId === assessmentId
      );
      if (existing) {
        existing.weight = weight;
        return { success: true, link: existing, message: DEMO_MESSAGE };
      }
      const link: DemoLink = {
        id: nextId("demo-link"),
        courseOutcomeId,
        assessmentType,
        assessmentId,
        weight,
      };
      links().push(link);
      return { success: true, link, message: DEMO_MESSAGE };
    }
    if (role === "staff" && method === "DELETE" && rest[1] === "links") {
      const index = links().findIndex((link) => link.id === rest[2]);
      if (index >= 0) links().splice(index, 1);
      return { success: true, message: DEMO_MESSAGE };
    }
    return null;
  }

  /* Modules */
  if (rest[0] === "modules") {
    if (role === "student") {
      if (method === "GET" && rest.length === 1) {
        return studentModules(subjectRowOf(subjectId).id);
      }
      if (method === "POST" && rest[1] === "items" && rest[3] === "completion") {
        const itemId = rest[2];
        const item = modules()
          .flatMap((m) => m.items)
          .find((i) => i.id === itemId);
        if (!item) return { success: false, message: "Module item not found (Demo Mode)." };
        if (item.itemType !== "resource") {
          return {
            success: false,
            message:
              item.itemType === "assignment"
                ? "Assignment completion is recorded automatically when you submit"
                : "Quiz completion is recorded automatically when you submit an attempt",
          };
        }
        const completed = body.completed === true;
        const set = manual().get(itemId) ?? new Set<string>();
        if (completed) set.add("demo-student");
        else set.delete("demo-student");
        manual().set(itemId, set);
        return { success: true, itemId, completed };
      }
      return null;
    }

    // staff
    if (method === "GET" && rest.length === 1) {
      return staffModules(subjectRowOf(subjectId).id);
    }
    if (method === "POST" && rest.length === 1) {
      const subject = subjectRowOf(String(body.subjectId ?? subjectId));
      const title = String(body.title ?? "").trim();
      if (!title) return { success: false, message: "title is required" };
      const siblings = sortedModules(subject.id);
      const courseModule: DemoModule = {
        id: nextId("demo-module"),
        subjectId: subject.id,
        title,
        description: typeof body.description === "string" && body.description.trim()
          ? body.description.trim()
          : null,
        position: siblings.length,
        status: body.status === "published" ? "published" : "draft",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        items: [],
      };
      modules().push(courseModule);
      const { items: _items, ...restModule } = courseModule;
      void _items;
      return { success: true, module: restModule, message: DEMO_MESSAGE };
    }
    if (method === "POST" && rest[1] === "reorder") {
      const subject = subjectRowOf(String(body.subjectId ?? subjectId));
      const orderedIds = Array.isArray(body.orderedIds) ? body.orderedIds : [];
      orderedIds.forEach((id, index) => {
        const courseModule = modules().find((m) => m.id === id);
        if (courseModule) courseModule.position = index;
      });
      return staffModules(subject.id);
    }
    const courseModule = modules().find((m) => m.id === rest[1]);
    if (!courseModule) return { success: false, message: "Module not found (Demo Mode)." };
    if (method === "PATCH" && rest.length === 2) {
      if (typeof body.title === "string" && body.title.trim()) {
        courseModule.title = body.title.trim();
      }
      if (body.description !== undefined) {
        courseModule.description =
          typeof body.description === "string" && body.description.trim()
            ? body.description.trim()
            : null;
      }
      if (body.status === "draft" || body.status === "published") {
        courseModule.status = body.status;
      }
      courseModule.updatedAt = new Date().toISOString();
      const { items: _items, ...restModule } = courseModule;
      void _items;
      return { success: true, module: restModule, message: DEMO_MESSAGE };
    }
    if (method === "DELETE" && rest.length === 2) {
      const index = modules().findIndex((m) => m.id === courseModule.id);
      if (index >= 0) modules().splice(index, 1);
      return { success: true, message: DEMO_MESSAGE };
    }
    if (method === "POST" && rest[2] === "items" && rest.length === 3) {
      const targetId = String(body.targetId ?? "");
      const source = availableItemsFor(courseModule.subjectId).find(
        (item) => item.targetId === targetId
      );
      if (!source) return { success: false, message: "Item not found for this subject" };
      if (courseModule.items.some((item) => item.targetId === targetId)) {
        return { success: false, message: "This item is already in the module" };
      }
      const item: DemoModuleItem = {
        id: nextId("demo-module-item"),
        moduleId: courseModule.id,
        itemType: source.itemType,
        targetId: source.targetId,
        title:
          typeof body.title === "string" && body.title.trim()
            ? body.title.trim()
            : source.title,
        position: courseModule.items.length,
        isRequired: body.isRequired !== false,
        targetStatus: source.status,
        detail: source.detail,
        dueAt: null,
      };
      courseModule.items.push(item);
      return { success: true, item, message: DEMO_MESSAGE };
    }
    if (method === "POST" && rest[2] === "items" && rest[3] === "reorder") {
      const orderedIds = Array.isArray(body.orderedIds) ? body.orderedIds : [];
      orderedIds.forEach((id, index) => {
        const item = courseModule.items.find((i) => i.id === id);
        if (item) item.position = index;
      });
      return {
        success: true,
        items: [...courseModule.items].sort((a, b) => a.position - b.position),
      };
    }
    const item = courseModule.items.find((i) => i.id === rest[3]);
    if (rest[2] === "items" && item) {
      if (method === "PATCH") {
        if (body.title !== undefined) {
          item.title =
            typeof body.title === "string" && body.title.trim()
              ? body.title.trim()
              : item.title;
        }
        if (typeof body.isRequired === "boolean") {
          item.isRequired = body.isRequired;
        }
        return { success: true, item, message: DEMO_MESSAGE };
      }
      if (method === "DELETE") {
        courseModule.items = courseModule.items.filter((i) => i.id !== item.id);
        courseModule.items.forEach((i, index) => {
          i.position = index;
        });
        return { success: true, message: DEMO_MESSAGE };
      }
    }
    return null;
  }

  /* Inbox */
  if (rest[0] === "inbox") {
    const me = personaId(role);
    if (method === "GET" && rest.length === 1) {
      const mine = threads()
        .filter((t) => t.staffId === me || t.studentId === me)
        .map((t) => threadSummary(t, me))
        .sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt));
      return {
        success: true,
        threads: mine,
        unreadTotal: mine.reduce((sum, t) => sum + t.unreadCount, 0),
      };
    }
    if (method === "GET" && rest[1] === "contacts") {
      return inboxContacts(role);
    }
    if (method === "POST" && rest.length === 1) {
      const recipientId = String(body.recipientId ?? "");
      const title = String(body.title ?? "").trim();
      const text = String(body.body ?? "").trim();
      if (!title || !text) {
        return { success: false, message: "title and body are required" };
      }
      const contact = inboxContacts(role).contacts.find(
        (c) => c.id === recipientId
      );
      if (!contact) {
        return { success: false, message: "Recipient not found (Demo Mode)." };
      }
      const myName =
        role === "staff"
          ? DEMO_STAFF.find((s) => s.id === me)?.name ?? "Dr. Meera Nair"
          : "Aarav Sharma";
      const thread: DemoThread = {
        id: nextId("demo-thread"),
        title,
        subjectId:
          typeof body.subjectId === "string" && body.subjectId
            ? subjectRowOf(body.subjectId).id
            : null,
        staffId: role === "staff" ? me : recipientId,
        staffName: role === "staff" ? myName : contact.name,
        studentId: role === "student" ? me : recipientId,
        studentName: role === "student" ? myName : contact.name,
        studentRegisterNumber:
          role === "student" ? "DEMO-2026-001" : contact.registerNumber,
        createdAt: new Date().toISOString(),
        messages: [],
      };
      thread.messages.push({
        id: nextId("demo-msg"),
        threadId: thread.id,
        senderId: me,
        senderName: myName,
        senderRole: role,
        body: text,
        readAt: null,
        createdAt: new Date().toISOString(),
      });
      threads().push(thread);
      return threadDetail(thread, me);
    }
    const thread = threads().find(
      (t) => t.id === rest[1] && (t.staffId === me || t.studentId === me)
    );
    if (!thread) {
      return { success: false, message: "Conversation not found (Demo Mode)." };
    }
    if (method === "GET" && rest.length === 2) {
      return threadDetail(thread, me);
    }
    if (method === "POST" && rest[2] === "messages") {
      const text = String(body.body ?? "").trim();
      if (!text) return { success: false, message: "body is required" };
      const message: DemoMessage = {
        id: nextId("demo-msg"),
        threadId: thread.id,
        senderId: me,
        senderName:
          role === "staff" ? thread.staffName : thread.studentName,
        senderRole: role,
        body: text,
        readAt: null,
        createdAt: new Date().toISOString(),
      };
      thread.messages.push(message);
      return {
        success: true,
        message: { ...message, mine: true },
        messageText: DEMO_MESSAGE,
      };
    }
    if (method === "POST" && rest[2] === "read") {
      let markedRead = 0;
      for (const message of thread.messages) {
        if (message.senderId !== me && message.readAt === null) {
          message.readAt = new Date().toISOString();
          markedRead += 1;
        }
      }
      return { success: true, threadId: thread.id, markedRead };
    }
    return null;
  }

  return null;
}
