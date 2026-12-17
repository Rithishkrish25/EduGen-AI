"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import CommentThread from "@/components/CommentThread";
import ConfirmDialog from "@/components/ConfirmDialog";
import DashboardLayout from "@/components/DashboardLayout";
import { StaffPeerGroupPanel } from "@/components/PeerGroupPanels";
import RequireRole from "@/components/RequireRole";
import StatCard from "@/components/StatCard";
import {
  AssignmentStatusBadge,
  DeadlinePill,
  EmptyState,
  LateBadge,
  Notice,
  SubmissionProgress,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
  useNow,
} from "@/components/ClassAssignmentUI";
import { ApiError } from "@/lib/api";
import {
  ALLOWED_TYPE_SHORT,
  ClassAssignment,
  ClassAssignmentRosterEntry,
  ClassAssignmentSummary,
  deleteStaffClassAssignment,
  downloadAllSubmissions,
  downloadSubmissionFile,
  getStaffClassAssignment,
  gradeSubmission,
  listStaffAssignmentComments,
  postStaffAssignmentComment,
  toDateTimeLocalValue,
  updateStaffClassAssignment,
} from "@/lib/classAssignmentApi";
import { formatDateTime, formatFileSize } from "@/lib/format";
import { STAFF_LINKS } from "@/lib/staffNav";

type RosterFilter = "all" | "submitted" | "not_submitted";

function csvCell(value: string | number | null | undefined): string {
  const text = value === null || value === undefined ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

export default function StaffClassAssignmentDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const router = useRouter();
  const now = useNow();

  const [assignment, setAssignment] = useState<ClassAssignment | null>(null);
  const [roster, setRoster] = useState<ClassAssignmentRosterEntry[]>([]);
  const [summary, setSummary] = useState<ClassAssignmentSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [filter, setFilter] = useState<RosterFilter>("all");
  const [search, setSearch] = useState("");
  const [deadlineInput, setDeadlineInput] = useState("");
  const [busy, setBusy] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [openStudentId, setOpenStudentId] = useState<string | null>(null);
  const [openCommentsId, setOpenCommentsId] = useState<string | null>(null);
  const [gradeMarks, setGradeMarks] = useState<Record<string, string>>({});
  const [gradeFeedback, setGradeFeedback] = useState<Record<string, string>>({});
  const [gradeError, setGradeError] = useState<Record<string, string>>({});
  const [rubricScores, setRubricScores] = useState<Record<string, string[]>>({});

  const applyData = useCallback(
    (data: Awaited<ReturnType<typeof getStaffClassAssignment>>) => {
      setAssignment(data.assignment);
      setRoster(data.roster);
      setSummary(data.summary);
      setDeadlineInput(toDateTimeLocalValue(data.assignment.deadline));
      const marks: Record<string, string> = {};
      const feedback: Record<string, string> = {};
      const scores: Record<string, string[]> = {};
      const rubric = data.assignment.rubric ?? [];
      data.roster.forEach((entry) => {
        if (entry.submission) {
          marks[entry.submission.id] =
            entry.submission.marks === null
              ? ""
              : String(entry.submission.marks);
          feedback[entry.submission.id] = entry.submission.feedback ?? "";
          if (rubric.length > 0) {
            const existing = entry.submission.rubricScores ?? [];
            scores[entry.submission.id] = rubric.map((criterion, index) => {
              const match =
                existing.find((score) => score.criterion === criterion.criterion) ??
                existing[index];
              return match ? String(match.score) : "";
            });
          }
        }
      });
      setGradeMarks(marks);
      setGradeFeedback(feedback);
      setRubricScores(scores);
    },
    []
  );

  useEffect(() => {
    let active = true;
    getStaffClassAssignment(id)
      .then((data) => {
        if (active) applyData(data);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load this assignment."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [id, applyData]);

  const visibleRoster = useMemo(() => {
    const query = search.trim().toLowerCase();
    return roster
      .filter((entry) =>
        filter === "all"
          ? true
          : filter === "submitted"
            ? Boolean(entry.submission)
            : !entry.submission
      )
      .filter(
        (entry) =>
          !query ||
          entry.studentName.toLowerCase().includes(query) ||
          (entry.registerNumber ?? "").toLowerCase().includes(query)
      );
  }, [roster, filter, search]);

  async function runAction(
    key: string,
    action: () => Promise<void>,
    successMessage: string
  ) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await action();
      setNotice(successMessage);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Something went wrong. Please try again."
      );
    } finally {
      setBusy("");
    }
  }

  function handleSaveDeadline() {
    if (!assignment || !deadlineInput) return;
    if (Number.isNaN(new Date(deadlineInput).getTime())) {
      setError("Please enter a valid deadline.");
      return;
    }
    void runAction(
      "deadline",
      async () => {
        const { assignment: updated } = await updateStaffClassAssignment(id, {
          deadline: new Date(deadlineInput).toISOString(),
        });
        setAssignment((current) =>
          current
            ? { ...current, deadline: updated.deadline || new Date(deadlineInput).toISOString() }
            : current
        );
      },
      "Deadline updated."
    );
  }

  function handleStatusChange(status: "published" | "closed") {
    void runAction(
      status,
      async () => {
        const { assignment: updated } = await updateStaffClassAssignment(id, {
          status,
        });
        setAssignment((current) =>
          current ? { ...current, status: updated.status || status } : current
        );
      },
      status === "published"
        ? "Assignment published. Students can now submit."
        : "Assignment closed. No further submissions will be accepted."
    );
  }

  async function handleGrade(entry: ClassAssignmentRosterEntry) {
    const submission = entry.submission;
    if (!submission || !assignment) return;
    const rubric = assignment.rubric ?? [];
    let rubricPayload: Array<{ criterion: string; score: number }> | undefined;
    let marks = Number(gradeMarks[submission.id]);
    if (rubric.length > 0) {
      const entered = rubricScores[submission.id] ?? [];
      rubricPayload = rubric.map((criterion, index) => ({
        criterion: criterion.criterion,
        score: Number(entered[index]),
      }));
      const invalidIndex = rubricPayload.findIndex(
        (score, index) =>
          entered[index] === "" ||
          entered[index] === undefined ||
          !Number.isFinite(score.score) ||
          score.score < 0 ||
          score.score > rubric[index].points
      );
      if (invalidIndex !== -1) {
        setGradeError((current) => ({
          ...current,
          [submission.id]: `Enter a score between 0 and ${rubric[invalidIndex].points} for “${rubric[invalidIndex].criterion}”.`,
        }));
        return;
      }
      marks = rubricPayload.reduce((sum, score) => sum + score.score, 0);
    }
    if (
      (rubric.length === 0 && gradeMarks[submission.id] === "") ||
      !Number.isFinite(marks) ||
      marks < 0 ||
      marks > assignment.maxMarks
    ) {
      setGradeError((current) => ({
        ...current,
        [submission.id]: `Enter marks between 0 and ${assignment.maxMarks}.`,
      }));
      return;
    }
    setGradeError((current) => ({ ...current, [submission.id]: "" }));
    await runAction(
      `grade-${submission.id}`,
      async () => {
        const feedback = (gradeFeedback[submission.id] ?? "").trim();
        await gradeSubmission(id, submission.id, {
          marks,
          feedback: feedback || undefined,
          ...(rubricPayload ? { rubricScores: rubricPayload } : {}),
        });
        setRoster((current) =>
          current.map((row) =>
            row.submission?.id === submission.id
              ? {
                  ...row,
                  submission: {
                    ...row.submission,
                    marks,
                    feedback: feedback || null,
                    status: "graded" as const,
                    rubricScores: rubricPayload ?? row.submission.rubricScores ?? null,
                  },
                }
              : row
          )
        );
        setSummary((current) =>
          current
            ? {
                ...current,
                gradedCount:
                  submission.marks === null
                    ? current.gradedCount + 1
                    : current.gradedCount,
              }
            : current
        );
      },
      `Marks saved for ${entry.studentName}.`
    );
  }

  async function handleDownload(entry: ClassAssignmentRosterEntry) {
    if (!entry.submission) return;
    await runAction(
      `download-${entry.submission.id}`,
      () =>
        downloadSubmissionFile(id, entry.submission!.id, entry.submission!.fileName),
      `Downloading ${entry.submission.fileName}…`
    );
  }

  async function handleDownloadAll() {
    if (!assignment) return;
    const slug =
      assignment.title
        .replace(/[^\w\- ]+/g, "")
        .trim()
        .replace(/\s+/g, "-")
        .toLowerCase() || "assignment";
    await runAction(
      "download-all",
      () => downloadAllSubmissions(id, `${slug}-submissions.zip`),
      "Preparing a zip of all submissions…"
    );
  }

  function handleExportCsv() {
    if (!assignment) return;
    const header = [
      "Student name",
      "Register number",
      "Status",
      "Submitted at",
      "Late",
      "File name",
      "Marks",
      "Max marks",
      "Feedback",
    ];
    const rows = roster.map((entry) => [
      entry.studentName,
      entry.registerNumber ?? "",
      entry.submission
        ? entry.submission.marks !== null
          ? "Graded"
          : "Submitted"
        : "Not submitted",
      entry.submission ? formatDateTime(entry.submission.submittedAt) : "",
      entry.submission ? (entry.submission.isLate ? "Yes" : "No") : "",
      entry.submission?.fileName ?? "",
      entry.submission?.marks ?? "",
      assignment.maxMarks,
      entry.submission?.feedback ?? "",
    ]);
    const csv = [header, ...rows]
      .map((row) => row.map(csvCell).join(","))
      .join("\r\n");
    const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${assignment.title.replace(/[^\w\- ]+/g, "").trim().replace(/\s+/g, "-").toLowerCase() || "assignment"}-roster.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Class Assignments" links={STAFF_LINKS}>
        <Link
          href="/staff/class-assignments"
          className="mb-4 inline-block text-sm font-medium text-primary hover:underline"
        >
          ← All class assignments
        </Link>

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        {loading ? (
          <p className="text-sm text-muted">Loading assignment…</p>
        ) : !assignment ? (
          <EmptyState
            title="Assignment not found"
            description="This assignment may have been deleted, or you may not have access to it."
          />
        ) : (
          <>
            <div className="relative overflow-hidden rounded-lg border border-border bg-background p-5 sm:p-6">
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-accent"
              />
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <p
                    className="text-xs font-semibold uppercase tracking-wide text-accent-hover"
                    style={{ fontFamily: "var(--font-serif)" }}
                  >
                    {assignment.subjectCode} · {assignment.subjectName}
                  </p>
                  <h2 className="mt-1 text-xl font-bold tracking-tight text-foreground">
                    {assignment.title}
                  </h2>
                </div>
                <AssignmentStatusBadge status={assignment.status} />
              </div>

              {assignment.instructions && (
                <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                  {assignment.instructions}
                </p>
              )}

              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
                <span className="flex items-center gap-2">
                  <DeadlinePill deadline={assignment.deadline} now={now} />
                  {formatDateTime(assignment.deadline)}
                </span>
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
                <span>{assignment.allowLate ? "Late submissions allowed" : "No late submissions"}</span>
              </div>

              <div className="mt-5 flex flex-wrap items-end gap-3 border-t border-border pt-4">
                <div>
                  <label htmlFor="ca-edit-deadline" className={labelClass}>
                    Edit deadline
                  </label>
                  <input
                    id="ca-edit-deadline"
                    type="datetime-local"
                    value={deadlineInput}
                    onChange={(e) => setDeadlineInput(e.target.value)}
                    className={`${inputClass} w-auto`}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleSaveDeadline}
                  disabled={busy !== ""}
                  className={secondaryBtnClass}
                >
                  {busy === "deadline" ? "Saving…" : "Save deadline"}
                </button>
                <div className="flex flex-wrap gap-2 sm:ml-auto">
                  {assignment.status !== "published" && (
                    <button
                      type="button"
                      onClick={() => handleStatusChange("published")}
                      disabled={busy !== ""}
                      className={primaryBtnClass}
                    >
                      {busy === "published"
                        ? "Publishing…"
                        : assignment.status === "closed"
                          ? "Reopen assignment"
                          : "Publish assignment"}
                    </button>
                  )}
                  {assignment.status === "published" && (
                    <button
                      type="button"
                      onClick={() => handleStatusChange("closed")}
                      disabled={busy !== ""}
                      className={secondaryBtnClass}
                    >
                      {busy === "closed" ? "Closing…" : "Close submissions"}
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    disabled={busy !== ""}
                    className="rounded-md border border-danger/40 bg-background px-4 py-2 text-sm font-medium text-danger hover:bg-danger/5 disabled:opacity-60"
                  >
                    Delete
                  </button>
                </div>
              </div>
            </div>

            {summary && (
              <>
                <div className="mt-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <StatCard
                    label="Submitted"
                    value={`${summary.submittedCount} / ${summary.totalStudents}`}
                  />
                  <StatCard
                    label="Not submitted"
                    value={summary.notSubmittedCount}
                    accent="warning"
                  />
                  <StatCard label="Graded" value={summary.gradedCount} accent="success" />
                  <StatCard
                    label="Average marks"
                    value={
                      summary.averageMarks === null
                        ? "—"
                        : `${summary.averageMarks} / ${assignment.maxMarks}`
                    }
                    accent="accent"
                  />
                </div>
                <div className="mt-4 rounded-lg border border-border bg-background p-5">
                  <SubmissionProgress
                    submitted={summary.submittedCount}
                    total={summary.totalStudents}
                  />
                  {summary.lateCount > 0 && (
                    <p className="mt-2 text-xs text-warning">
                      {summary.lateCount} late submission
                      {summary.lateCount === 1 ? "" : "s"}
                    </p>
                  )}
                </div>
              </>
            )}

            {/* Peer review + group assignments (group roster lives
                inside this panel, above the individual roster) */}
            <StaffPeerGroupPanel
              assignmentId={assignment.id}
              maxMarks={assignment.maxMarks}
              onGraded={() => {
                getStaffClassAssignment(id)
                  .then(applyData)
                  .catch(() => undefined);
              }}
            />

            <div className="mb-4 mt-8 flex flex-wrap items-center gap-2">
              <h3 className="mr-2 text-lg font-semibold text-foreground">
                Student roster
              </h3>
              {(
                [
                  ["all", "All"],
                  ["submitted", "Submitted"],
                  ["not_submitted", "Not submitted"],
                ] as Array<[RosterFilter, string]>
              ).map(([value, label]) => (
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
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or register number…"
                aria-label="Search roster"
                className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted/70 sm:max-w-xs"
              />
              <button
                type="button"
                onClick={handleExportCsv}
                className={secondaryBtnClass}
              >
                Export roster CSV
              </button>
              <button
                type="button"
                onClick={() => void handleDownloadAll()}
                disabled={busy !== "" || (summary?.submittedCount ?? 0) === 0}
                title={
                  (summary?.submittedCount ?? 0) === 0
                    ? "No submissions to download yet"
                    : "Download every submission as one zip file"
                }
                className={primaryBtnClass}
              >
                {busy === "download-all"
                  ? "Preparing zip…"
                  : "Download all submissions"}
              </button>
            </div>

            {visibleRoster.length === 0 ? (
              <EmptyState
                title="No students to show"
                description={
                  roster.length === 0
                    ? "No students are enrolled for this subject yet."
                    : "No student matches this filter or search."
                }
              />
            ) : (
              <div className="overflow-hidden rounded-lg border border-border bg-background">
                <div className="hidden grid-cols-[2fr_1.2fr_1.4fr_1.6fr_auto] gap-4 border-b border-border bg-surface-muted px-5 py-3 text-xs font-semibold uppercase tracking-wide text-muted md:grid">
                  <span>Student</span>
                  <span>Status</span>
                  <span>Submitted</span>
                  <span>File</span>
                  <span className="sr-only">Actions</span>
                </div>
                <ul className="divide-y divide-border">
                  {visibleRoster.map((entry) => {
                    const submission = entry.submission;
                    const isOpen = openStudentId === entry.studentId;
                    return (
                      <li key={entry.studentId}>
                        <div className="grid grid-cols-1 gap-2 px-5 py-4 md:grid-cols-[2fr_1.2fr_1.4fr_1.6fr_auto] md:items-center md:gap-4">
                          <div className="min-w-0">
                            <p className="truncate text-sm font-semibold text-foreground">
                              {entry.studentName}
                            </p>
                            <p className="text-xs text-muted">
                              {entry.registerNumber ?? "Register number not available"}
                            </p>
                          </div>
                          <div>
                            {submission ? (
                              <span className="flex flex-wrap items-center gap-1.5">
                                <span
                                  className={`inline-flex rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
                                    submission.marks !== null
                                      ? "border-success/30 bg-success/10 text-success"
                                      : "border-primary/30 bg-primary/5 text-primary"
                                  }`}
                                >
                                  {submission.marks !== null
                                    ? `Graded · ${submission.marks}/${assignment.maxMarks}`
                                    : "Submitted"}
                                </span>
                                {submission.isLate && <LateBadge />}
                              </span>
                            ) : (
                              <span className="inline-flex rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-semibold text-muted">
                                Not submitted
                              </span>
                            )}
                            {(entry.possibleDuplicate ||
                              entry.commentCount > 0) && (
                              <span className="mt-1.5 flex flex-wrap items-center gap-1.5">
                                {entry.possibleDuplicate && (
                                  <span
                                    title="This file looks identical to another student's submission"
                                    className="inline-flex rounded-full border border-warning/40 bg-warning/10 px-2 py-0.5 text-[11px] font-semibold text-warning"
                                  >
                                    ⚠ Possible duplicate
                                  </span>
                                )}
                                {entry.commentCount > 0 && (
                                  <span className="inline-flex rounded-full border border-primary/30 bg-primary/5 px-2 py-0.5 text-[11px] font-semibold text-primary">
                                    💬 {entry.commentCount} comment
                                    {entry.commentCount === 1 ? "" : "s"}
                                  </span>
                                )}
                              </span>
                            )}
                          </div>
                          <p className="text-sm text-muted">
                            {submission
                              ? formatDateTime(submission.submittedAt)
                              : "—"}
                          </p>
                          <p className="min-w-0 truncate text-sm text-foreground">
                            {submission ? (
                              <>
                                {submission.fileName}
                                <span className="ml-1.5 text-xs text-muted">
                                  {formatFileSize(submission.fileSize)}
                                </span>
                              </>
                            ) : (
                              <span className="text-muted">—</span>
                            )}
                          </p>
                          <div className="flex flex-wrap gap-2">
                            {submission && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => handleDownload(entry)}
                                  disabled={busy !== ""}
                                  className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-primary/40 hover:bg-primary/5 disabled:opacity-60"
                                >
                                  {busy === `download-${submission.id}`
                                    ? "Preparing…"
                                    : "Download"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setOpenStudentId(isOpen ? null : entry.studentId)
                                  }
                                  aria-expanded={isOpen}
                                  className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover"
                                >
                                  {submission.marks !== null ? "Edit grade" : "Grade"}
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setOpenCommentsId(
                                  openCommentsId === entry.studentId
                                    ? null
                                    : entry.studentId
                                )
                              }
                              aria-expanded={openCommentsId === entry.studentId}
                              className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-accent/60 hover:bg-accent/5"
                            >
                              Comments
                              {entry.commentCount > 0
                                ? ` (${entry.commentCount})`
                                : ""}
                            </button>
                          </div>
                        </div>

                        {submission && isOpen && (
                          <div className="border-t border-border bg-surface-muted/60 px-5 py-4">
                            {assignment.rubric && assignment.rubric.length > 0 ? (
                              <div>
                                <p className={labelClass}>
                                  Rubric scores (total {assignment.maxMarks})
                                </p>
                                <ul className="divide-y divide-border rounded-md border border-border bg-background">
                                  {assignment.rubric.map((criterion, index) => (
                                    <li
                                      key={`${criterion.criterion}-${index}`}
                                      className="flex flex-wrap items-center gap-3 px-4 py-2.5"
                                    >
                                      <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
                                        {criterion.criterion}
                                      </span>
                                      <span className="flex items-center gap-2">
                                        <label
                                          htmlFor={`rubric-${submission.id}-${index}`}
                                          className="sr-only"
                                        >
                                          Score for {criterion.criterion}, out of {criterion.points}
                                        </label>
                                        <input
                                          id={`rubric-${submission.id}-${index}`}
                                          type="number"
                                          min={0}
                                          max={criterion.points}
                                          step="0.5"
                                          value={(rubricScores[submission.id] ?? [])[index] ?? ""}
                                          onChange={(e) =>
                                            setRubricScores((current) => {
                                              const next = [
                                                ...(current[submission.id] ??
                                                  assignment.rubric!.map(() => "")),
                                              ];
                                              next[index] = e.target.value;
                                              return { ...current, [submission.id]: next };
                                            })
                                          }
                                          className="w-24 rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
                                        />
                                        <span className="text-sm text-muted">/ {criterion.points}</span>
                                      </span>
                                    </li>
                                  ))}
                                </ul>
                                <p role="status" className="mt-2 text-sm font-medium text-foreground">
                                  Total:{" "}
                                  {(rubricScores[submission.id] ?? []).reduce(
                                    (sum, value) => sum + (Number(value) || 0),
                                    0
                                  )}{" "}
                                  / {assignment.maxMarks}
                                </p>
                                <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-[1fr_auto] sm:items-end">
                                  <div>
                                    <label htmlFor={`feedback-${submission.id}`} className={labelClass}>
                                      Feedback for the student
                                    </label>
                                    <input
                                      id={`feedback-${submission.id}`}
                                      type="text"
                                      value={gradeFeedback[submission.id] ?? ""}
                                      onChange={(e) =>
                                        setGradeFeedback((current) => ({
                                          ...current,
                                          [submission.id]: e.target.value,
                                        }))
                                      }
                                      placeholder="e.g. Good structure — add references next time."
                                      className={inputClass}
                                    />
                                  </div>
                                  <button
                                    type="button"
                                    onClick={() => handleGrade(entry)}
                                    disabled={busy !== ""}
                                    className={primaryBtnClass}
                                  >
                                    {busy === `grade-${submission.id}` ? "Saving…" : "Save grade"}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="grid grid-cols-1 gap-4 sm:grid-cols-[160px_1fr_auto] sm:items-end">
                                <div>
                                  <label htmlFor={`marks-${submission.id}`} className={labelClass}>
                                    Marks (out of {assignment.maxMarks})
                                  </label>
                                  <input
                                    id={`marks-${submission.id}`}
                                    type="number"
                                    min={0}
                                    max={assignment.maxMarks}
                                    step="0.5"
                                    value={gradeMarks[submission.id] ?? ""}
                                    onChange={(e) =>
                                      setGradeMarks((current) => ({
                                        ...current,
                                        [submission.id]: e.target.value,
                                      }))
                                    }
                                    className={inputClass}
                                  />
                                </div>
                                <div>
                                  <label htmlFor={`feedback-${submission.id}`} className={labelClass}>
                                    Feedback for the student
                                  </label>
                                  <input
                                    id={`feedback-${submission.id}`}
                                    type="text"
                                    value={gradeFeedback[submission.id] ?? ""}
                                    onChange={(e) =>
                                      setGradeFeedback((current) => ({
                                        ...current,
                                        [submission.id]: e.target.value,
                                      }))
                                    }
                                    placeholder="e.g. Good structure — add references next time."
                                    className={inputClass}
                                  />
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleGrade(entry)}
                                  disabled={busy !== ""}
                                  className={primaryBtnClass}
                                >
                                  {busy === `grade-${submission.id}` ? "Saving…" : "Save grade"}
                                </button>
                              </div>
                            )}
                            {gradeError[submission.id] && (
                              <p role="alert" className="mt-2 text-sm text-danger">
                                {gradeError[submission.id]}
                              </p>
                            )}
                          </div>
                        )}

                        {openCommentsId === entry.studentId && (
                          <div className="border-t border-border bg-surface-muted/60 px-5 py-4">
                            <p className="mb-3 text-sm font-semibold text-foreground">
                              Comments with {entry.studentName}
                            </p>
                            <CommentThread
                              key={`${id}-${entry.studentId}`}
                              load={async () =>
                                (
                                  await listStaffAssignmentComments(
                                    id,
                                    entry.studentId
                                  )
                                ).comments
                              }
                              post={async (body) =>
                                (
                                  await postStaffAssignmentComment(
                                    id,
                                    entry.studentId,
                                    body
                                  )
                                ).comment
                              }
                              placeholder={`Reply to ${entry.studentName}…`}
                              emptyText="No comments yet. Start the conversation with this student."
                              onCountChange={(count) =>
                                setRoster((current) =>
                                  current.map((row) =>
                                    row.studentId === entry.studentId &&
                                    row.commentCount !== count
                                      ? { ...row, commentCount: count }
                                      : row
                                  )
                                )
                              }
                            />
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </>
        )}

        <ConfirmDialog
          open={confirmDelete}
          title="Delete this assignment?"
          message="The assignment and all student submissions for it will be removed. This cannot be undone."
          confirmLabel="Delete assignment"
          variant="danger"
          loading={busy === "delete"}
          onCancel={() => setConfirmDelete(false)}
          onConfirm={() =>
            runAction(
              "delete",
              async () => {
                await deleteStaffClassAssignment(id);
                router.push("/staff/class-assignments");
              },
              "Assignment deleted."
            )
          }
        />
      </DashboardLayout>
    </RequireRole>
  );
}
