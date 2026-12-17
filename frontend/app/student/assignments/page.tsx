"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  DeadlinePill,
  EmptyState,
  Notice,
  PageHeading,
  StudentStateBadge,
  useNow,
} from "@/components/ClassAssignmentUI";
import { ApiError } from "@/lib/api";
import {
  ALLOWED_TYPE_SHORT,
  ClassAssignment,
  StudentAssignmentState,
  listStudentClassAssignments,
  studentAssignmentState,
} from "@/lib/classAssignmentApi";
import { formatDateTime } from "@/lib/format";
import { STUDENT_LINKS } from "@/lib/studentNav";

type Filter = "all" | "todo" | "submitted" | "graded" | "missing";

const FILTERS: Array<[Filter, string]> = [
  ["all", "All assignments"],
  ["todo", "To do"],
  ["submitted", "Submitted"],
  ["graded", "Graded"],
  ["missing", "Missing"],
];

function matchesFilter(state: StudentAssignmentState, filter: Filter): boolean {
  if (filter === "all") return true;
  if (filter === "submitted") return state === "submitted" || state === "late";
  return state === filter;
}

export default function StudentAssignmentsPage() {
  const now = useNow();
  const [assignments, setAssignments] = useState<ClassAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    let active = true;
    listStudentClassAssignments()
      .then((data) => {
        if (active) setAssignments(data.assignments);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load your assignments."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const visible = useMemo(
    () =>
      assignments
        .filter((a) => matchesFilter(studentAssignmentState(a, now), filter))
        .sort((a, b) => {
          const aDone = a.mySubmission ? 1 : 0;
          const bDone = b.mySubmission ? 1 : 0;
          if (aDone !== bDone) return aDone - bDone;
          return new Date(a.deadline).getTime() - new Date(b.deadline).getTime();
        }),
    [assignments, filter, now]
  );

  const todoCount = assignments.filter(
    (a) => studentAssignmentState(a, now) === "todo"
  ).length;

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Class Assignments" links={STUDENT_LINKS}>
        <PageHeading
          eyebrow="Student Learning Portal"
          title="Class Assignments"
          description={
            todoCount > 0
              ? `You have ${todoCount} assignment${todoCount === 1 ? "" : "s"} still to submit. Open one to upload your work.`
              : "Work set by your faculty, your submissions, and your grades — all in one place."
          }
        />

        {error && <Notice kind="error">{error}</Notice>}

        <div className="mb-5 flex flex-wrap gap-2">
          {FILTERS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setFilter(value)}
              aria-pressed={filter === value}
              className={`rounded-full border px-3.5 py-1.5 text-sm font-medium ${
                filter === value
                  ? "border-primary bg-primary text-primary-foreground"
                  : "border-border bg-background text-muted hover:border-primary/40 hover:text-foreground"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading your assignments…</p>
        ) : visible.length === 0 ? (
          <EmptyState
            title={
              assignments.length === 0
                ? "No assignments yet"
                : "Nothing in this list"
            }
            description={
              assignments.length === 0
                ? "When your faculty publish an assignment for your subjects, it will appear here."
                : "Try another filter to see the rest of your assignments."
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((assignment) => (
              <Link
                key={assignment.id}
                href={`/student/assignments/${assignment.id}`}
                className="group relative flex flex-col overflow-hidden rounded-lg border border-border bg-background p-5 transition-colors hover:border-primary/40"
              >
                <span
                  aria-hidden="true"
                  className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-accent"
                />
                <div className="flex items-start justify-between gap-2">
                  <p
                    className="text-xs font-semibold uppercase tracking-wide text-accent-hover"
                    style={{ fontFamily: "var(--font-serif)" }}
                  >
                    {assignment.subjectCode || "Subject"}
                  </p>
                  <StudentStateBadge assignment={assignment} now={now} />
                </div>
                <h3 className="mt-1.5 text-base font-semibold leading-snug text-foreground group-hover:text-primary">
                  {assignment.title}
                </h3>
                <p className="mt-0.5 text-xs text-muted">
                  {assignment.subjectName}
                </p>

                <div className="mt-4 flex flex-wrap items-center gap-2">
                  <DeadlinePill deadline={assignment.deadline} now={now} />
                  <span className="text-xs text-muted">
                    {formatDateTime(assignment.deadline)}
                  </span>
                </div>

                <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted">
                  <span>
                    Max marks{" "}
                    <span className="font-semibold text-foreground">
                      {assignment.maxMarks}
                    </span>
                  </span>
                  <span>
                    Upload{" "}
                    <span className="font-semibold text-foreground">
                      {assignment.allowedTypes
                        .map((t) => ALLOWED_TYPE_SHORT[t])
                        .join(" · ")}
                    </span>
                  </span>
                  {assignment.mySubmission?.marks !== null &&
                    assignment.mySubmission?.marks !== undefined && (
                      <span className="font-semibold text-success">
                        You scored {assignment.mySubmission.marks}/
                        {assignment.maxMarks}
                      </span>
                    )}
                </div>
              </Link>
            ))}
          </div>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
