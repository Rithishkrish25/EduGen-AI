"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
} from "@/components/ClassAssignmentUI";
import {
  ModuleItemIcon,
  ProgressBar,
  itemTypeLabel,
} from "@/components/CanvasExtraUI";
import {
  SubjectOption,
  SubjectSelect,
  toSubjectOptions,
} from "@/components/Phase2UI";
import { ApiError, listStudentSubjects } from "@/lib/api";
import {
  StudentModules,
  listStudentModules,
  moduleItemHref,
  setModuleItemCompletion,
} from "@/lib/canvasExtraApi";
import { formatDate } from "@/lib/format";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentModulesPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [subjectId, setSubjectId] = useState("");
  const [data, setData] = useState<StudentModules | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [busyId, setBusyId] = useState("");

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

  const load = useCallback(async (id: string) => {
    setData(await listStudentModules(id));
  }, []);

  useEffect(() => {
    if (!subjectId) return;
    let active = true;
    listStudentModules(subjectId)
      .then((result) => {
        if (active) setData(result);
      })
      .catch((err) => {
        if (active) {
          setData(null);
          setError(
            err instanceof ApiError ? err.message : "Unable to load modules."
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

  async function toggleResource(itemId: string, completed: boolean) {
    setBusyId(itemId);
    setError("");
    try {
      await setModuleItemCompletion(itemId, completed);
      await load(subjectId);
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to update your progress."
      );
    } finally {
      setBusyId("");
    }
  }

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Course Modules" links={STUDENT_LINKS}>
        <PageHeading
          eyebrow="Student Workspace"
          title="Course Modules"
          description="Your subject organised in teaching order. Tick resources when you finish them — assignments and quizzes complete automatically when you submit."
        />

        {error && <Notice kind="error">{error}</Notice>}

        <div className="mb-5 max-w-md rounded-lg border border-border bg-background p-5">
          <SubjectSelect
            id="student-modules-subject"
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
          <p className="text-sm text-muted">Loading modules…</p>
        ) : subjects.length === 0 ? (
          <EmptyState
            title="No subjects yet"
            description="Modules appear once subjects are available for your semester."
          />
        ) : !data || data.modules.length === 0 ? (
          <EmptyState
            title="No published modules yet"
            description="Your faculty have not published modules for this subject yet. Check Resources and Class Assignments meanwhile."
          />
        ) : (
          <>
            <section className="relative mb-6 overflow-hidden rounded-lg border border-border bg-background p-5 sm:p-6">
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-accent"
              />
              <div className="flex flex-wrap items-end justify-between gap-4">
                <div className="min-w-56 flex-1">
                  <span className="section-label">
                    {data.subject.code} — {data.subject.name}
                  </span>
                  <p className="mt-1 text-2xl font-bold tabular-nums text-foreground">
                    {Math.round(data.overall.percentage)}% complete
                  </p>
                  <p className="mt-1 text-sm text-muted">
                    {data.overall.completed} of {data.overall.total} required
                    items finished across {data.modules.length} module
                    {data.modules.length === 1 ? "" : "s"}.
                  </p>
                </div>
                <div className="w-56">
                  <ProgressBar
                    percentage={data.overall.percentage}
                    label={`Overall module progress ${data.overall.percentage} percent`}
                  />
                </div>
              </div>
            </section>

            <div className="space-y-5">
              {data.modules.map((module, moduleIndex) => (
                <section
                  key={module.id}
                  className="overflow-hidden rounded-lg border border-border bg-background"
                >
                  <header className="border-b border-border bg-surface-muted/50 px-5 py-4">
                    <p
                      className="text-xs font-bold uppercase tracking-wide text-accent-hover"
                      style={{ fontFamily: "var(--font-serif)" }}
                    >
                      Module {moduleIndex + 1}
                    </p>
                    <div className="mt-1 flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <h3 className="text-base font-semibold text-foreground">
                          {module.title}
                        </h3>
                        {module.description && (
                          <p className="mt-0.5 max-w-2xl text-sm text-muted">
                            {module.description}
                          </p>
                        )}
                      </div>
                      <p className="shrink-0 text-sm font-semibold tabular-nums text-foreground">
                        {module.progress.completed}/{module.progress.total}{" "}
                        <span className="font-normal text-muted">
                          required · {Math.round(module.progress.percentage)}%
                        </span>
                      </p>
                    </div>
                    <div className="mt-3 max-w-md">
                      <ProgressBar
                        percentage={module.progress.percentage}
                        label={`${module.title} progress ${module.progress.percentage} percent`}
                      />
                    </div>
                  </header>

                  {module.items.length === 0 ? (
                    <p className="px-5 py-4 text-sm text-muted">
                      No items in this module yet.
                    </p>
                  ) : (
                    <ul className="divide-y divide-border">
                      {module.items.map((item) => (
                        <li
                          key={item.id}
                          className="flex flex-wrap items-center gap-3 px-5 py-3.5"
                        >
                          <ModuleItemIcon itemType={item.itemType} />
                          <div className="min-w-0 flex-1">
                            <Link
                              href={moduleItemHref("student", item)}
                              className="block truncate text-sm font-semibold text-foreground hover:text-primary hover:underline"
                            >
                              {item.title}
                            </Link>
                            <p className="mt-0.5 flex flex-wrap gap-x-3 text-xs text-muted">
                              <span>
                                {itemTypeLabel(item.itemType)}
                                {item.detail ? ` · ${item.detail}` : ""}
                              </span>
                              {!item.isRequired && <span>Optional</span>}
                              {item.dueAt && (
                                <span>Due {formatDate(item.dueAt)}</span>
                              )}
                              {item.completed && (
                                <span className="font-semibold text-success">
                                  {item.completionSource === "submission"
                                    ? "Submitted"
                                    : item.completionSource === "attempt"
                                      ? "Attempt submitted"
                                      : "Completed"}
                                </span>
                              )}
                            </p>
                          </div>
                          {item.itemType === "resource" ? (
                            <label className="flex shrink-0 cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                              <input
                                type="checkbox"
                                checked={item.completed}
                                disabled={busyId === item.id}
                                onChange={(event) =>
                                  void toggleResource(
                                    item.id,
                                    event.target.checked
                                  )
                                }
                                className="h-5 w-5 accent-[var(--primary)]"
                              />
                              Done
                            </label>
                          ) : (
                            <span
                              aria-hidden="true"
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border text-sm font-bold ${
                                item.completed
                                  ? "border-success/40 bg-success/10 text-success"
                                  : "border-border bg-surface-muted text-muted"
                              }`}
                              title={
                                item.completed
                                  ? "Completed automatically"
                                  : "Completes automatically when you submit"
                              }
                            >
                              {item.completed ? "✓" : "·"}
                            </span>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              ))}
            </div>
          </>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
