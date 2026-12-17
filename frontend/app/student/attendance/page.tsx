"use client";

import { useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
} from "@/components/ClassAssignmentUI";
import {
  AttendanceBadge,
  LowAttendanceBadge,
  PercentRing,
} from "@/components/Phase2UI";
import { ApiError } from "@/lib/api";
import { formatDate } from "@/lib/format";
import { StudentAttendance, getStudentAttendance } from "@/lib/phase2Api";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentAttendancePage() {
  const [data, setData] = useState<StudentAttendance | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [refreshKey, setRefreshKey] = useState(0);

  useEffect(() => {
    let active = true;
    getStudentAttendance()
      .then((result) => {
        if (active) { setError(""); setData(result); }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : "Unable to load your attendance.");
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [refreshKey]);

  const lowSubjects = data?.subjects.filter((s) => s.total > 0 && s.percentage < 75) ?? [];

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Attendance" links={STUDENT_LINKS}>
        <PageHeading
          eyebrow="Student Workspace"
          title="My Attendance"
          description="Your attendance for every subject. Institutions usually require at least 75% — subjects below that are highlighted."
        />

        {loading ? (
          <p role="status" className="text-sm text-muted">Loading your attendance…</p>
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
        ) : !data || data.subjects.length === 0 ? (
          <EmptyState
            title="No attendance recorded yet"
            description="Once your faculty start marking attendance, your subject-wise percentage will appear here."
          />
        ) : (
          <>
            {lowSubjects.length > 0 && (
              <div
                role="alert"
                className="mb-5 rounded-lg border border-danger/30 bg-danger/5 px-5 py-4"
              >
                <p className="text-sm font-semibold text-danger">
                  Attendance below 75% in {lowSubjects.length}{" "}
                  {lowSubjects.length === 1 ? "subject" : "subjects"}
                </p>
                <p className="mt-1 text-sm text-foreground">
                  {lowSubjects
                    .map((s) => `${s.subjectCode} (${Math.round(s.percentage)}%)`)
                    .join(", ")}
                  . Please attend the upcoming classes regularly to stay eligible.
                </p>
              </div>
            )}

            <section className="relative mb-6 flex flex-wrap items-center gap-5 overflow-hidden rounded-lg border border-border bg-background p-5 sm:p-6">
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-accent"
              />
              <PercentRing
                percentage={data.overall.percentage}
                label={`Overall attendance ${Math.round(data.overall.percentage)} percent`}
              />
              <div className="min-w-0">
                <span className="section-label">Overall Attendance</span>
                <p className="mt-1 text-lg font-bold text-foreground">
                  {data.overall.present + data.overall.late} of {data.overall.total} classes attended
                </p>
                <p className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted">
                  <span>
                    Present{" "}
                    <span className="font-semibold text-success">{data.overall.present}</span>
                  </span>
                  <span>
                    Late{" "}
                    <span className="font-semibold text-warning">{data.overall.late}</span>
                  </span>
                  <span>
                    Absent{" "}
                    <span className="font-semibold text-danger">{data.overall.absent}</span>
                  </span>
                </p>
                {data.overall.percentage < 75 && data.overall.total > 0 && (
                  <p className="mt-2">
                    <LowAttendanceBadge />
                  </p>
                )}
              </div>
            </section>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
              {data.subjects.map((subject) => {
                const low = subject.total > 0 && subject.percentage < 75;
                return (
                  <article
                    key={subject.subjectId || subject.subjectCode}
                    className={`rounded-lg border bg-background p-5 ${low ? "border-danger/40" : "border-border"}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p
                          className="text-xs font-semibold uppercase tracking-wide text-accent-hover"
                          style={{ fontFamily: "var(--font-serif)" }}
                        >
                          {subject.subjectCode}
                        </p>
                        <h3 className="mt-1 truncate text-base font-semibold text-foreground">
                          {subject.subjectName}
                        </h3>
                      </div>
                      <PercentRing
                        percentage={subject.percentage}
                        size={64}
                        label={`${subject.subjectName} attendance ${Math.round(subject.percentage)} percent`}
                      />
                    </div>
                    <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted">
                      <span>
                        Present <span className="font-semibold text-success">{subject.present}</span>
                      </span>
                      <span>
                        Late <span className="font-semibold text-warning">{subject.late}</span>
                      </span>
                      <span>
                        Absent <span className="font-semibold text-danger">{subject.absent}</span>
                      </span>
                      <span>
                        Total <span className="font-semibold text-foreground">{subject.total}</span>
                      </span>
                      {low && <LowAttendanceBadge />}
                    </div>
                  </article>
                );
              })}
            </div>

            {data.history.length > 0 && (
              <section className="mt-8">
                <h3 className="mb-3 text-base font-semibold text-foreground">Recent history</h3>
                {data.history.length > 30 && (
                  <p className="mb-3 text-xs text-muted">
                    Showing the latest 30 of {data.history.length} entries.
                  </p>
                )}
                <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
                  {data.history.slice(0, 30).map((entry, index) => (
                    <li
                      key={`${entry.date}-${entry.subjectCode}-${index}`}
                      className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5"
                    >
                      <span className="w-28 shrink-0 text-sm font-medium text-foreground">
                        {formatDate(entry.date)}
                      </span>
                      <span className="min-w-0 flex-1 truncate text-sm text-muted">
                        {entry.subjectCode}
                        {entry.subjectName ? ` · ${entry.subjectName}` : ""}
                      </span>
                      <AttendanceBadge status={entry.status} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
