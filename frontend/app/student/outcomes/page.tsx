"use client";

import { useEffect, useMemo, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
} from "@/components/ClassAssignmentUI";
import {
  MasteryBadge,
  MasteryLegend,
  ProgressBar,
} from "@/components/CanvasExtraUI";
import {
  SubjectOption,
  SubjectSelect,
  toSubjectOptions,
} from "@/components/Phase2UI";
import { ApiError, listStudentSubjects } from "@/lib/api";
import {
  StudentOutcomeSubject,
  getStudentOutcomes,
} from "@/lib/canvasExtraApi";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentOutcomesPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [subjectId, setSubjectId] = useState("");
  const [data, setData] = useState<StudentOutcomeSubject | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listStudentSubjects()
      .then((result) => {
        if (!active) return;
        const options = toSubjectOptions(result.subjects);
        setSubjects(options);
        if (options.length > 0) {
          setSubjectId((current) => current || options[0].id);
        } else {
          setLoading(false);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Unable to load your subjects."
          );
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!subjectId) return;
    let active = true;
    getStudentOutcomes(subjectId)
      .then((result) => {
        if (active) setData(result.subjects[0] ?? null);
      })
      .catch((err) => {
        if (active) {
          setData(null);
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load your outcome mastery."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [subjectId]);

  const weakest = useMemo(() => {
    const assessed = (data?.outcomes ?? []).filter(
      (outcome) => outcome.mastery.percentage !== null
    );
    if (assessed.length === 0) return null;
    return [...assessed].sort(
      (a, b) =>
        (a.mastery.percentage ?? 0) - (b.mastery.percentage ?? 0)
    )[0];
  }, [data]);

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Learning Outcomes" links={STUDENT_LINKS}>
        <PageHeading
          eyebrow="Student Workspace"
          title="My Learning Outcomes"
          description="How well you have mastered each course outcome, from your graded assignments and quiz attempts aligned by your faculty."
        />

        {error && <Notice kind="error">{error}</Notice>}

        <div className="mb-5 max-w-md rounded-lg border border-border bg-background p-5">
          <SubjectSelect
            id="student-outcomes-subject"
            subjects={subjects}
            value={subjectId}
            onChange={(value) => {
              setLoading(true);
              setError("");
              setSubjectId(value);
            }}
          />
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading your mastery…</p>
        ) : subjects.length === 0 ? (
          <EmptyState
            title="No subjects yet"
            description="Your course outcomes appear once subjects are available for your semester."
          />
        ) : !data || data.outcomes.length === 0 ? (
          <EmptyState
            title="No course outcomes yet"
            description="Faculty have not added course outcomes for this subject yet."
          />
        ) : (
          <>
            <section className="relative mb-6 overflow-hidden rounded-lg border border-border bg-background p-5 sm:p-6">
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-accent"
              />
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div>
                  <span className="section-label">
                    {data.subject.code} — {data.subject.name}
                  </span>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
                    {data.overallPercentage !== null
                      ? `${Math.round(data.overallPercentage)}% overall mastery`
                      : "Mastery pending"}
                  </p>
                  <p className="mt-1 max-w-xl text-sm text-muted">
                    {weakest
                      ? `Focus next on ${weakest.code} (${Math.round(weakest.mastery.percentage ?? 0)}%) — revise its module items and try the related quiz again.`
                      : "Complete a graded assignment or quiz and your mastery will appear here."}
                  </p>
                </div>
                <MasteryLegend />
              </div>
            </section>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              {data.outcomes.map((outcome) => (
                <article
                  key={outcome.id}
                  className="overflow-hidden rounded-lg border border-border bg-background"
                >
                  <header className="border-b border-border px-5 py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p
                          className="text-xs font-bold uppercase tracking-wide text-accent-hover"
                          style={{ fontFamily: "var(--font-serif)" }}
                        >
                          {outcome.code}
                        </p>
                        <p className="mt-0.5 text-sm text-muted">
                          {outcome.description}
                        </p>
                      </div>
                      <MasteryBadge level={outcome.mastery.level} />
                    </div>
                    <div className="mt-3 flex items-center gap-3">
                      <div className="flex-1">
                        <ProgressBar
                          percentage={outcome.mastery.percentage ?? 0}
                          label={`${outcome.code} mastery ${outcome.mastery.percentage ?? 0} percent`}
                        />
                      </div>
                      <span className="shrink-0 text-lg font-bold tabular-nums text-foreground">
                        {outcome.mastery.percentage !== null
                          ? `${Math.round(outcome.mastery.percentage)}%`
                          : "—"}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-muted">
                      {outcome.mastery.evidenceCount > 0
                        ? `${outcome.mastery.earned}/${outcome.mastery.possible} marks across ${outcome.mastery.evidenceCount} assessment${outcome.mastery.evidenceCount === 1 ? "" : "s"}`
                        : "No graded evidence aligned to this outcome yet."}
                    </p>
                  </header>
                  {outcome.evidence.length > 0 && (
                    <ul className="divide-y divide-border">
                      {outcome.evidence.map((evidence) => (
                        <li
                          key={`${evidence.type}:${evidence.assessmentId}`}
                          className="flex items-center gap-3 px-5 py-3"
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate text-sm font-medium text-foreground">
                              {evidence.title}
                            </p>
                            <p className="text-xs capitalize text-muted">
                              {evidence.type}
                              {evidence.source === "unit"
                                ? " · aligned by unit"
                                : ""}
                              {evidence.weight !== 1
                                ? ` · weight ${evidence.weight}`
                                : ""}
                            </p>
                          </div>
                          <p className="shrink-0 text-sm tabular-nums">
                            <span className="font-bold text-foreground">
                              {evidence.earned}
                            </span>
                            <span className="text-muted">
                              {" "}
                              / {evidence.possible} ·{" "}
                              {Math.round(evidence.percentage)}%
                            </span>
                          </p>
                        </li>
                      ))}
                    </ul>
                  )}
                </article>
              ))}
            </div>
          </>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
