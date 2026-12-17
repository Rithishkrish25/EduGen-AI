import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoResponse } from "../lib/demo.ts";

/**
 * Canvas extras demo contract tests (Task C): outcome mastery,
 * modules + completion, inbox — served by demoResponse() with the
 * in-memory stores in lib/demoCanvasExtra.ts. Tests share module
 * state and run in order; mutating flows clean up after themselves.
 */

interface MasteryCell {
  percentage: number | null;
  level: string;
  evidenceCount: number;
}

interface StaffOutcomes {
  subject: { id: string; code: string; name: string };
  outcomes: Array<{
    id: string;
    code: string;
    averagePercentage: number | null;
    assessedStudents: number;
    distribution: Record<string, number>;
  }>;
  assessments: Array<{
    id: string;
    type: string;
    linkedOutcomeIds: string[];
    inferredOutcomeId: string | null;
  }>;
  links: Array<{ id: string; courseOutcomeId: string; assessmentId: string }>;
  rows: Array<{
    studentId: string;
    cells: Record<string, MasteryCell>;
    overallPercentage: number | null;
  }>;
}

function post(path: string, body: Record<string, unknown>) {
  return demoResponse(path, { method: "POST", body: JSON.stringify(body) });
}
function patch(path: string, body: Record<string, unknown>) {
  return demoResponse(path, { method: "PATCH", body: JSON.stringify(body) });
}
function del(path: string) {
  return demoResponse(path, { method: "DELETE" });
}

const ML = "demo-sub-ml";

/* Outcomes */

test("staff outcomes: heatmap rows, CO5 no evidence, quiz unit inference", () => {
  const out = demoResponse(
    `/staff/outcomes?subjectId=${ML}`
  ) as StaffOutcomes;
  assert.equal(out.subject.id, ML);
  assert.equal(out.outcomes.length, 5);
  assert.equal(out.rows.length, 10);
  const co5 = out.outcomes.find((o) => o.code === "CO5");
  assert.equal(co5?.averagePercentage, null);
  assert.equal(co5?.assessedStudents, 0);
  assert.equal(co5?.distribution.no_evidence, 10);
  // Unit 3 quiz infers CO3; assignments are explicitly linked.
  const quiz = out.assessments.find((a) => a.id === `${ML}-assess-q3`);
  assert.equal(quiz?.inferredOutcomeId, `${ML}-co-3`);
  assert.deepEqual(quiz?.linkedOutcomeIds, []);
  const assignment = out.assessments.find((a) => a.id === `${ML}-assess-a1`);
  assert.deepEqual(assignment?.linkedOutcomeIds, [`${ML}-co-1`]);
  // Demo student seeded mix: CO1 mastered 90, CO3 developing 60.
  const demo = out.rows.find((row) => row.studentId === "demo-student");
  assert.equal(demo?.cells[`${ML}-co-1`].percentage, 90);
  assert.equal(demo?.cells[`${ML}-co-1`].level, "mastered");
  assert.equal(demo?.cells[`${ML}-co-3`].percentage, 60);
  assert.equal(demo?.cells[`${ML}-co-3`].level, "developing");
  assert.equal(demo?.cells[`${ML}-co-5`].percentage, null);
});

test("student outcomes: evidence detail matches mastery", () => {
  const out = demoResponse(`/student/outcomes?subjectId=${ML}`) as {
    subjects: Array<{
      outcomes: Array<{
        code: string;
        mastery: MasteryCell;
        evidence: Array<{ percentage: number; source: string }>;
      }>;
      overallPercentage: number | null;
    }>;
  };
  assert.equal(out.subjects.length, 1);
  const co1 = out.subjects[0].outcomes.find((o) => o.code === "CO1");
  assert.equal(co1?.mastery.percentage, 90);
  assert.equal(co1?.evidence.length, 1);
  assert.equal(co1?.evidence[0].source, "explicit");
  const co3 = out.subjects[0].outcomes.find((o) => o.code === "CO3");
  assert.equal(co3?.evidence[0].source, "unit");
  assert.ok(out.subjects[0].overallPercentage !== null);
});

test("linking an assessment to CO5 creates evidence; unlink removes it", () => {
  const created = post("/staff/outcomes/links", {
    courseOutcomeId: `${ML}-co-5`,
    assessmentType: "assignment",
    assessmentId: `${ML}-assess-a1`,
    weight: 2,
  }) as { success: boolean; link: { id: string; weight: number } };
  assert.equal(created.success, true);
  assert.equal(created.link.weight, 2);

  const after = demoResponse(
    `/staff/outcomes?subjectId=${ML}`
  ) as StaffOutcomes;
  const demo = after.rows.find((row) => row.studentId === "demo-student");
  assert.equal(demo?.cells[`${ML}-co-5`].percentage, 90);
  assert.equal(demo?.cells[`${ML}-co-5`].evidenceCount, 1);

  const removed = del(`/staff/outcomes/links/${created.link.id}`) as {
    success: boolean;
  };
  assert.equal(removed.success, true);
  const restored = demoResponse(
    `/staff/outcomes?subjectId=${ML}`
  ) as StaffOutcomes;
  const demoAfter = restored.rows.find(
    (row) => row.studentId === "demo-student"
  );
  assert.equal(demoAfter?.cells[`${ML}-co-5`].percentage, null);
});

/* Modules */

interface StaffModules {
  modules: Array<{
    id: string;
    title: string;
    status: string;
    position: number;
    eligibleStudents: number;
    averageCompletionPercentage: number;
    items: Array<{
      id: string;
      itemType: string;
      targetId: string;
      isRequired: boolean;
      completedStudents: number;
    }>;
  }>;
  availableItems: Array<{ targetId: string; itemType: string }>;
}

test("staff modules: seeded order, draft hidden from students, aggregates", () => {
  const out = demoResponse(`/staff/modules?subjectId=${ML}`) as StaffModules;
  assert.equal(out.modules.length, 3);
  assert.equal(out.modules[2].status, "draft");
  assert.ok(out.availableItems.length >= 7);
  for (const courseModule of out.modules) {
    assert.equal(courseModule.eligibleStudents, 10);
    assert.ok(courseModule.averageCompletionPercentage >= 0);
    assert.ok(courseModule.averageCompletionPercentage <= 100);
  }
  const student = demoResponse(`/student/modules?subjectId=${ML}`) as {
    modules: Array<{ status: string; progress: { total: number } }>;
    overall: { completed: number; total: number; percentage: number };
  };
  assert.equal(student.modules.length, 2);
  assert.ok(student.modules.every((m) => m.status === "published"));
  assert.ok(student.overall.total > 0);
  assert.ok(student.overall.completed <= student.overall.total);
});

test("module create/add-item/reorder/publish/delete flow", () => {
  const created = post("/staff/modules", {
    subjectId: ML,
    title: "Module 4 — Capstone",
    description: "Final project",
    status: "draft",
  }) as { success: boolean; module: { id: string; status: string } };
  assert.equal(created.success, true);
  const moduleId = created.module.id;

  const added = post(`/staff/modules/${moduleId}/items`, {
    itemType: "resource",
    targetId: `${ML}-res-notes`,
    title: null,
    isRequired: true,
  }) as { success: boolean; item: { id: string } };
  assert.equal(added.success, true);

  const duplicate = post(`/staff/modules/${moduleId}/items`, {
    itemType: "resource",
    targetId: `${ML}-res-notes`,
    title: null,
    isRequired: true,
  }) as { success: boolean };
  assert.equal(duplicate.success, false);

  const published = patch(`/staff/modules/${moduleId}`, {
    status: "published",
  }) as { success: boolean; module: { status: string } };
  assert.equal(published.module.status, "published");

  const student = demoResponse(`/student/modules?subjectId=${ML}`) as {
    modules: Array<{ id: string }>;
  };
  assert.ok(student.modules.some((m) => m.id === moduleId));

  const staff = demoResponse(`/staff/modules?subjectId=${ML}`) as StaffModules;
  const reversed = [...staff.modules.map((m) => m.id)].reverse();
  const reordered = post("/staff/modules/reorder", {
    subjectId: ML,
    orderedIds: reversed,
  }) as StaffModules;
  assert.deepEqual(
    reordered.modules.map((m) => m.id),
    reversed
  );
  // Restore original order for later tests.
  post("/staff/modules/reorder", {
    subjectId: ML,
    orderedIds: [...reversed].reverse(),
  });

  const removedItem = del(
    `/staff/modules/${moduleId}/items/${added.item.id}`
  ) as { success: boolean };
  assert.equal(removedItem.success, true);
  const removed = del(`/staff/modules/${moduleId}`) as { success: boolean };
  assert.equal(removed.success, true);
});

test("student resource tick updates progress; assignment tick is rejected", () => {
  const before = demoResponse(`/student/modules?subjectId=${ML}`) as {
    modules: Array<{
      items: Array<{
        id: string;
        itemType: string;
        completed: boolean;
        isRequired: boolean;
      }>;
    }>;
    overall: { completed: number };
  };
  const resource = before.modules
    .flatMap((m) => m.items)
    .find((item) => item.itemType === "resource" && item.isRequired && !item.completed);
  assert.ok(resource, "expected an incomplete required resource");

  const ticked = post(
    `/student/modules/items/${resource.id}/completion`,
    { completed: true }
  ) as { success: boolean; completed: boolean };
  assert.equal(ticked.success, true);
  const after = demoResponse(`/student/modules?subjectId=${ML}`) as {
    overall: { completed: number };
  };
  assert.equal(after.overall.completed, before.overall.completed + 1);

  // Restore.
  post(`/student/modules/items/${resource.id}/completion`, {
    completed: false,
  });

  const assignment = before.modules
    .flatMap((m) => m.items)
    .find((item) => item.itemType === "assignment");
  assert.ok(assignment);
  const rejected = post(
    `/student/modules/items/${assignment.id}/completion`,
    { completed: true }
  ) as { success: boolean; message: string };
  assert.equal(rejected.success, false);
  assert.match(rejected.message, /automatically/);
});

/* Inbox */

interface InboxList {
  threads: Array<{
    id: string;
    title: string;
    unreadCount: number;
    otherParty: { id: string; role: string };
  }>;
  unreadTotal: number;
}

test("inbox: seeded unread counts differ per role", () => {
  const student = demoResponse("/student/inbox") as InboxList;
  assert.ok(student.threads.length >= 2);
  assert.ok(student.unreadTotal >= 1);
  assert.ok(student.threads.every((t) => t.otherParty.role === "staff"));

  const staff = demoResponse("/staff/inbox") as InboxList;
  assert.ok(staff.threads.length >= 2);
  assert.ok(staff.unreadTotal >= 1);
  assert.ok(staff.threads.every((t) => t.otherParty.role === "student"));
});

test("inbox: open + mark read clears unread; reply appends", () => {
  const staff = demoResponse("/staff/inbox") as InboxList;
  const unreadThread = staff.threads.find((t) => t.unreadCount > 0);
  assert.ok(unreadThread);

  const detail = demoResponse(`/staff/inbox/${unreadThread.id}`) as {
    messages: Array<{ mine: boolean; body: string }>;
  };
  assert.ok(detail.messages.length >= 1);

  const marked = post(`/staff/inbox/${unreadThread.id}/read`, {}) as {
    success: boolean;
    markedRead: number;
  };
  assert.equal(marked.success, true);
  assert.ok(marked.markedRead >= 1);

  const after = demoResponse("/staff/inbox") as InboxList;
  assert.equal(
    after.threads.find((t) => t.id === unreadThread.id)?.unreadCount,
    0
  );

  const replied = post(`/staff/inbox/${unreadThread.id}/messages`, {
    body: "Thanks for your message — noted.",
  }) as { success: boolean; message: { mine: boolean; body: string } };
  assert.equal(replied.success, true);
  assert.equal(replied.message.mine, true);

  const detailAfter = demoResponse(`/staff/inbox/${unreadThread.id}`) as {
    messages: Array<{ body: string }>;
  };
  assert.equal(
    detailAfter.messages[detailAfter.messages.length - 1].body,
    "Thanks for your message — noted."
  );
});

test("inbox: student creates thread to faculty; contacts scoped", () => {
  const contacts = demoResponse(
    `/student/inbox/contacts?subjectId=${ML}`
  ) as { contacts: Array<{ id: string; role: string }> };
  assert.ok(contacts.contacts.length >= 1);
  assert.ok(contacts.contacts.every((c) => c.role === "staff"));

  const created = post("/student/inbox", {
    recipientId: contacts.contacts[0].id,
    subjectId: ML,
    title: "Question about Module 2",
    body: "Mam, is the Unit 4 quiz open this week?",
  }) as {
    success: boolean;
    thread: { id: string; otherParty: { role: string } };
    messages: Array<{ mine: boolean }>;
  };
  assert.equal(created.success, true);
  assert.equal(created.thread.otherParty.role, "staff");
  assert.equal(created.messages[0].mine, true);

  const staff = demoResponse("/staff/inbox") as InboxList;
  const seenByStaff = staff.threads.find((t) => t.id === created.thread.id);
  assert.ok(seenByStaff, "staff sees the new thread");
  assert.equal(seenByStaff.unreadCount, 1);
});
