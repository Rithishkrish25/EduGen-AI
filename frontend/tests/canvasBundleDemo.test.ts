import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { demoResponse } from "../lib/demo.ts";
// @ts-expect-error .ts extension required by Node type-stripping ESM resolution
import { buildMonthGrid, dayKey, groupEventsByDay, sortAgenda } from "../lib/calendar.ts";

/**
 * Canvas bundle demo-mode contract tests: announcements, submission
 * comments, possible-duplicate flags, bulk-download manifest, calendar
 * events and the deadline-reminder notification — all served by
 * demoResponse() with in-memory stores.
 *
 * Note on reminder *due logic*: the frontend cannot import the backend's
 * pure reminder helper, so that logic is unit-tested by the backend
 * worker. Here we only assert the demo reminder notification exists and
 * behaves (unread -> mark read) in Demo Mode.
 *
 * Tests in this file share the module-level demo stores and run in order:
 * seed-state assertions come before the mutating flows.
 */

interface Announcement {
  id: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  staffId: string;
  staffName: string;
  title: string;
  message: string;
  isPinned: boolean;
  status: "draft" | "published";
  publishedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isRead: boolean;
}

interface Comment {
  id: string;
  assignmentId: string;
  studentId: string;
  authorId: string;
  authorRole: "student" | "staff";
  authorName: string;
  body: string;
  createdAt: string;
}

interface CalendarEvent {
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

function post(path: string, body: Record<string, unknown>) {
  return demoResponse(path, { method: "POST", body: JSON.stringify(body) });
}

function patch(path: string, body: Record<string, unknown>) {
  return demoResponse(path, { method: "PATCH", body: JSON.stringify(body) });
}

/* ---------------- Announcements: seed state ---------------- */

test("student announcements: published only, pinned first, 2 unread seeds", () => {
  const out = demoResponse("/student/announcements") as {
    announcements: Announcement[];
    unreadCount: number;
  };
  assert.ok(out.announcements.length >= 4 && out.announcements.length <= 5);
  assert.ok(out.announcements.every((a) => a.status === "published"));
  assert.equal(out.announcements[0].isPinned, true, "pinned announcement first");
  assert.equal(out.announcements.filter((a) => a.isPinned).length, 1);
  assert.equal(out.announcements.filter((a) => !a.isRead).length, 2);
  assert.equal(out.unreadCount, 2);
  // Pinned-first ordering holds for the whole list, then newest first.
  const rest = out.announcements.slice(1);
  for (let i = 1; i < rest.length; i++) {
    assert.ok(
      Date.parse(rest[i - 1].publishedAt ?? "") >= Date.parse(rest[i].publishedAt ?? ""),
      "unpinned announcements newest-first"
    );
  }
  for (const a of out.announcements) {
    assert.ok(a.subjectCode && a.subjectName && a.staffName);
    assert.ok(a.publishedAt && Date.parse(a.publishedAt) <= Date.now());
  }
  // Spread across demo subjects.
  assert.ok(new Set(out.announcements.map((a) => a.subjectId)).size >= 3);
});

test("staff announcements include the seeded draft; student list hides it", () => {
  const staff = demoResponse("/staff/announcements") as { announcements: Announcement[] };
  const draft = staff.announcements.find((a) => a.status === "draft");
  assert.ok(draft, "staff sees a draft announcement");
  assert.equal(draft.publishedAt, null);
  const student = demoResponse("/student/announcements") as { announcements: Announcement[] };
  assert.ok(!student.announcements.some((a) => a.id === draft.id));
});

/* ---------------- Duplicate detection ---------------- */

test("ML roster: exactly one duplicate pair flagged, demo student clean", () => {
  const detail = demoResponse("/staff/class-assignments/demo-ca-ml-report") as {
    assignment: { mySubmission: { possibleDuplicate: boolean } | null };
    roster: {
      studentId: string;
      studentName: string;
      fileName: string | null;
      fileSize: number | null;
      fileHash: string | null;
      commentCount: number;
      possibleDuplicate: boolean;
      submission: { possibleDuplicate: boolean } | null;
    }[];
  };
  const flagged = detail.roster.filter((r) => r.possibleDuplicate);
  assert.equal(flagged.length, 2, "one pair flagged");
  assert.equal(flagged[0].fileName, flagged[1].fileName);
  assert.equal(flagged[0].fileSize, flagged[1].fileSize);
  assert.equal(flagged[0].fileHash, flagged[1].fileHash);
  assert.ok(flagged.every((r) => r.submission?.possibleDuplicate === true));
  assert.ok(!flagged.some((r) => r.studentId === "demo-student"));
  assert.equal(detail.assignment.mySubmission?.possibleDuplicate, false);
  // Everyone else false, and comment counts present on every row.
  for (const row of detail.roster) {
    assert.equal(typeof row.commentCount, "number");
    if (!flagged.includes(row)) assert.equal(row.possibleDuplicate, false);
  }
  const me = detail.roster.find((r) => r.studentId === "demo-student");
  assert.ok((me?.commentCount ?? 0) >= 2, "seeded thread counted on roster");

  // No false positives on another assignment.
  const dv = demoResponse("/staff/class-assignments/demo-ca-dv-dashboard") as {
    roster: { possibleDuplicate: boolean }[];
  };
  assert.ok(dv.roster.every((r) => r.possibleDuplicate === false));
});

/* ---------------- Bulk download manifest ---------------- */

test("download-all returns a labelled DEMO manifest of submissions", () => {
  const out = demoResponse(
    "/staff/class-assignments/demo-ca-ml-report/submissions/download-all"
  ) as { filename: string; content: string };
  assert.match(out.filename, /-submissions-demo-manifest\.txt$/);
  assert.match(out.content, /DEMO MANIFEST/);
  assert.match(out.content, /Deep Learning Mini-Project Report/);
  assert.match(out.content, /Aarav Sharma \(DEMO-2026-001\)/);
  assert.match(out.content, /DeepLearning_MiniProject_Report_final\.pdf/);
  assert.match(out.content, /POSSIBLE DUPLICATE/);
  assert.match(out.content, /KB — submitted /);
  assert.match(out.content, /Not submitted:/);

  // Late flag shows on the closed DBMS assignment (one late submission).
  const dbms = demoResponse(
    "/staff/class-assignments/demo-ca-dbms-er/submissions/download-all"
  ) as { filename: string; content: string };
  assert.match(dbms.content, /LATE/);
  assert.match(dbms.content, /graded 17\/20/);
});

/* ---------------- Calendar ---------------- */

test("student + staff calendars: all event types, sorted, role hrefs", () => {
  const student = demoResponse("/student/calendar") as { events: CalendarEvent[] };
  const staff = demoResponse("/staff/calendar") as { events: CalendarEvent[] };
  for (const events of [student.events, staff.events]) {
    assert.ok(events.length >= 8);
    assert.deepEqual(
      [...new Set(events.map((e) => e.type))].sort(),
      ["assignment", "online_class", "quiz"]
    );
    for (let i = 1; i < events.length; i++) {
      assert.ok(
        Date.parse(events[i - 1].startAt) <= Date.parse(events[i].startAt),
        "events sorted by startAt"
      );
    }
    for (const e of events) {
      assert.ok(e.id && e.title && e.subjectCode && e.subjectName && e.status);
      assert.ok(!Number.isNaN(Date.parse(e.startAt)));
      assert.ok(Date.parse(e.endAt) >= Date.parse(e.startAt));
    }
    // Some past, some future (relative seeding).
    assert.ok(events.some((e) => Date.parse(e.startAt) < Date.now()));
    assert.ok(events.some((e) => Date.parse(e.startAt) > Date.now()));
  }
  const studentAssignment = student.events.find((e) => e.type === "assignment");
  assert.match(studentAssignment?.href ?? "", /^\/student\/assignments\//);
  const staffAssignment = staff.events.find((e) => e.type === "assignment");
  assert.match(staffAssignment?.href ?? "", /^\/staff\/class-assignments\//);
  assert.equal(
    student.events.find((e) => e.type === "online_class")?.href,
    "/student/online-classes"
  );
  assert.equal(staff.events.find((e) => e.type === "quiz")?.href, "/staff/quizzes");

  // Assignment event start matches the assignment deadline.
  const list = demoResponse("/student/class-assignments") as {
    assignments: { id: string; deadline: string }[];
  };
  const dv = list.assignments.find((a) => a.id === "demo-ca-dv-dashboard");
  const dvEvent = student.events.find((e) => e.id === "calendar-assignment-demo-ca-dv-dashboard");
  assert.equal(dvEvent?.startAt, dv?.deadline);
});

test("calendar grouping: groupEventsByDay + buildMonthGrid over demo events", () => {
  const { events } = demoResponse("/student/calendar") as { events: CalendarEvent[] };
  const grouped = groupEventsByDay(events);
  const groupedCount = [...grouped.values()].reduce((sum, rows) => sum + rows.length, 0);
  assert.equal(groupedCount, events.length, "every event lands in exactly one day");
  for (const [key, rows] of grouped) {
    assert.match(key, /^\d{4}-\d{2}-\d{2}$/);
    for (const e of rows) assert.equal(dayKey(e.startAt), key);
    assert.deepEqual(rows, sortAgenda(rows), "each day agenda-sorted");
  }
  // sortAgenda does not mutate its input.
  const shuffled = [...events].reverse();
  const sorted = sortAgenda(shuffled);
  assert.equal(shuffled[0].id, events[events.length - 1].id);
  assert.equal(sorted[0].id, events[0].id);

  // Month grid: 42 Sunday-first cells; demo events for this month appear.
  const now = new Date();
  const grid = buildMonthGrid(now.getFullYear(), now.getMonth(), now);
  assert.equal(grid.length, 42);
  assert.equal(grid[0].date.getDay(), 0, "grid starts on Sunday");
  assert.equal(grid.filter((c) => c.isToday).length, 1);
  const inMonth = grid.filter((c) => c.inMonth);
  assert.ok(inMonth.length >= 28 && inMonth.length <= 31);
  const gridKeys = new Set(grid.map((c) => c.key));
  assert.ok(
    events.some((e) => gridKeys.has(dayKey(e.startAt))),
    "at least one demo event falls inside the current month grid"
  );
});

/* ---------------- Reminder notification ---------------- */

test("demo notifications include the deadline-reminder sample; mark-read works", () => {
  const out = demoResponse("/notifications") as {
    notifications: { id: string; type: string; title: string; body: string; link: string | null; isRead: boolean }[];
    unreadCount: number;
  };
  const reminder = out.notifications.find((n) => /due in 24 hours/i.test(n.title));
  assert.ok(reminder, "deadline reminder seeded");
  assert.match(reminder.body, /Data Visualization Dashboard/);
  assert.equal(reminder.link, "/student/assignments/demo-ca-dv-dashboard");
  assert.equal(reminder.isRead, false);
  assert.equal(out.unreadCount, out.notifications.filter((n) => !n.isRead).length);

  demoResponse(`/notifications/${reminder.id}/read`, { method: "PATCH" });
  const after = demoResponse("/notifications") as typeof out;
  assert.equal(after.notifications.find((n) => n.id === reminder.id)?.isRead, true);
  assert.equal(after.unreadCount, out.unreadCount - 1);
});

/* ---------------- Announcements: mark-read + staff CRUD ---------------- */

test("student mark-read is reflected in the list and unread count", () => {
  const before = demoResponse("/student/announcements") as {
    announcements: Announcement[];
    unreadCount: number;
  };
  const unread = before.announcements.find((a) => !a.isRead);
  assert.ok(unread);
  const marked = post(`/student/announcements/${unread.id}/read`, {}) as {
    announcement: Announcement;
  };
  assert.equal(marked.announcement.isRead, true);
  const after = demoResponse("/student/announcements") as typeof before;
  assert.equal(after.announcements.find((a) => a.id === unread.id)?.isRead, true);
  assert.equal(after.unreadCount, before.unreadCount - 1);
});

test("staff announcement create / pin / publish / delete reflected everywhere", () => {
  const created = post("/staff/announcements", {
    subjectId: "demo-sub-dv",
    title: "Extra practice session this Friday",
    message: "Optional doubt-clearing session for the dashboard assignment. (Demo)",
    isPinned: false,
    status: "draft",
  }) as { announcement: Announcement };
  const id = created.announcement.id;
  assert.equal(created.announcement.status, "draft");
  assert.equal(created.announcement.subjectCode, "AD3301");

  // Draft: visible to staff, hidden from students.
  const staffList = demoResponse("/staff/announcements") as { announcements: Announcement[] };
  assert.ok(staffList.announcements.some((a) => a.id === id));
  const studentList = demoResponse("/student/announcements") as { announcements: Announcement[] };
  assert.ok(!studentList.announcements.some((a) => a.id === id));

  // Publish + pin via PATCH: now first for students, with publishedAt set.
  const patched = patch(`/staff/announcements/${id}`, {
    status: "published",
    isPinned: true,
    title: "Extra practice session this Friday (updated)",
  }) as { announcement: Announcement };
  assert.equal(patched.announcement.status, "published");
  assert.equal(patched.announcement.isPinned, true);
  assert.ok(patched.announcement.publishedAt);
  const afterPublish = demoResponse("/student/announcements") as { announcements: Announcement[] };
  assert.equal(afterPublish.announcements[0].id, id, "newly pinned sorts first");
  assert.match(afterPublish.announcements[0].title, /updated/);

  // Unpin, then delete: gone from both lists.
  patch(`/staff/announcements/${id}`, { isPinned: false });
  demoResponse(`/staff/announcements/${id}`, { method: "DELETE" });
  const staffAfter = demoResponse("/staff/announcements") as { announcements: Announcement[] };
  const studentAfter = demoResponse("/student/announcements") as { announcements: Announcement[] };
  assert.ok(!staffAfter.announcements.some((a) => a.id === id));
  assert.ok(!studentAfter.announcements.some((a) => a.id === id));
});

/* ---------------- Comments flow ---------------- */

test("comment thread: seeded ML thread, student post, staff reply shared", () => {
  const seed = demoResponse("/student/class-assignments/demo-ca-ml-report/comments") as {
    comments: Comment[];
  };
  assert.equal(seed.comments.length, 2);
  assert.equal(seed.comments[0].authorRole, "student");
  assert.equal(seed.comments[1].authorRole, "staff");
  assert.ok(seed.comments.every((c) => c.studentId === "demo-student"));

  // Student posts a follow-up.
  const posted = post("/student/class-assignments/demo-ca-ml-report/comments", {
    body: "Thank you ma'am, I will add both confusion matrices. (Demo)",
  }) as { comment: Comment; comments: Comment[] };
  assert.equal(posted.comment.authorRole, "student");
  assert.equal(posted.comment.authorName, "Aarav Sharma");
  assert.equal(posted.comments.length, 3);

  // Staff sees the same thread for the demo student and replies.
  const staffView = demoResponse(
    "/staff/class-assignments/demo-ca-ml-report/students/demo-student/comments"
  ) as { comments: Comment[] };
  assert.equal(staffView.comments.length, 3);
  assert.equal(staffView.comments[2].id, posted.comment.id);
  const reply = post(
    "/staff/class-assignments/demo-ca-ml-report/students/demo-student/comments",
    { body: "Good. Submit the updated report before the deadline. (Demo)" }
  ) as { comment: Comment };
  assert.equal(reply.comment.authorRole, "staff");
  assert.equal(reply.comment.authorName, "Dr. Meera Nair");

  // Staff reply is visible in the student thread; roster count updated.
  const studentAfter = demoResponse(
    "/student/class-assignments/demo-ca-ml-report/comments"
  ) as { comments: Comment[] };
  assert.equal(studentAfter.comments.length, 4);
  assert.equal(studentAfter.comments[3].id, reply.comment.id);
  const detail = demoResponse("/staff/class-assignments/demo-ca-ml-report") as {
    roster: { studentId: string; commentCount: number }[];
  };
  assert.equal(
    detail.roster.find((r) => r.studentId === "demo-student")?.commentCount,
    4
  );

  // Another student's thread is separate (seeded staff comment only).
  const priya = demoResponse(
    "/staff/class-assignments/demo-ca-ml-report/students/demo-student-2/comments"
  ) as { comments: Comment[] };
  assert.equal(priya.comments.length, 1);
  assert.equal(priya.comments[0].studentId, "demo-student-2");
});
