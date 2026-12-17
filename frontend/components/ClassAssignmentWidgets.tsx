"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import {
  DeadlinePill,
  StudentStateBadge,
  SubmissionProgress,
  useNow,
} from "@/components/ClassAssignmentUI";
import {
  ClassAssignment,
  isPastDeadline,
  listStaffClassAssignments,
  listStudentClassAssignments,
} from "@/lib/classAssignmentApi";
import { formatDateTime } from "@/lib/format";

/**
 * Dashboard widgets for Class Assignments. Each fetches independently and
 * renders nothing on error/empty, so the dashboards can never break because
 * of this feature.
 */

export function StudentUpcomingDeadlines() {
  const now = useNow();
  const [upcoming, setUpcoming] = useState<ClassAssignment[]>([]);

  useEffect(() => {
    let active = true;
    listStudentClassAssignments()
      .then((data) => {
        if (!active) return;
        const open = data.assignments
          .filter((a) => a.status === "published" && !a.mySubmission)
          .sort(
            (a, b) =>
              new Date(a.deadline).getTime() - new Date(b.deadline).getTime()
          )
          .slice(0, 3);
        setUpcoming(open);
      })
      .catch(() => {
        if (active) setUpcoming([]);
      });
    return () => {
      active = false;
    };
  }, []);

  if (upcoming.length === 0) return null;

  return (
    <div className="mt-6 rounded-lg border border-border bg-background p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          Upcoming Assignment Deadlines
        </h2>
        <Link
          href="/student/assignments"
          className="shrink-0 text-sm font-medium text-primary hover:underline"
        >
          View all →
        </Link>
      </div>
      <ul className="flex flex-col gap-2">
        {upcoming.map((assignment) => (
          <li key={assignment.id}>
            <Link
              href={`/student/assignments/${assignment.id}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-md border border-border px-3 py-2.5 text-sm transition-colors hover:border-primary/30"
            >
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-foreground">
                  {assignment.title}
                </span>
                <span className="block text-xs text-muted">
                  {assignment.subjectCode} · {formatDateTime(assignment.deadline)}
                </span>
              </span>
              <DeadlinePill deadline={assignment.deadline} now={now} />
              <StudentStateBadge assignment={assignment} now={now} />
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StaffSubmissionsSummary() {
  const [assignments, setAssignments] = useState<ClassAssignment[]>([]);

  useEffect(() => {
    let active = true;
    listStaffClassAssignments()
      .then((data) => {
        if (active) setAssignments(data.assignments);
      })
      .catch(() => {
        if (active) setAssignments([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const published = assignments.filter((a) => a.status === "published");
  if (published.length === 0) return null;

  const submitted = published.reduce(
    (sum, a) => sum + (a.submittedCount ?? 0),
    0
  );
  const total = published.reduce((sum, a) => sum + (a.totalStudents ?? 0), 0);
  const nextDeadline = published
    .filter((a) => !isPastDeadline(a.deadline))
    .sort(
      (a, b) => new Date(a.deadline).getTime() - new Date(b.deadline).getTime()
    )[0];

  return (
    <div className="mt-6 rounded-lg border border-border bg-background p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-foreground">
          Class Assignment Submissions
        </h2>
        <Link
          href="/staff/class-assignments"
          className="shrink-0 text-sm font-medium text-primary hover:underline"
        >
          View all →
        </Link>
      </div>
      <p className="mb-3 text-sm text-muted">
        {published.length} published assignment{published.length === 1 ? "" : "s"}
        {nextDeadline && (
          <>
            {" · next deadline: "}
            <Link
              href={`/staff/class-assignments/${nextDeadline.id}`}
              className="font-medium text-foreground hover:text-primary hover:underline"
            >
              {nextDeadline.title}
            </Link>{" "}
            ({formatDateTime(nextDeadline.deadline)})
          </>
        )}
      </p>
      <SubmissionProgress submitted={submitted} total={total} />
    </div>
  );
}
