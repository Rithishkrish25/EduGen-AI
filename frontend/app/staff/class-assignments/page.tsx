"use client";

import Link from "next/link";
import { FormEvent, useEffect, useMemo, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  AssignmentStatusBadge,
  DeadlinePill,
  EmptyState,
  Notice,
  PageHeading,
  SubmissionProgress,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
  useNow,
} from "@/components/ClassAssignmentUI";
import { ApiError, Subject, listMySubjects } from "@/lib/api";
import {
  ALLOWED_TYPE_LABELS,
  ALLOWED_TYPE_SHORT,
  AllowedFileType,
  ClassAssignment,
  ClassAssignmentStatus,
  RubricCriterion,
  createStaffClassAssignment,
  sumRubricPoints,
  listStaffClassAssignments,
} from "@/lib/classAssignmentApi";
import { formatDateTime } from "@/lib/format";
import { STAFF_LINKS } from "@/lib/staffNav";

const TYPE_OPTIONS: AllowedFileType[] = ["pdf", "ppt", "image"];
type StatusFilter = "all" | ClassAssignmentStatus;

export default function StaffClassAssignmentsPage() {
  const now = useNow();
  const [assignments, setAssignments] = useState<ClassAssignment[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<StatusFilter>("all");
  const [search, setSearch] = useState("");
  const [showForm, setShowForm] = useState(false);

  // Create form state
  const [subjectId, setSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [instructions, setInstructions] = useState("");
  const [deadline, setDeadline] = useState("");
  const [maxMarks, setMaxMarks] = useState("10");
  const [allowedTypes, setAllowedTypes] = useState<AllowedFileType[]>(["pdf"]);
  const [allowLate, setAllowLate] = useState(false);
  const [formError, setFormError] = useState("");
  const [useRubric, setUseRubric] = useState(false);
  const [rubricRows, setRubricRows] = useState<Array<{ criterion: string; points: string }>>([
    { criterion: "", points: "" },
  ]);
  const [saving, setSaving] = useState<"draft" | "published" | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([listStaffClassAssignments(), listMySubjects()])
      .then(([assignmentsData, subjectsData]) => {
        if (!active) return;
        setAssignments(assignmentsData.assignments);
        setSubjects(subjectsData.subjects);
        if (subjectsData.subjects.length > 0) {
          setSubjectId((current) => current || subjectsData.subjects[0].id);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load class assignments."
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

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return assignments
      .filter((a) => filter === "all" || a.status === filter)
      .filter(
        (a) =>
          !query ||
          a.title.toLowerCase().includes(query) ||
          a.subjectCode.toLowerCase().includes(query) ||
          a.subjectName.toLowerCase().includes(query)
      )
      .sort(
        (a, b) =>
          new Date(a.deadline).getTime() - new Date(b.deadline).getTime()
      );
  }, [assignments, filter, search]);

  function toggleType(type: AllowedFileType) {
    setAllowedTypes((current) =>
      current.includes(type)
        ? current.filter((t) => t !== type)
        : [...current, type]
    );
  }

  async function handleCreate(
    event: FormEvent,
    status: "draft" | "published"
  ) {
    event.preventDefault();
    setFormError("");
    setNotice("");

    const marks = Number(maxMarks);
    if (!subjectId) return setFormError("Please select a subject.");
    if (!title.trim()) return setFormError("Please enter an assignment title.");
    if (!deadline) return setFormError("Please set a deadline.");
    if (Number.isNaN(new Date(deadline).getTime()))
      return setFormError("Please enter a valid deadline.");
    if (!Number.isFinite(marks) || marks <= 0)
      return setFormError("Maximum marks must be greater than zero.");
    if (allowedTypes.length === 0)
      return setFormError("Select at least one allowed file type.");

    let rubric: RubricCriterion[] | undefined;
    if (useRubric) {
      rubric = rubricRows
        .map((row) => ({ criterion: row.criterion.trim(), points: Number(row.points) }))
        .filter((row) => row.criterion || row.points);
      if (rubric.length === 0)
        return setFormError("Add at least one rubric criterion, or turn the rubric off.");
      if (rubric.some((row) => !row.criterion))
        return setFormError("Every rubric criterion needs a name.");
      if (rubric.some((row) => !Number.isFinite(row.points) || row.points <= 0))
        return setFormError("Every rubric criterion needs points greater than zero.");
      if (Math.abs(sumRubricPoints(rubric) - marks) > 0.001)
        return setFormError(
          `Rubric points must add up to the maximum marks (${marks}). They currently add up to ${sumRubricPoints(rubric)}.`
        );
    }

    setSaving(status);
    try {
      const { assignment } = await createStaffClassAssignment({
        subjectId,
        title: title.trim(),
        instructions: instructions.trim(),
        deadline: new Date(deadline).toISOString(),
        maxMarks: marks,
        allowedTypes,
        allowLate,
        status,
        ...(rubric ? { rubric } : {}),
      });
      // Fill subject labels locally if the response omitted them.
      const subject = subjects.find((s) => s.id === subjectId);
      const created: ClassAssignment = {
        ...assignment,
        subjectCode: assignment.subjectCode || subject?.subject_code || "",
        subjectName: assignment.subjectName || subject?.subject_name || "",
        status: assignment.status || status,
      };
      setAssignments((current) => [created, ...current]);
      setTitle("");
      setInstructions("");
      setDeadline("");
      setMaxMarks("10");
      setAllowedTypes(["pdf"]);
      setAllowLate(false);
      setUseRubric(false);
      setRubricRows([{ criterion: "", points: "" }]);
      setShowForm(false);
      setNotice(
        status === "published"
          ? `“${created.title}” is published. Students can now submit their work.`
          : `“${created.title}” was saved as a draft. Publish it when you are ready.`
      );
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Unable to create the assignment. Please try again."
      );
    } finally {
      setSaving(null);
    }
  }

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Class Assignments" links={STAFF_LINKS}>
        <PageHeading
          eyebrow="Faculty Workspace"
          title="Class Assignments"
          description="Set work for your classes, collect PDF, presentation or image submissions, and grade them in one place."
          action={
            <button
              type="button"
              onClick={() => setShowForm((open) => !open)}
              className={primaryBtnClass}
              aria-expanded={showForm}
            >
              {showForm ? "Close form" : "+ Create assignment"}
            </button>
          }
        />

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        {showForm && (
          <form
            onSubmit={(event) => handleCreate(event, "published")}
            className="mb-8 rounded-lg border border-border bg-background p-5 sm:p-6"
          >
            <span className="section-label">New Assignment</span>
            <h3 className="mt-1 text-base font-semibold text-foreground">
              Create a class assignment
            </h3>

            {formError && (
              <div className="mt-4">
                <Notice kind="error">{formError}</Notice>
              </div>
            )}

            <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="ca-subject" className={labelClass}>
                  Subject
                </label>
                <select
                  id="ca-subject"
                  value={subjectId}
                  onChange={(e) => setSubjectId(e.target.value)}
                  className={inputClass}
                  required
                >
                  {subjects.length === 0 && (
                    <option value="">No subjects assigned to you</option>
                  )}
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.subject_code} — {subject.subject_name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="ca-title" className={labelClass}>
                  Title
                </label>
                <input
                  id="ca-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Unit 2 — Design document"
                  className={inputClass}
                  required
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="ca-instructions" className={labelClass}>
                  Instructions
                </label>
                <textarea
                  id="ca-instructions"
                  value={instructions}
                  onChange={(e) => setInstructions(e.target.value)}
                  placeholder="What should students do? Mention format, page limit and any file naming rule."
                  rows={4}
                  className={inputClass}
                />
              </div>
              <div>
                <label htmlFor="ca-deadline" className={labelClass}>
                  Deadline
                </label>
                <input
                  id="ca-deadline"
                  type="datetime-local"
                  value={deadline}
                  onChange={(e) => setDeadline(e.target.value)}
                  className={inputClass}
                  required
                />
              </div>
              <div>
                <label htmlFor="ca-marks" className={labelClass}>
                  Maximum marks
                </label>
                <input
                  id="ca-marks"
                  type="number"
                  min={1}
                  step="0.5"
                  value={maxMarks}
                  onChange={(e) => setMaxMarks(e.target.value)}
                  className={inputClass}
                  required
                />
              </div>
              <fieldset>
                <legend className={labelClass}>Allowed file types</legend>
                <div className="flex flex-wrap gap-2">
                  {TYPE_OPTIONS.map((type) => (
                    <label
                      key={type}
                      className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm ${
                        allowedTypes.includes(type)
                          ? "border-primary/50 bg-primary/5 font-medium text-foreground"
                          : "border-border text-muted"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={allowedTypes.includes(type)}
                        onChange={() => toggleType(type)}
                        className="h-4 w-4 accent-[#0b2545]"
                      />
                      {ALLOWED_TYPE_LABELS[type]}
                    </label>
                  ))}
                </div>
                <p className="mt-1.5 text-xs text-muted">
                  Students may upload one file, up to 20 MB.
                </p>
              </fieldset>
              <div className="flex items-end pb-1">
                <label className="flex cursor-pointer items-center gap-3 text-sm text-foreground">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={allowLate}
                    aria-label="Allow late submissions"
                    onClick={() => setAllowLate((value) => !value)}
                    className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                      allowLate ? "bg-primary" : "bg-border-strong"
                    }`}
                  >
                    <span
                      className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                        allowLate ? "left-[22px]" : "left-0.5"
                      }`}
                    />
                  </button>
                  <span>
                    Allow late submissions
                    <span className="block text-xs text-muted">
                      Late work is accepted and marked “Late”.
                    </span>
                  </span>
                </label>
              </div>
            </div>


            <fieldset className="mt-6 rounded-md border border-border bg-surface-muted/50 p-4">
              <legend className="sr-only">Grading rubric (optional)</legend>
              <label className="flex cursor-pointer items-center gap-3 text-sm text-foreground">
                <button
                  type="button"
                  role="switch"
                  aria-checked={useRubric}
                  aria-label="Add a grading rubric"
                  onClick={() => setUseRubric((value) => !value)}
                  className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                    useRubric ? "bg-primary" : "bg-border-strong"
                  }`}
                >
                  <span
                    className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-all ${
                      useRubric ? "left-[22px]" : "left-0.5"
                    }`}
                  />
                </button>
                <span>
                  Add a grading rubric (optional)
                  <span className="block text-xs text-muted">
                    Split the maximum marks into criteria, e.g. Content, Presentation, References.
                  </span>
                </span>
              </label>

              {useRubric && (
                <div className="mt-4">
                  <div className="space-y-2">
                    {rubricRows.map((row, index) => (
                      <div key={index} className="flex flex-wrap items-end gap-2">
                        <div className="min-w-40 flex-1">
                          <label htmlFor={`rubric-criterion-${index}`} className={labelClass}>
                            Criterion {index + 1}
                          </label>
                          <input
                            id={`rubric-criterion-${index}`}
                            type="text"
                            value={row.criterion}
                            onChange={(e) =>
                              setRubricRows((current) =>
                                current.map((entry, i) =>
                                  i === index ? { ...entry, criterion: e.target.value } : entry
                                )
                              )
                            }
                            placeholder="e.g. Content quality"
                            className={inputClass}
                          />
                        </div>
                        <div className="w-28">
                          <label htmlFor={`rubric-points-${index}`} className={labelClass}>
                            Points
                          </label>
                          <input
                            id={`rubric-points-${index}`}
                            type="number"
                            min={0}
                            step="0.5"
                            value={row.points}
                            onChange={(e) =>
                              setRubricRows((current) =>
                                current.map((entry, i) =>
                                  i === index ? { ...entry, points: e.target.value } : entry
                                )
                              )
                            }
                            placeholder="0"
                            className={inputClass}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={rubricRows.length === 1}
                          onClick={() =>
                            setRubricRows((current) => current.filter((_, i) => i !== index))
                          }
                          aria-label={`Remove criterion ${index + 1}`}
                          className="rounded-md border border-border bg-background px-3 py-2 text-sm font-medium text-danger hover:border-danger/40 hover:bg-danger/5 disabled:opacity-40"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() =>
                        setRubricRows((current) => [...current, { criterion: "", points: "" }])
                      }
                      className={secondaryBtnClass}
                    >
                      + Add criterion
                    </button>
                    {(() => {
                      const rubricSum = rubricRows.reduce(
                        (sum, row) => sum + (Number(row.points) || 0),
                        0
                      );
                      const target = Number(maxMarks) || 0;
                      const matches = Math.abs(rubricSum - target) <= 0.001 && target > 0;
                      return (
                        <p
                          role="status"
                          className={`text-sm font-medium ${matches ? "text-success" : "text-warning"}`}
                        >
                          Rubric total {rubricSum} / maximum marks {target}
                          {matches
                            ? " — ready."
                            : ` — ${rubricSum < target ? `${target - rubricSum} points still to allocate.` : `${rubricSum - target} points over.`}`}
                        </p>
                      );
                    })()}
                  </div>
                </div>
              )}
            </fieldset>

            <div className="mt-6 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={saving !== null || subjects.length === 0}
                className={primaryBtnClass}
              >
                {saving === "published" ? "Publishing…" : "Publish now"}
              </button>
              <button
                type="button"
                disabled={saving !== null || subjects.length === 0}
                onClick={(event) => handleCreate(event, "draft")}
                className={secondaryBtnClass}
              >
                {saving === "draft" ? "Saving…" : "Save draft"}
              </button>
              <button
                type="button"
                onClick={() => setShowForm(false)}
                className="rounded-md px-4 py-2 text-sm font-medium text-muted hover:text-foreground"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        <div className="mb-5 flex flex-wrap items-center gap-2">
          {(["all", "published", "draft", "closed"] as StatusFilter[]).map(
            (value) => (
              <button
                key={value}
                type="button"
                onClick={() => setFilter(value)}
                aria-pressed={filter === value}
                className={`rounded-full border px-3.5 py-1.5 text-sm font-medium capitalize ${
                  filter === value
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background text-muted hover:border-primary/40 hover:text-foreground"
                }`}
              >
                {value === "all" ? "All assignments" : value}
              </button>
            )
          )}
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search title or subject…"
            aria-label="Search assignments"
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted/70 sm:max-w-xs sm:flex-none"
          />
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading class assignments…</p>
        ) : visible.length === 0 ? (
          <EmptyState
            title={
              assignments.length === 0
                ? "No class assignments yet"
                : "Nothing matches this filter"
            }
            description={
              assignments.length === 0
                ? "Create your first assignment and students will be able to upload their work here."
                : "Try a different status filter or search term."
            }
          />
        ) : (
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
            {visible.map((assignment) => (
              <Link
                key={assignment.id}
                href={`/staff/class-assignments/${assignment.id}`}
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
                  <AssignmentStatusBadge status={assignment.status} />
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

                <div className="mt-4">
                  <SubmissionProgress
                    submitted={assignment.submittedCount ?? 0}
                    total={assignment.totalStudents ?? 0}
                  />
                </div>

                <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 border-t border-border pt-3 text-xs text-muted">
                  <span>
                    Max marks{" "}
                    <span className="font-semibold text-foreground">
                      {assignment.maxMarks}
                    </span>
                  </span>
                  <span>
                    Files{" "}
                    <span className="font-semibold text-foreground">
                      {assignment.allowedTypes
                        .map((t) => ALLOWED_TYPE_SHORT[t])
                        .join(" · ")}
                    </span>
                  </span>
                  {assignment.allowLate && <span>Late allowed</span>}
                  {assignment.rubric && assignment.rubric.length > 0 && (
                    <span>
                      Rubric{" "}
                      <span className="font-semibold text-foreground">
                        {assignment.rubric.length} criteria
                      </span>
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
