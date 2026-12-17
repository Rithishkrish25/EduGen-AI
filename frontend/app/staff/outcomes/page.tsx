"use client";

import { FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
  inputClass,
  labelClass,
  primaryBtnClass,
} from "@/components/ClassAssignmentUI";
import {
  MasteryHeatCell,
  MasteryLegend,
} from "@/components/CanvasExtraUI";
import {
  SubjectOption,
  SubjectSelect,
  toSubjectOptions,
} from "@/components/Phase2UI";
import { ApiError, listMySubjects } from "@/lib/api";
import {
  StaffOutcomes,
  createOutcomeLink,
  deleteOutcomeLink,
  getStaffOutcomes,
} from "@/lib/canvasExtraApi";
import { STAFF_LINKS } from "@/lib/staffNav";

export default function StaffOutcomesPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [subjectId, setSubjectId] = useState("");
  const [data, setData] = useState<StaffOutcomes | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  const [linkAssessmentKey, setLinkAssessmentKey] = useState("");
  const [linkOutcomeId, setLinkOutcomeId] = useState("");
  const [linkWeight, setLinkWeight] = useState("1");

  useEffect(() => {
    let active = true;
    listMySubjects()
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
    const result = await getStaffOutcomes(id);
    setData(result);
    setLinkAssessmentKey((current) =>
      result.assessments.some((a) => `${a.type}:${a.id}` === current)
        ? current
        : result.assessments[0]
          ? `${result.assessments[0].type}:${result.assessments[0].id}`
          : ""
    );
    setLinkOutcomeId((current) =>
      result.outcomes.some((o) => o.id === current)
        ? current
        : result.outcomes[0]?.id ?? ""
    );
  }, []);

  useEffect(() => {
    if (!subjectId) return;
    let active = true;
    getStaffOutcomes(subjectId)
      .then((result) => {
        if (!active) return;
        setData(result);
        setLinkAssessmentKey((current) =>
          result.assessments.some((a) => `${a.type}:${a.id}` === current)
            ? current
            : result.assessments[0]
              ? `${result.assessments[0].type}:${result.assessments[0].id}`
              : ""
        );
        setLinkOutcomeId((current) =>
          result.outcomes.some((o) => o.id === current)
            ? current
            : result.outcomes[0]?.id ?? ""
        );
      })
      .catch((err) => {
        if (active) {
          setData(null);
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load outcome mastery."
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

  const visibleRows = useMemo(() => {
    const rows = data?.rows ?? [];
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(
      (row) =>
        row.studentName.toLowerCase().includes(query) ||
        (row.registerNumber ?? "").toLowerCase().includes(query)
    );
  }, [data, search]);

  async function handleLink(event: FormEvent) {
    event.preventDefault();
    if (!data || !linkAssessmentKey || !linkOutcomeId) return;
    const [assessmentType, assessmentId] = linkAssessmentKey.split(":");
    const weight = Number(linkWeight);
    if (!Number.isFinite(weight) || weight <= 0 || weight > 10) {
      setError("Weight must be greater than 0 and at most 10.");
      return;
    }
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await createOutcomeLink({
        courseOutcomeId: linkOutcomeId,
        assessmentType: assessmentType as "assignment" | "quiz",
        assessmentId,
        weight,
      });
      await load(subjectId);
      setNotice("Assessment aligned to the outcome. Mastery updated.");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to align the assessment."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlink(linkId: string) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await deleteOutcomeLink(linkId);
      await load(subjectId);
      setNotice("Alignment removed. Mastery updated.");
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to remove the alignment."
      );
    } finally {
      setBusy(false);
    }
  }

  const outcomeCode = (id: string) =>
    data?.outcomes.find((o) => o.id === id)?.code ?? "CO";

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Learning Outcomes" links={STAFF_LINKS}>
        <PageHeading
          eyebrow="Faculty Workspace"
          title="Learning Outcomes & Mastery"
          description="Course-outcome mastery per student from graded assignments and quiz attempts. Align assessments to COs below — quizzes also infer CO from their unit until you align them explicitly."
        />

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        <div className="mb-5 grid grid-cols-1 gap-4 rounded-lg border border-border bg-background p-5 sm:grid-cols-2">
          <SubjectSelect
            id="outcomes-subject"
            subjects={subjects}
            value={subjectId}
            onChange={(value) => {
              setLoading(true);
              setError("");
              setNotice("");
              setSubjectId(value);
            }}
          />
          <div>
            <label htmlFor="outcomes-search" className={labelClass}>
              Search students
            </label>
            <input
              id="outcomes-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or register number…"
              className={inputClass}
            />
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading outcome mastery…</p>
        ) : subjects.length === 0 ? (
          <EmptyState
            title="No subjects assigned"
            description="Outcome mastery appears once a subject is assigned to you by the administrator."
          />
        ) : !data || data.outcomes.length === 0 ? (
          <EmptyState
            title="No course outcomes yet"
            description="Add CO1–CO5 for this subject from My Subjects, then align assignments and quizzes here."
          />
        ) : (
          <>
            <section className="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
              {data.outcomes.map((outcome) => (
                <article
                  key={outcome.id}
                  className="relative overflow-hidden rounded-lg border border-border bg-background p-4"
                >
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-accent"
                  />
                  <p
                    className="text-xs font-bold uppercase tracking-wide text-accent-hover"
                    style={{ fontFamily: "var(--font-serif)" }}
                  >
                    {outcome.code}
                  </p>
                  <p className="mt-1 line-clamp-2 min-h-10 text-xs text-muted">
                    {outcome.description}
                  </p>
                  <p className="mt-2 text-2xl font-bold tabular-nums text-foreground">
                    {outcome.averagePercentage !== null
                      ? `${Math.round(outcome.averagePercentage)}%`
                      : "—"}
                    <span className="ml-2 text-xs font-medium text-muted">
                      class average
                    </span>
                  </p>
                  <p className="mt-1 text-xs text-muted">
                    {outcome.assessedStudents} of {data.rows.length} students
                    assessed · {outcome.distribution.mastered} mastered ·{" "}
                    {outcome.distribution.beginning} beginning
                  </p>
                </article>
              ))}
            </section>

            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-base font-semibold text-foreground">
                Mastery heatmap
              </h3>
              <MasteryLegend />
            </div>

            {visibleRows.length === 0 ? (
              <EmptyState
                title="No matching students"
                description="Try a different name or register number."
              />
            ) : (
              <div className="overflow-x-auto rounded-lg border border-border bg-background">
                <table className="min-w-full border-collapse text-sm">
                  <thead>
                    <tr className="border-b border-border bg-surface-muted/70 text-left">
                      <th
                        scope="col"
                        className="sticky left-0 z-10 min-w-44 bg-surface-muted px-4 py-3 font-semibold text-foreground"
                      >
                        Student
                      </th>
                      {data.outcomes.map((outcome) => (
                        <th
                          key={outcome.id}
                          scope="col"
                          className="min-w-24 px-3 py-3 text-center font-semibold text-foreground"
                        >
                          {outcome.code}
                          <span className="block text-xs font-normal text-muted">
                            avg{" "}
                            {outcome.averagePercentage !== null
                              ? `${Math.round(outcome.averagePercentage)}%`
                              : "—"}
                          </span>
                        </th>
                      ))}
                      <th
                        scope="col"
                        className="min-w-24 px-3 py-3 text-center font-semibold text-foreground"
                      >
                        Overall
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {visibleRows.map((row) => (
                      <tr key={row.studentId} className="hover:bg-surface-muted/50">
                        <th
                          scope="row"
                          className="sticky left-0 z-10 bg-background px-4 py-3 text-left font-medium text-foreground"
                        >
                          <span className="block max-w-52 truncate">
                            {row.studentName}
                          </span>
                          {row.registerNumber && (
                            <span className="block text-xs font-normal text-muted">
                              {row.registerNumber}
                            </span>
                          )}
                        </th>
                        {data.outcomes.map((outcome) => (
                          <td key={outcome.id} className="px-3 py-2.5 text-center">
                            <MasteryHeatCell cell={row.cells[outcome.id]} />
                          </td>
                        ))}
                        <td className="px-3 py-3 text-center font-bold tabular-nums text-foreground">
                          {row.overallPercentage !== null
                            ? `${Math.round(row.overallPercentage)}%`
                            : "—"}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <section className="mt-6 rounded-lg border border-border bg-background p-5">
              <h3 className="text-base font-semibold text-foreground">
                Align assessments to outcomes
              </h3>
              <p className="mt-1 max-w-3xl text-sm text-muted">
                Each aligned assessment contributes its own percentage,
                weighted as set here, to that CO&apos;s mastery. An explicit
                alignment replaces the unit-based inference for quizzes.
              </p>

              {data.assessments.length === 0 ? (
                <p className="mt-4 text-sm text-muted">
                  Publish a class assignment or quiz for this subject first —
                  it will appear here for alignment.
                </p>
              ) : (
                <>
                  <form
                    onSubmit={handleLink}
                    className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_8rem_auto] md:items-end"
                  >
                    <div>
                      <label htmlFor="link-assessment" className={labelClass}>
                        Assessment
                      </label>
                      <select
                        id="link-assessment"
                        value={linkAssessmentKey}
                        onChange={(event) => setLinkAssessmentKey(event.target.value)}
                        className={inputClass}
                      >
                        {data.assessments.map((assessment) => (
                          <option
                            key={`${assessment.type}:${assessment.id}`}
                            value={`${assessment.type}:${assessment.id}`}
                          >
                            {assessment.title} ({assessment.type} · /
                            {assessment.maxMarks})
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="link-outcome" className={labelClass}>
                        Course outcome
                      </label>
                      <select
                        id="link-outcome"
                        value={linkOutcomeId}
                        onChange={(event) => setLinkOutcomeId(event.target.value)}
                        className={inputClass}
                      >
                        {data.outcomes.map((outcome) => (
                          <option key={outcome.id} value={outcome.id}>
                            {outcome.code}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="link-weight" className={labelClass}>
                        Weight
                      </label>
                      <input
                        id="link-weight"
                        type="number"
                        min="0.1"
                        max="10"
                        step="0.1"
                        value={linkWeight}
                        onChange={(event) => setLinkWeight(event.target.value)}
                        className={inputClass}
                      />
                    </div>
                    <button type="submit" disabled={busy} className={primaryBtnClass}>
                      {busy ? "Saving…" : "Align"}
                    </button>
                  </form>

                  <ul className="mt-5 divide-y divide-border">
                    {data.assessments.map((assessment) => {
                      const explicit = data.links.filter(
                        (link) =>
                          link.assessmentId === assessment.id &&
                          link.assessmentType === assessment.type
                      );
                      return (
                        <li
                          key={`${assessment.type}:${assessment.id}`}
                          className="flex flex-wrap items-center gap-2 py-3"
                        >
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-sm font-medium text-foreground">
                              {assessment.title}
                            </span>
                            <span className="block text-xs capitalize text-muted">
                              {assessment.type}
                              {assessment.unitNumber
                                ? ` · Unit ${assessment.unitNumber}`
                                : ""}{" "}
                              · {assessment.status}
                            </span>
                          </span>
                          {explicit.length === 0 &&
                            assessment.inferredOutcomeId && (
                              <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent-hover">
                                {outcomeCode(assessment.inferredOutcomeId)}{" "}
                                (from unit)
                              </span>
                            )}
                          {explicit.length === 0 &&
                            !assessment.inferredOutcomeId && (
                              <span className="text-xs text-muted">
                                Not aligned — not counted yet
                              </span>
                            )}
                          {explicit.map((link) => (
                            <span
                              key={link.id}
                              className="inline-flex items-center gap-1.5 rounded-full border border-primary/30 bg-primary/5 py-0.5 pl-2.5 pr-1 text-xs font-semibold text-primary"
                            >
                              {outcomeCode(link.courseOutcomeId)} · w
                              {link.weight}
                              <button
                                type="button"
                                disabled={busy}
                                onClick={() => void handleUnlink(link.id)}
                                aria-label={`Remove ${outcomeCode(link.courseOutcomeId)} alignment from ${assessment.title}`}
                                className="flex h-5 w-5 items-center justify-center rounded-full text-primary hover:bg-primary/10 disabled:opacity-50"
                              >
                                ×
                              </button>
                            </span>
                          ))}
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>
          </>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
