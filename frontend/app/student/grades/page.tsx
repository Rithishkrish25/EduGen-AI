"use client";

import { useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
} from "@/components/ClassAssignmentUI";
import { PercentRing } from "@/components/Phase2UI";
import { ApiError } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { StudentGrades, getStudentGrades } from "@/lib/phase2Api";
import { STUDENT_LINKS } from "@/lib/studentNav";

function formatMarks(value: number | null): string {
  if (value === null) return "Not graded";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export default function StudentGradesPage() {
  const [data, setData] = useState<StudentGrades | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    getStudentGrades()
      .then((result) => {
        if (active) { setError(""); setData(result); }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : "Unable to load your grades.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const gradedSubjects = data?.subjects.filter((s) => s.items.length > 0) ?? [];
  const hasGrades = data?.subjects.some((s) => s.items.length > 0) ?? false;

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Grades" links={STUDENT_LINKS}>
        <PageHeading
          eyebrow="Student Workspace"
          title="My Grades"
          description="Your marks for every graded assignment and quiz, subject by subject, with your overall percentage and GPA."
        />

        {loading ? (
          <p role="status" className="text-sm text-muted">Loading your grades…</p>
        ) : error ? (
          <div>
            <Notice kind="error">{error}</Notice>
            <button
              type="button"
              onClick={() => { setLoading(true); setRefreshKey((k) => k + 1); }}
              className="rounded-md border border-primary px-4 py-2 text-sm font-medium text-primary hover:bg-primary/5"
            >
              Retry
            </button>
          </div>
        ) : !data || !hasGrades ? (
          <EmptyState
            title="No grades yet"
            description="When your faculty grade an assignment or you complete a quiz, your marks will appear here."
          />
        ) : (
          <>
            <section className="relative mb-6 flex flex-wrap items-center gap-5 overflow-hidden rounded-lg border border-border bg-background p-5 sm:p-6">
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-accent"
              />
              <PercentRing
                percentage={data.overall.percentage ?? 0}
                label={`Overall grade ${Math.round(data.overall.percentage ?? 0)} percent`}
              />
              <div className="min-w-0">
                <span className="section-label">Overall Performance</span>
                <p className="mt-1 flex flex-wrap items-baseline gap-x-5 gap-y-1">
                  <span className="text-lg font-bold text-foreground">
                    {data.overall.percentage !== null
                      ? `${Math.round(data.overall.percentage)}% overall`
                      : "Overall pending"}
                  </span>
                  <span className="text-sm text-muted">
                    GPA{" "}
                    <span className="text-base font-bold text-accent-hover">
                      {data.overall.gpa !== null ? data.overall.gpa.toFixed(2) : "—"}
                    </span>
                    <span className="text-muted"> / 10</span>
                  </span>
                </p>
                <p className="mt-1 text-sm text-muted">
                  Across {gradedSubjects.length}{" "}
                  {gradedSubjects.length === 1 ? "subject" : "subjects"} with graded work.
                </p>
              </div>
            </section>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {gradedSubjects.map((subject) => (
                  <article
                    key={subject.subjectId || subject.subjectCode}
                    className="overflow-hidden rounded-lg border border-border bg-background"
                  >
                    <header className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
                      <div className="min-w-0">
                        <p
                          className="text-xs font-semibold uppercase tracking-wide text-accent-hover"
                          style={{ fontFamily: "var(--font-serif)" }}
                        >
                          {subject.subjectCode}
                        </p>
                        <h3 className="mt-0.5 truncate text-base font-semibold text-foreground">
                          {subject.subjectName}
                        </h3>
                        <p className="mt-1 text-xs text-muted">
                          Total{" "}
                          <span className="font-semibold text-foreground">
                            {formatMarks(subject.total)} / {subject.maxTotal}
                          </span>
                        </p>
                      </div>
                      {subject.percentage !== null && (
                        <PercentRing
                          percentage={subject.percentage}
                          size={64}
                          label={`${subject.subjectName} grade ${Math.round(subject.percentage)} percent`}
                        />
                      )}
                    </header>
                    <ul className="divide-y divide-border">
                      {subject.items.map((item) => (
                        <li key={item.id} className="flex items-center gap-3 px-5 py-3">
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground">{item.title}</p>
                            <p className="text-xs capitalize text-muted">
                              {item.type.replace(/_/g, " ")}
                              {item.gradedAt ? ` · Graded ${formatDate(item.gradedAt)}` : ""}
                            </p>
                          </div>
                          <p className="shrink-0 text-sm tabular-nums">
                            {item.marks === null ? (
                              <span className="text-xs font-medium text-muted">Not graded</span>
                            ) : (
                              <>
                                <span className="font-bold text-foreground">{formatMarks(item.marks)}</span>
                                <span className="text-muted"> / {item.maxMarks}</span>
                              </>
                            )}
                          </p>
                        </li>
                      ))}
                    </ul>
                  </article>
                ))}
            </div>
          </>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
