"use client";

/**
 * Anonymous peer review page for one class assignment.
 * Students score each assigned submission against the rubric and
 * leave a comment; the author's identity is never shown (masked file
 * name + "Anonymous submission X" label from the API). Completed
 * peer feedback received on their own work is shown below, also
 * without reviewer identity.
 */

import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
  useNow,
} from "@/components/ClassAssignmentUI";
import { ApiError } from "@/lib/api";
import {
  ClassAssignment,
  getStudentClassAssignment,
} from "@/lib/classAssignmentApi";
import {
  StudentPeerReviewTask,
  StudentPeerReviewsResult,
  downloadPeerReviewFile,
  getStudentPeerReviews,
  submitStudentPeerReview,
} from "@/lib/peerGroupApi";
import { formatDateTime, formatFileSize } from "@/lib/format";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentPeerReviewPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const now = useNow();

  const [assignment, setAssignment] = useState<ClassAssignment | null>(null);
  const [data, setData] = useState<StudentPeerReviewsResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [scores, setScores] = useState<Record<string, string[]>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [taskErrors, setTaskErrors] = useState<Record<string, string>>({});

  const applyData = useCallback((result: StudentPeerReviewsResult) => {
    setData(result);
    const nextScores: Record<string, string[]> = {};
    const nextComments: Record<string, string> = {};
    for (const review of result.reviews) {
      nextScores[review.id] = result.rubric.map((criterion, index) => {
        const match =
          review.rubricScores.find(
            (score) => score.criterion === criterion.criterion
          ) ?? review.rubricScores[index];
        return match ? String(match.score) : "";
      });
      nextComments[review.id] = review.comment ?? "";
    }
    setScores(nextScores);
    setComments(nextComments);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([
      getStudentClassAssignment(id).then((result) => result.assignment),
      getStudentPeerReviews(id),
    ])
      .then(([assignmentData, peerData]) => {
        if (!active) return;
        setAssignment(assignmentData);
        applyData(peerData);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load peer reviews."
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

  async function handleDownload(task: StudentPeerReviewTask) {
    setBusy(`download-${task.id}`);
    setError("");
    try {
      await downloadPeerReviewFile(id, task.id, task.anonymousFileName);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to download the file."
      );
    } finally {
      setBusy("");
    }
  }

  async function handleSubmit(task: StudentPeerReviewTask) {
    if (!data) return;
    const taskScores = scores[task.id] ?? [];
    const rubricScores = data.rubric.map((criterion, index) => ({
      criterion: criterion.criterion,
      score: Number(taskScores[index]),
      points: criterion.points,
    }));
    const invalid = rubricScores.find(
      (score) =>
        !Number.isFinite(score.score) ||
        score.score < 0 ||
        score.score > (score.points ?? 0)
    );
    if (invalid) {
      setTaskErrors({
        ...taskErrors,
        [task.id]: `Score every criterion between 0 and its points (check “${invalid.criterion}”).`,
      });
      return;
    }
    setBusy(`submit-${task.id}`);
    setTaskErrors({ ...taskErrors, [task.id]: "" });
    setNotice("");
    try {
      const review = await submitStudentPeerReview(id, task.id, {
        rubricScores,
        comment: comments[task.id]?.trim() || undefined,
      });
      setData((current) =>
        current
          ? {
              ...current,
              reviews: current.reviews.map((entry) =>
                entry.id === review.id ? review : entry
              ),
            }
          : current
      );
      setNotice(
        `Peer review submitted for ${task.label} — ${review.totalScore} / ${data.maxMarks}. Thank you!`
      );
    } catch (err) {
      setTaskErrors({
        ...taskErrors,
        [task.id]:
          err instanceof ApiError
            ? err.message
            : "Unable to submit this peer review.",
      });
    } finally {
      setBusy("");
    }
  }

  const completedCount =
    data?.reviews.filter((review) => review.status === "completed").length ??
    0;
  const deadlinePassed = Boolean(
    data?.settings.peerReviewDeadline &&
      now.getTime() > Date.parse(data.settings.peerReviewDeadline)
  );

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Peer Review" links={STUDENT_LINKS}>
        <Link
          href={`/student/assignments/${id}`}
          className="mb-4 inline-block text-sm font-medium text-primary hover:underline"
        >
          ← Back to assignment
        </Link>

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        {loading ? (
          <p className="text-sm text-muted">Loading peer reviews…</p>
        ) : !assignment || !data ? (
          <EmptyState
            title="Peer reviews unavailable"
            description="This assignment may have been removed, or it is not available for your subjects."
          />
        ) : (
          <>
            <div className="relative overflow-hidden rounded-lg border border-border bg-background p-5 sm:p-6">
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-accent to-primary"
              />
              <p
                className="text-xs font-semibold uppercase tracking-wide text-accent-hover"
                style={{ fontFamily: "var(--font-serif)" }}
              >
                {assignment.subjectCode} · {assignment.subjectName}
              </p>
              <h2 className="mt-1 text-xl font-bold tracking-tight text-foreground">
                Peer review — {assignment.title}
              </h2>
              <p className="mt-2 max-w-3xl text-sm leading-relaxed text-muted">
                Review each assigned submission against the rubric and
                leave kind, specific feedback. Reviews are anonymous in
                both directions: you will not see whose work this is, and
                they will not see who reviewed them.
              </p>
              <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted">
                <span>
                  Progress{" "}
                  <span className="font-semibold text-foreground">
                    {completedCount}/{data.reviews.length} completed
                  </span>
                </span>
                <span>
                  Max marks{" "}
                  <span className="font-semibold text-foreground">
                    {data.maxMarks}
                  </span>
                </span>
                {data.settings.peerReviewDeadline && (
                  <span>
                    Review by{" "}
                    <span className="font-semibold text-foreground">
                      {formatDateTime(data.settings.peerReviewDeadline)}
                    </span>
                    {deadlinePassed ? " (deadline passed)" : ""}
                  </span>
                )}
              </div>
            </div>

            {!data.available ? (
              <div className="mt-6">
                <EmptyState
                  title="Peer review is not available yet"
                  description="It will appear here once the latest database update is applied."
                />
              </div>
            ) : !data.settings.peerReviewEnabled ? (
              <div className="mt-6">
                <EmptyState
                  title="Peer review is not enabled"
                  description="Your faculty has not enabled peer review for this assignment."
                />
              </div>
            ) : data.reviews.length === 0 ? (
              <div className="mt-6">
                <EmptyState
                  title="No peer reviews assigned yet"
                  description="Your faculty will allocate anonymous submissions to review. Check back after the submission deadline."
                />
              </div>
            ) : (
              <div className="mt-6 space-y-5">
                {data.reviews.map((task) => {
                  const taskScores = scores[task.id] ?? [];
                  const runningTotal = taskScores.reduce((sum, value) => {
                    const parsed = Number(value);
                    return sum + (Number.isFinite(parsed) ? parsed : 0);
                  }, 0);
                  return (
                    <section
                      key={task.id}
                      className="rounded-lg border border-border bg-background p-5 sm:p-6"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-base font-bold text-foreground">
                          {task.label}
                        </h3>
                        {task.status === "completed" ? (
                          <span className="rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
                            Completed · {task.totalScore} / {data.maxMarks}
                          </span>
                        ) : (
                          <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent-hover">
                            To review
                          </span>
                        )}
                        <span className="ml-auto flex flex-wrap items-center gap-3 text-sm text-muted">
                          <span className="break-all">
                            {task.anonymousFileName} (
                            {formatFileSize(task.fileSize)})
                          </span>
                          <button
                            type="button"
                            disabled={busy !== ""}
                            className={secondaryBtnClass}
                            onClick={() => handleDownload(task)}
                          >
                            {busy === `download-${task.id}`
                              ? "Preparing…"
                              : "Download submission"}
                          </button>
                        </span>
                      </div>

                      <div className="mt-4 overflow-x-auto rounded-md border border-border">
                        <table className="min-w-full border-collapse text-sm">
                          <thead>
                            <tr className="border-b border-border bg-surface-muted/70 text-left">
                              <th scope="col" className="px-4 py-2.5 font-semibold">
                                Criterion
                              </th>
                              <th scope="col" className="px-4 py-2.5 text-right font-semibold">
                                Points
                              </th>
                              <th scope="col" className="w-36 px-4 py-2.5 text-right font-semibold">
                                Your score
                              </th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-border">
                            {data.rubric.map((criterion, index) => (
                              <tr key={`${criterion.criterion}-${index}`}>
                                <td className="px-4 py-2.5 text-foreground">
                                  {criterion.criterion}
                                </td>
                                <td className="px-4 py-2.5 text-right tabular-nums text-muted">
                                  {criterion.points}
                                </td>
                                <td className="px-4 py-2">
                                  <input
                                    type="number"
                                    min={0}
                                    max={criterion.points}
                                    step="0.5"
                                    disabled={deadlinePassed}
                                    aria-label={`Score for ${criterion.criterion}`}
                                    value={taskScores[index] ?? ""}
                                    onChange={(e) => {
                                      const next = [...taskScores];
                                      next[index] = e.target.value;
                                      setScores({ ...scores, [task.id]: next });
                                    }}
                                    className={`${inputClass} text-right`}
                                  />
                                </td>
                              </tr>
                            ))}
                          </tbody>
                          <tfoot>
                            <tr className="border-t-2 border-border bg-surface-muted/70">
                              <th scope="row" className="px-4 py-2.5 text-left font-semibold">
                                Total
                              </th>
                              <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                                {data.maxMarks}
                              </td>
                              <td className="px-4 py-2.5 text-right font-bold tabular-nums">
                                {Math.round(runningTotal * 100) / 100}
                              </td>
                            </tr>
                          </tfoot>
                        </table>
                      </div>

                      <div className="mt-4">
                        <label
                          htmlFor={`peer-comment-${task.id}`}
                          className={labelClass}
                        >
                          Feedback for the author (anonymous)
                        </label>
                        <textarea
                          id={`peer-comment-${task.id}`}
                          rows={3}
                          disabled={deadlinePassed}
                          value={comments[task.id] ?? ""}
                          onChange={(e) =>
                            setComments({
                              ...comments,
                              [task.id]: e.target.value,
                            })
                          }
                          placeholder="What worked well? What one change would improve it most?"
                          className={inputClass}
                        />
                      </div>
                      {taskErrors[task.id] && (
                        <p role="alert" className="mt-2 text-sm text-danger">
                          {taskErrors[task.id]}
                        </p>
                      )}
                      <div className="mt-4 flex flex-wrap items-center gap-3">
                        <button
                          type="button"
                          disabled={busy !== "" || deadlinePassed}
                          className={primaryBtnClass}
                          onClick={() => handleSubmit(task)}
                        >
                          {busy === `submit-${task.id}`
                            ? "Submitting…"
                            : task.status === "completed"
                              ? "Update peer review"
                              : "Submit peer review"}
                        </button>
                        {deadlinePassed && (
                          <span className="text-sm text-muted">
                            The peer review deadline has passed, so reviews
                            are locked.
                          </span>
                        )}
                        {task.completedAt && (
                          <span className="text-xs text-muted">
                            Last submitted {formatDateTime(task.completedAt)}
                          </span>
                        )}
                      </div>
                    </section>
                  );
                })}
              </div>
            )}

            {data.received.length > 0 && (
              <section className="mt-8 rounded-lg border border-border bg-background p-5 sm:p-6">
                <span className="section-label">Received feedback</span>
                <h3 className="mt-1 text-lg font-bold tracking-tight text-foreground">
                  Peer feedback on your work
                </h3>
                <p className="mt-1 text-sm text-muted">
                  Anonymous reviews from classmates. Your official marks
                  still come from your faculty.
                </p>
                <ul className="mt-4 space-y-3">
                  {data.received.map((review, index) => (
                    <li
                      key={index}
                      className="rounded-md border border-border bg-surface-muted/40 px-4 py-3 text-sm"
                    >
                      <span className="font-semibold text-foreground">
                        {review.totalScore} / {data.maxMarks}
                      </span>
                      {review.rubricScores.length > 0 && (
                        <span className="ml-2 text-xs text-muted">
                          {review.rubricScores
                            .map(
                              (score) =>
                                `${score.criterion}: ${score.score}/${score.points ?? "—"}`
                            )
                            .join(" · ")}
                        </span>
                      )}
                      {review.comment && (
                        <span className="mt-1 block text-foreground">
                          “{review.comment}”
                        </span>
                      )}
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
