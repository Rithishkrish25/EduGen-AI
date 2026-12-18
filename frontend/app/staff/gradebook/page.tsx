"use client";

import { useEffect, useMemo, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import {
  CardField,
  CardFields,
  MobileCard,
  MobileCardHeader,
  MobileCardList,
} from "@/components/MobileCards";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
  inputClass,
  labelClass,
} from "@/components/ClassAssignmentUI";
import { SubjectOption, SubjectSelect, toSubjectOptions } from "@/components/Phase2UI";
import { ApiError, listMySubjects } from "@/lib/api";
import { StaffGradebook, getStaffGradebook } from "@/lib/phase2Api";
import { STAFF_LINKS } from "@/lib/staffNav";

function PercentageBadge({ percentage }: { percentage: number | null }) {
  if (percentage === null) return <span className="text-muted">—</span>;
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
        percentage >= 75
          ? "border-success/30 bg-success/10 text-success"
          : percentage >= 50
            ? "border-accent/40 bg-accent/10 text-accent-hover"
            : "border-danger/30 bg-danger/10 text-danger"
      }`}
    >
      {Math.round(percentage)}%
    </span>
  );
}

function formatMarks(value: number | null): string {
  if (value === null) return "—";
  return Number.isInteger(value) ? String(value) : value.toFixed(1);
}

export default function StaffGradebookPage() {
  const [subjects, setSubjects] = useState<SubjectOption[]>([]);
  const [subjectId, setSubjectId] = useState("");
  const [gradebook, setGradebook] = useState<StaffGradebook | null>(null);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    listMySubjects()
      .then((data) => {
        if (!active) return;
        const options = toSubjectOptions(data.subjects);
        setSubjects(options);
        if (options.length > 0) setSubjectId((current) => current || options[0].id);
        else setLoading(false);
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof ApiError ? err.message : "Unable to load your subjects.");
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
    getStaffGradebook(subjectId)
      .then((data) => {
        if (active) setGradebook(data);
      })
      .catch((err) => {
        if (active) {
          setGradebook(null);
          setError(err instanceof ApiError ? err.message : "Unable to load the gradebook.");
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
    const rows = gradebook?.rows ?? [];
    const query = search.trim().toLowerCase();
    if (!query) return rows;
    return rows.filter(
      (row) =>
        row.studentName.toLowerCase().includes(query) ||
        (row.registerNumber ?? "").toLowerCase().includes(query)
    );
  }, [gradebook, search]);

  const columnAverages = useMemo(() => {
    const averages: Record<string, number | null> = {};
    for (const column of gradebook?.columns ?? []) {
      const values = (gradebook?.rows ?? [])
        .map((row) => row.scores[column.id])
        .filter((value): value is number => value !== null && value !== undefined);
      averages[column.id] = values.length
        ? Math.round((values.reduce((sum, v) => sum + v, 0) / values.length) * 10) / 10
        : null;
    }
    return averages;
  }, [gradebook]);

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Gradebook" links={STAFF_LINKS}>
        <PageHeading
          eyebrow="Faculty Workspace"
          title="Gradebook"
          description="Every graded assessment for the subject in one grid — assignments and quizzes, with totals, percentages and the class average."
        />

        {error && <Notice kind="error">{error}</Notice>}

        <div className="mb-5 grid grid-cols-1 gap-4 rounded-lg border border-border bg-background p-5 sm:grid-cols-3">
          <SubjectSelect
            id="gradebook-subject"
            subjects={subjects}
            value={subjectId}
            onChange={(value) => {
              setLoading(true);
              setError("");
              setSubjectId(value);
            }}
          />
          <div>
            <label htmlFor="gradebook-search" className={labelClass}>
              Search students
            </label>
            <input
              id="gradebook-search"
              type="search"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Name or register number…"
              className={inputClass}
            />
          </div>
          <div className="flex items-end">
            <p className="text-sm text-muted">
              Class average{" "}
              <span className="text-base font-bold text-foreground">
                {gradebook?.classAverage !== null && gradebook?.classAverage !== undefined
                  ? `${Math.round(gradebook.classAverage)}%`
                  : "—"}
              </span>
              {gradebook && (
                <span className="block text-xs">
                  {gradebook.rows.length} students · {gradebook.columns.length} assessments
                </span>
              )}
            </p>
          </div>
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading gradebook…</p>
        ) : subjects.length === 0 ? (
          <EmptyState
            title="No subjects assigned"
            description="The gradebook appears once a subject is assigned to you by the administrator."
          />
        ) : !gradebook || gradebook.columns.length === 0 ? (
          <EmptyState
            title="No graded assessments yet"
            description="Grade a class assignment or publish a quiz for this subject and the marks will appear here automatically."
          />
        ) : visibleRows.length === 0 ? (
          <EmptyState title="No matching students" description="Try a different name or register number." />
        ) : (
          <>
          <div className="hidden overflow-x-auto rounded-lg border border-border bg-background md:block">
            <table className="min-w-full border-collapse text-sm">
              <thead>
                <tr className="border-b border-border bg-surface-muted/70 text-left">
                  <th
                    scope="col"
                    className="sticky left-0 z-10 min-w-44 bg-surface-muted px-4 py-3 font-semibold text-foreground"
                  >
                    Student
                  </th>
                  {gradebook.columns.map((column) => (
                    <th key={column.id} scope="col" className="min-w-28 px-3 py-3 text-center">
                      <span className="block font-semibold leading-snug text-foreground">{column.title}</span>
                      <span className="block text-xs font-normal capitalize text-muted">
                        {column.type.replace(/_/g, " ")} · /{column.maxMarks}
                      </span>
                    </th>
                  ))}
                  <th scope="col" className="min-w-24 px-3 py-3 text-center font-semibold text-foreground">
                    Total
                  </th>
                  <th scope="col" className="min-w-20 px-3 py-3 text-center font-semibold text-foreground">
                    %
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
                      <span className="block max-w-52 truncate">{row.studentName}</span>
                      {row.registerNumber && (
                        <span className="block text-xs font-normal text-muted">{row.registerNumber}</span>
                      )}
                    </th>
                    {gradebook.columns.map((column) => (
                      <td key={column.id} className="px-3 py-3 text-center tabular-nums text-foreground">
                        {formatMarks(row.scores[column.id] ?? null)}
                      </td>
                    ))}
                    <td className="px-3 py-3 text-center font-semibold tabular-nums text-foreground">
                      {formatMarks(row.total)}
                      <span className="font-normal text-muted"> / {row.maxTotal}</span>
                    </td>
                    <td className="px-3 py-3 text-center">
                      <PercentageBadge percentage={row.percentage} />
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-border bg-surface-muted/70">
                  <th
                    scope="row"
                    className="sticky left-0 z-10 bg-surface-muted px-4 py-3 text-left font-semibold text-foreground"
                  >
                    Class average
                  </th>
                  {gradebook.columns.map((column) => (
                    <td key={column.id} className="px-3 py-3 text-center font-medium tabular-nums text-foreground">
                      {formatMarks(columnAverages[column.id])}
                    </td>
                  ))}
                  <td className="px-3 py-3 text-center font-semibold tabular-nums text-foreground">
                    {gradebook.classAverage !== null ? `${Math.round(gradebook.classAverage)}%` : "—"}
                  </td>
                  <td className="px-3 py-3" />
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Mobile: one stacked card per student (no side-scroll) */}
          <MobileCardList>
            {visibleRows.map((row) => (
              <MobileCard key={row.studentId}>
                <MobileCardHeader
                  title={row.studentName}
                  badge={<PercentageBadge percentage={row.percentage} />}
                />
                {row.registerNumber && (
                  <p className="mt-0.5 text-xs text-muted">{row.registerNumber}</p>
                )}
                <CardFields>
                  {gradebook.columns.map((column) => (
                    <CardField
                      key={column.id}
                      label={`${column.title} (/${column.maxMarks})`}
                    >
                      <span className="tabular-nums">
                        {formatMarks(row.scores[column.id] ?? null)}
                      </span>
                    </CardField>
                  ))}
                  <CardField label="Total">
                    <span className="font-semibold tabular-nums">
                      {formatMarks(row.total)}
                      <span className="font-normal text-muted">
                        {" "}
                        / {row.maxTotal}
                      </span>
                    </span>
                  </CardField>
                </CardFields>
              </MobileCard>
            ))}
            <MobileCard tone="muted">
              <MobileCardHeader
                title="Class average"
                badge={
                  <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent-hover">
                    {gradebook.classAverage !== null
                      ? `${Math.round(gradebook.classAverage)}%`
                      : "—"}
                  </span>
                }
              />
              <CardFields>
                {gradebook.columns.map((column) => (
                  <CardField
                    key={column.id}
                    label={`${column.title} (/${column.maxMarks})`}
                  >
                    <span className="tabular-nums">
                      {formatMarks(columnAverages[column.id])}
                    </span>
                  </CardField>
                ))}
              </CardFields>
            </MobileCard>
          </MobileCardList>
          </>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
