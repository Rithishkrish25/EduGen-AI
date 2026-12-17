"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { DragEvent, useEffect, useRef, useState } from "react";
import CommentThread from "@/components/CommentThread";
import DashboardLayout from "@/components/DashboardLayout";
import { StudentPeerGroupPanel } from "@/components/PeerGroupPanels";
import RequireRole from "@/components/RequireRole";
import {
  DeadlinePill,
  EmptyState,
  LateBadge,
  Notice,
  StudentStateBadge,
  primaryBtnClass,
  secondaryBtnClass,
  useNow,
} from "@/components/ClassAssignmentUI";
import { ApiError } from "@/lib/api";
import {
  ALLOWED_TYPE_LABELS,
  ClassAssignment,
  MAX_SUBMISSION_BYTES,
  acceptAttribute,
  classifyFile,
  downloadMySubmission,
  getStudentClassAssignment,
  isPastDeadline,
  listStudentAssignmentComments,
  postStudentAssignmentComment,
  submitClassAssignment,
} from "@/lib/classAssignmentApi";
import { formatDateTime, formatFileSize } from "@/lib/format";
import type { PeerGroupSettings } from "@/lib/peerGroupApi";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentAssignmentDetailPage() {
  const params = useParams<{ id: string }>();
  const id = params.id;
  const now = useNow();
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [assignment, setAssignment] = useState<ClassAssignment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState("");
  const [dragging, setDragging] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  // Preview of the file submitted during this visit (object URL), so the
  // student immediately sees the image they just handed in.
  const [justSubmittedPreview, setJustSubmittedPreview] = useState<string | null>(
    null
  );
  // Peer review / group settings (null until loaded or unavailable).
  // For group assignments the individual submit box is replaced by a
  // pointer to the group panel below.
  const [peerGroupSettings, setPeerGroupSettings] =
    useState<PeerGroupSettings | null>(null);

  useEffect(() => {
    let active = true;
    getStudentClassAssignment(id)
      .then((data) => {
        if (active) setAssignment(data.assignment);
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
  }, [id]);

  // Revoke object URLs when they are replaced / the page unmounts.
  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);
  useEffect(() => {
    return () => {
      if (justSubmittedPreview) URL.revokeObjectURL(justSubmittedPreview);
    };
  }, [justSubmittedPreview]);

  function validateAndSelect(file: File | null) {
    setFileError("");
    setNotice("");
    if (!file || !assignment) return;

    const kind = classifyFile(file);
    if (!kind || !assignment.allowedTypes.includes(kind)) {
      setSelectedFile(null);
      setPreviewUrl(null);
      setFileError(
        `“${file.name}” is not an allowed file type for this assignment. Please upload ${assignment.allowedTypes
          .map((t) => ALLOWED_TYPE_LABELS[t])
          .join(" or ")}.`
      );
      return;
    }
    if (file.size > MAX_SUBMISSION_BYTES) {
      setSelectedFile(null);
      setPreviewUrl(null);
      setFileError(
        `“${file.name}” is ${formatFileSize(file.size)}. The maximum upload size is 20 MB — please compress the file and try again.`
      );
      return;
    }
    if (file.size === 0) {
      setSelectedFile(null);
      setPreviewUrl(null);
      setFileError(`“${file.name}” appears to be empty. Please choose a valid file.`);
      return;
    }
    setSelectedFile(file);
    setPreviewUrl(kind === "image" ? URL.createObjectURL(file) : null);
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragging(false);
    validateAndSelect(event.dataTransfer.files?.[0] ?? null);
  }

  async function handleSubmit() {
    if (!assignment || !selectedFile) return;
    setSubmitting(true);
    setFileError("");
    setNotice("");
    try {
      const { submission } = await submitClassAssignment(id, selectedFile);
      const submittedAt = new Date().toISOString();
      setAssignment((current) =>
        current
          ? {
              ...current,
              mySubmission: submission ?? {
                id: current.mySubmission?.id ?? "",
                fileName: selectedFile.name,
                mimeType: selectedFile.type,
                fileSize: selectedFile.size,
                submittedAt,
                isLate: isPastDeadline(current.deadline),
                status: "submitted",
                marks: null,
                feedback: null,
              },
            }
          : current
      );
      if (previewUrl) setJustSubmittedPreview(previewUrl);
      setSelectedFile(null);
      setPreviewUrl(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      setNotice(
        isPastDeadline(assignment.deadline)
          ? "Your work was submitted late and has been recorded as late."
          : "Submitted successfully. Your faculty can now view and grade your work."
      );
    } catch (err) {
      setFileError(
        err instanceof ApiError
          ? err.message
          : "Submission failed. Please check your connection and try again."
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDownload() {
    if (!assignment?.mySubmission) return;
    setDownloading(true);
    setError("");
    try {
      await downloadMySubmission(id, assignment.mySubmission.fileName);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to download your file."
      );
    } finally {
      setDownloading(false);
    }
  }

  const pastDeadline = assignment ? isPastDeadline(assignment.deadline, now) : false;
  const closed = assignment?.status === "closed";
  const canSubmit = Boolean(
    assignment && !closed && (!pastDeadline || assignment.allowLate)
  );
  const submission = assignment?.mySubmission ?? null;
  const graded =
    submission !== null &&
    (submission.marks !== null ||
      submission.status === "graded" ||
      submission.status === "returned");

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Class Assignments" links={STUDENT_LINKS}>
        <Link
          href="/student/assignments"
          className="mb-4 inline-block text-sm font-medium text-primary hover:underline"
        >
          ← All assignments
        </Link>

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        {loading ? (
          <p className="text-sm text-muted">Loading assignment…</p>
        ) : !assignment ? (
          <EmptyState
            title="Assignment not found"
            description="This assignment may have been removed, or it is not available for your subjects."
          />
        ) : (
          <>
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-[1.6fr_1fr]">
            {/* Assignment brief */}
            <section className="relative overflow-hidden rounded-lg border border-border bg-background p-5 sm:p-6">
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
                <StudentStateBadge assignment={assignment} now={now} />
              </div>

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
                  Allowed files{" "}
                  <span className="font-semibold text-foreground">
                    {assignment.allowedTypes
                      .map((t) => ALLOWED_TYPE_LABELS[t])
                      .join(" · ")}
                  </span>
                </span>
              </div>

              <h3 className="mt-6 text-sm font-semibold uppercase tracking-wide text-muted">
                Instructions
              </h3>
              <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                {assignment.instructions ||
                  "No additional instructions were provided for this assignment."}
              </p>


              {assignment.rubric && assignment.rubric.length > 0 && (
                <div className="mt-6">
                  <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">
                    Grading Rubric
                  </h3>
                  <div className="mt-2 overflow-x-auto rounded-md border border-border">
                    <table className="min-w-full border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border bg-surface-muted/70 text-left">
                          <th scope="col" className="px-4 py-2.5 font-semibold text-foreground">
                            Criterion
                          </th>
                          <th scope="col" className="px-4 py-2.5 text-right font-semibold text-foreground">
                            Points
                          </th>
                          {graded && (
                            <th scope="col" className="px-4 py-2.5 text-right font-semibold text-foreground">
                              Your score
                            </th>
                          )}
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {assignment.rubric.map((criterion, index) => {
                          const scores = submission?.rubricScores ?? [];
                          const match =
                            scores.find((score) => score.criterion === criterion.criterion) ??
                            scores[index];
                          return (
                            <tr key={`${criterion.criterion}-${index}`}>
                              <td className="px-4 py-2.5 text-foreground">{criterion.criterion}</td>
                              <td className="px-4 py-2.5 text-right tabular-nums text-muted">
                                {criterion.points}
                              </td>
                              {graded && (
                                <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-foreground">
                                  {match ? match.score : "—"}
                                </td>
                              )}
                            </tr>
                          );
                        })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t-2 border-border bg-surface-muted/70">
                          <th scope="row" className="px-4 py-2.5 text-left font-semibold text-foreground">
                            Total
                          </th>
                          <td className="px-4 py-2.5 text-right font-semibold tabular-nums text-foreground">
                            {assignment.maxMarks}
                          </td>
                          {graded && (
                            <td className="px-4 py-2.5 text-right font-bold tabular-nums text-foreground">
                              {submission?.marks !== null && submission?.marks !== undefined
                                ? submission.marks
                                : "—"}
                            </td>
                          )}
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                  {!graded && (
                    <p className="mt-1.5 text-xs text-muted">
                      Your work will be marked against these criteria.
                    </p>
                  )}
                </div>
              )}

              {graded && submission && (
                <div className="mt-6 rounded-lg border border-success/30 bg-success/5 p-5">
                  <span className="section-label">Your Result</span>
                  <p className="mt-2 text-2xl font-bold text-foreground">
                    {submission.marks !== null
                      ? `${submission.marks} / ${assignment.maxMarks}`
                      : "Returned"}
                    <span className="ml-2 align-middle text-sm font-medium text-success">
                      Graded
                    </span>
                  </p>
                  {submission.feedback && (
                    <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                      <span className="font-semibold">Faculty feedback: </span>
                      {submission.feedback}
                    </p>
                  )}
                </div>
              )}
            </section>

            {/* Submission panel (group assignments submit via the
                group panel below — one submission per group) */}
            {peerGroupSettings && peerGroupSettings.groupMode !== "none" ? (
              <section className="h-fit rounded-lg border border-accent/40 bg-accent/5 p-5 sm:p-6">
                <span className="section-label">Group assignment</span>
                <p className="mt-2 text-sm leading-relaxed text-foreground">
                  This is a group assignment — one submission counts for
                  your whole group. Join your group and submit from the{" "}
                  <span className="font-semibold">Your group</span> panel
                  below.
                </p>
              </section>
            ) : (
            <section className="h-fit rounded-lg border border-border bg-background p-5 sm:p-6">
              <span className="section-label">Your Submission</span>

              {submission ? (
                <div className="mt-3 rounded-md border border-border bg-surface-muted/60 p-4">
                  {justSubmittedPreview &&
                  submission.mimeType.startsWith("image/") ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={justSubmittedPreview}
                      alt={`Preview of ${submission.fileName}`}
                      className="mb-3 max-h-56 w-full rounded-md object-contain"
                    />
                  ) : (
                    <p aria-hidden="true" className="mb-2 text-2xl">
                      {submission.mimeType.startsWith("image/")
                        ? "🖼"
                        : submission.mimeType.includes("presentation") ||
                            /\.pptx?$/i.test(submission.fileName)
                          ? "📊"
                          : "📄"}
                    </p>
                  )}
                  <p className="break-all text-sm font-semibold text-foreground">
                    {submission.fileName}
                  </p>
                  <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span>{formatFileSize(submission.fileSize)}</span>
                    <span>Submitted {formatDateTime(submission.submittedAt)}</span>
                    {submission.isLate && <LateBadge />}
                  </p>
                  <button
                    type="button"
                    onClick={handleDownload}
                    disabled={downloading}
                    className={`${secondaryBtnClass} mt-3 w-full`}
                  >
                    {downloading ? "Preparing download…" : "Download my file"}
                  </button>
                  {submission.possibleDuplicate && (
                    <p
                      role="alert"
                      className="mt-3 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-xs leading-relaxed text-warning"
                    >
                      <span className="font-semibold">Possible duplicate: </span>
                      this file looks identical to another submission. If you
                      uploaded the wrong file, resubmit your own work, or
                      explain in the comments below.
                    </p>
                  )}
                </div>
              ) : (
                <p className="mt-3 text-sm text-muted">
                  You have not submitted anything for this assignment yet.
                </p>
              )}

              <div className="mt-5 border-t border-border pt-5">
                {closed ? (
                  <Notice kind="info">
                    This assignment is closed, so submissions are no longer
                    accepted.
                  </Notice>
                ) : pastDeadline && !assignment.allowLate ? (
                  <Notice kind="error">
                    The deadline has passed and late submissions are not
                    allowed for this assignment, so you can no longer{" "}
                    {submission ? "resubmit" : "submit"}.
                  </Notice>
                ) : (
                  <>
                    {pastDeadline && assignment.allowLate && (
                      <Notice kind="info">
                        The deadline has passed. Late submissions are allowed,
                        and your work will be marked “Late”.
                      </Notice>
                    )}
                    <div
                      role="button"
                      tabIndex={0}
                      aria-label="Choose a file to upload, or drop a file here"
                      onClick={() => fileInputRef.current?.click()}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" || event.key === " ") {
                          event.preventDefault();
                          fileInputRef.current?.click();
                        }
                      }}
                      onDragOver={(event) => {
                        event.preventDefault();
                        setDragging(true);
                      }}
                      onDragLeave={() => setDragging(false)}
                      onDrop={handleDrop}
                      className={`cursor-pointer rounded-lg border-2 border-dashed px-4 py-8 text-center transition-colors ${
                        dragging
                          ? "border-accent bg-accent/5"
                          : "border-border-strong hover:border-primary/50 hover:bg-primary/5"
                      }`}
                    >
                      <p aria-hidden="true" className="text-3xl">
                        ⬆
                      </p>
                      <p className="mt-2 text-sm font-semibold text-foreground">
                        Drag and drop your file here
                      </p>
                      <p className="mt-1 text-xs text-muted">
                        or click to browse ·{" "}
                        {assignment.allowedTypes
                          .map((t) => ALLOWED_TYPE_LABELS[t])
                          .join(", ")}{" "}
                        · up to 20 MB
                      </p>
                    </div>
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept={acceptAttribute(assignment.allowedTypes)}
                      className="sr-only"
                      aria-label="Assignment file"
                      onChange={(event) =>
                        validateAndSelect(event.target.files?.[0] ?? null)
                      }
                    />

                    {fileError && (
                      <p role="alert" className="mt-3 text-sm text-danger">
                        {fileError}
                      </p>
                    )}

                    {!selectedFile && (
                      <div className="mt-4">
                        <button
                          type="button"
                          disabled
                          aria-describedby="submit-assignment-hint"
                          className={primaryBtnClass}
                        >
                          {submission
                            ? "Resubmit assignment"
                            : "Submit assignment"}
                        </button>
                        <p
                          id="submit-assignment-hint"
                          className="mt-2 text-xs text-muted"
                        >
                          Choose a valid file above to enable submission.
                        </p>
                      </div>
                    )}

                    {selectedFile && (
                      <div className="mt-4 rounded-md border border-primary/30 bg-primary/5 p-4">
                        {previewUrl && (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={previewUrl}
                            alt={`Preview of ${selectedFile.name}`}
                            className="mb-3 max-h-56 w-full rounded-md object-contain"
                          />
                        )}
                        <p className="break-all text-sm font-semibold text-foreground">
                          {selectedFile.name}
                        </p>
                        <p className="mt-0.5 text-xs text-muted">
                          {formatFileSize(selectedFile.size)} · ready to submit
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={handleSubmit}
                            disabled={submitting || !canSubmit}
                            className={primaryBtnClass}
                          >
                            {submitting
                              ? "Submitting…"
                              : submission
                                ? "Resubmit assignment"
                                : "Submit assignment"}
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedFile(null);
                              setPreviewUrl(null);
                              if (fileInputRef.current)
                                fileInputRef.current.value = "";
                            }}
                            disabled={submitting}
                            className={secondaryBtnClass}
                          >
                            Remove file
                          </button>
                        </div>
                        {submission && !pastDeadline && (
                          <p className="mt-2 text-xs text-muted">
                            Resubmitting replaces your previous file. You can
                            resubmit until the deadline.
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}
              </div>
            </section>
            )}
          </div>

          {/* Peer review + group work (hidden when both are off) */}
          <StudentPeerGroupPanel
            assignment={assignment}
            onSettingsLoaded={setPeerGroupSettings}
            onGroupSubmitted={() => {
              getStudentClassAssignment(id)
                .then((data) => setAssignment(data.assignment))
                .catch(() => undefined);
            }}
          />

          {/* Comments with faculty */}
          <section className="mt-6 rounded-lg border border-border bg-background p-5 sm:p-6">
            <span className="section-label">Comments</span>
            <h3 className="mt-1 text-base font-bold tracking-tight text-foreground">
              Ask your faculty
            </h3>
            <p className="mb-4 mt-1 text-sm text-muted">
              Questions about this assignment, or a reply to faculty feedback —
              only you and your faculty can see this thread.
            </p>
            <CommentThread
              key={id}
              load={async () =>
                (await listStudentAssignmentComments(id)).comments
              }
              post={async (body) =>
                (await postStudentAssignmentComment(id, body)).comment
              }
              placeholder="Write a comment for your faculty…"
              emptyText="No comments yet. Ask a question or add a note about your submission."
            />
          </section>
          </>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
