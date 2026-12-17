"use client";

/**
 * Peer review + group assignment panels for Class Assignments
 * (Canvas-style; backend migration 028, lib/peerGroupApi.ts).
 *
 * StaffPeerGroupPanel: enable peer review / group mode per assignment,
 * create groups and manage the group roster, allocate anonymous peer
 * reviewers, see peer scores next to staff marks, grade the one group
 * submission.
 *
 * StudentPeerGroupPanel: join/create a group (self sign-up), see the
 * group roster, submit one file for the whole group, and jump to the
 * anonymous peer-review page. Renders nothing when both features are
 * off, so ordinary assignments look unchanged.
 *
 * Deploy-before-migration: when the API reports available:false the
 * staff panel shows a gentle note and the student panel stays hidden.
 */

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Notice,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from "@/components/ClassAssignmentUI";
import { ApiError } from "@/lib/api";
import {
  ALLOWED_TYPE_LABELS,
  ClassAssignment,
  MAX_SUBMISSION_BYTES,
  acceptAttribute,
  classifyFile,
  downloadSubmissionFile,
  gradeSubmission,
  toDateTimeLocalValue,
} from "@/lib/classAssignmentApi";
import {
  AssignmentGroup,
  GroupMode,
  PeerGroupSettings,
  StaffPeerGroupOverview,
  StaffPeerReviewsResult,
  StudentPeerGroupOverview,
  addStaffGroupMember,
  allocatePeerReviews,
  createStaffGroup,
  createStudentGroup,
  deleteStaffGroup,
  downloadGroupSubmission,
  getStaffPeerGroup,
  getStaffPeerReviews,
  getStudentPeerGroup,
  joinStudentGroup,
  leaveStudentGroup,
  removeStaffGroupMember,
  submitGroupAssignment,
  updatePeerGroupSettings,
} from "@/lib/peerGroupApi";
import { formatDateTime, formatFileSize } from "@/lib/format";

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : fallback;
}

const GROUP_MODE_LABELS: Record<GroupMode, string> = {
  none: "Individual assignment (no groups)",
  staff_assigned: "Group assignment — faculty assigns groups",
  self_signup: "Group assignment — students sign up",
};

function PanelShell({
  eyebrow,
  title,
  children,
}: {
  eyebrow: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="relative mt-6 overflow-hidden rounded-lg border border-border bg-background p-5 sm:p-6">
      <span
        aria-hidden="true"
        className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-accent to-primary"
      />
      <span className="section-label">{eyebrow}</span>
      <h3 className="mt-1 text-lg font-bold tracking-tight text-foreground">
        {title}
      </h3>
      {children}
    </section>
  );
}

function GroupSubmissionLine({
  group,
  maxMarks,
}: {
  group: AssignmentGroup;
  maxMarks: number;
}) {
  if (!group.submission) {
    return <p className="mt-2 text-sm text-muted">Not submitted yet.</p>;
  }
  const submission = group.submission;
  return (
    <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-muted">
      <span className="break-all font-medium text-foreground">
        {submission.fileName}
      </span>
      <span>{formatFileSize(submission.fileSize)}</span>
      <span>{formatDateTime(submission.submittedAt)}</span>
      {submission.submittedByName && (
        <span>by {submission.submittedByName}</span>
      )}
      {submission.isLate && (
        <span className="rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] font-semibold text-warning">
          Late
        </span>
      )}
      {submission.marks !== null && (
        <span className="font-semibold text-success">
          {submission.marks} / {maxMarks}
        </span>
      )}
      {group.peerReviewCount > 0 && (
        <span>
          Peer average{" "}
          <span className="font-semibold text-foreground">
            {group.peerAverageScore === null
              ? "—"
              : `${group.peerAverageScore} / ${maxMarks}`}
          </span>{" "}
          ({group.peerCompletedCount}/{group.peerReviewCount} reviews)
        </span>
      )}
    </p>
  );
}

/* ------------------------------------------------------------------ */
/* Staff panel                                                         */
/* ------------------------------------------------------------------ */

export function StaffPeerGroupPanel({
  assignmentId,
  maxMarks,
  onGraded,
}: {
  assignmentId: string;
  maxMarks: number;
  /** Called after grading a group submission so the roster refreshes. */
  onGraded?: () => void;
}) {
  const [overview, setOverview] = useState<StaffPeerGroupOverview | null>(
    null
  );
  const [peerReviews, setPeerReviews] =
    useState<StaffPeerReviewsResult | null>(null);
  const [showPeerScores, setShowPeerScores] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [form, setForm] = useState<PeerGroupSettings | null>(null);
  const [peerDeadlineInput, setPeerDeadlineInput] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [newGroupMembers, setNewGroupMembers] = useState<string[]>([]);
  const [addMemberSelection, setAddMemberSelection] = useState<
    Record<string, string>
  >({});
  const [groupMarks, setGroupMarks] = useState<Record<string, string>>({});
  const [groupFeedback, setGroupFeedback] = useState<Record<string, string>>(
    {}
  );

  const applyOverview = useCallback((data: StaffPeerGroupOverview) => {
    setOverview(data);
    setForm(data.settings);
    setPeerDeadlineInput(
      data.settings.peerReviewDeadline
        ? toDateTimeLocalValue(data.settings.peerReviewDeadline)
        : ""
    );
  }, []);

  const load = useCallback(async () => {
    const data = await getStaffPeerGroup(assignmentId);
    applyOverview(data);
    return data;
  }, [assignmentId, applyOverview]);

  useEffect(() => {
    let active = true;
    getStaffPeerGroup(assignmentId)
      .then((data) => {
        if (active) applyOverview(data);
      })
      .catch((err) => {
        if (active)
          setError(errorMessage(err, "Unable to load peer review / groups."));
      });
    return () => {
      active = false;
    };
  }, [assignmentId, applyOverview]);

  async function run(key: string, action: () => Promise<string>) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const message = await action();
      await load();
      if (message) setNotice(message);
    } catch (err) {
      setError(errorMessage(err, "Something went wrong. Please try again."));
    } finally {
      setBusy("");
    }
  }

  if (!overview || !form) {
    return error ? (
      <div className="mt-6">
        <Notice kind="error">{error}</Notice>
      </div>
    ) : null;
  }

  if (!overview.available) {
    return (
      <PanelShell eyebrow="Peer review & groups" title="Coming with the next update">
        <p className="mt-2 text-sm text-muted">
          Peer review and group assignments are not available on this
          deployment yet. They will appear here once the latest database
          update is applied — existing assignments are unaffected.
        </p>
      </PanelShell>
    );
  }

  const settings = overview.settings;

  return (
    <PanelShell eyebrow="Peer review & groups" title="Peer review and group work">
      {error && (
        <div className="mt-3">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {notice && (
        <div className="mt-3">
          <Notice kind="success">{notice}</Notice>
        </div>
      )}

      {/* Settings */}
      <div className="mt-4 grid grid-cols-1 gap-4 rounded-lg border border-border bg-surface-muted/40 p-4 md:grid-cols-2">
        <div>
          <label className="flex cursor-pointer items-start gap-2.5 text-sm">
            <input
              type="checkbox"
              checked={form.peerReviewEnabled}
              onChange={(e) =>
                setForm({ ...form, peerReviewEnabled: e.target.checked })
              }
              className="mt-0.5 h-4 w-4 accent-[#b8862c]"
            />
            <span>
              <span className="font-semibold text-foreground">
                Anonymous peer review
              </span>
              <span className="block text-xs text-muted">
                Students review classmates&apos; submissions anonymously
                against the rubric (or an overall score when there is no
                rubric). Nobody reviews their own work.
              </span>
            </span>
          </label>
          <div className="mt-3 grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="pg-reviews-per" className={labelClass}>
                Reviews per submission
              </label>
              <input
                id="pg-reviews-per"
                type="number"
                min={1}
                max={10}
                value={form.reviewsPerSubmission}
                disabled={!form.peerReviewEnabled}
                onChange={(e) =>
                  setForm({
                    ...form,
                    reviewsPerSubmission: Number(e.target.value),
                  })
                }
                className={inputClass}
              />
            </div>
            <div>
              <label htmlFor="pg-peer-deadline" className={labelClass}>
                Peer review deadline
              </label>
              <input
                id="pg-peer-deadline"
                type="datetime-local"
                value={peerDeadlineInput}
                disabled={!form.peerReviewEnabled}
                onChange={(e) => setPeerDeadlineInput(e.target.value)}
                className={inputClass}
              />
            </div>
          </div>
        </div>
        <div>
          <label htmlFor="pg-group-mode" className={labelClass}>
            Group assignment
          </label>
          <select
            id="pg-group-mode"
            value={form.groupMode}
            onChange={(e) =>
              setForm({ ...form, groupMode: e.target.value as GroupMode })
            }
            className={inputClass}
          >
            {(Object.keys(GROUP_MODE_LABELS) as GroupMode[]).map((mode) => (
              <option key={mode} value={mode}>
                {GROUP_MODE_LABELS[mode]}
              </option>
            ))}
          </select>
          <div className="mt-3">
            <label htmlFor="pg-max-size" className={labelClass}>
              Max group size
            </label>
            <input
              id="pg-max-size"
              type="number"
              min={2}
              max={20}
              value={form.maxGroupSize}
              disabled={form.groupMode === "none"}
              onChange={(e) =>
                setForm({ ...form, maxGroupSize: Number(e.target.value) })
              }
              className={`${inputClass} w-28`}
            />
            <p className="mt-1 text-xs text-muted">
              One submission per group; every member sees the same marks
              and feedback.
            </p>
          </div>
        </div>
        <div className="md:col-span-2">
          <button
            type="button"
            disabled={busy !== ""}
            className={primaryBtnClass}
            onClick={() =>
              run("settings", async () => {
                await updatePeerGroupSettings(assignmentId, {
                  ...form,
                  peerReviewDeadline: peerDeadlineInput
                    ? new Date(peerDeadlineInput).toISOString()
                    : null,
                });
                return "Peer review / group settings saved.";
              })
            }
          >
            {busy === "settings" ? "Saving…" : "Save settings"}
          </button>
        </div>
      </div>

      {/* Peer allocation + scores */}
      {settings.peerReviewEnabled && (
        <div className="mt-5">
          <div className="flex flex-wrap items-center gap-3">
            <h4 className="text-sm font-semibold uppercase tracking-wide text-muted">
              Peer reviewers
            </h4>
            <span className="text-sm text-muted">
              {overview.peer.allocatedCount} allocated ·{" "}
              {overview.peer.completedCount} completed ·{" "}
              {overview.peer.submissionCount} submissions under review
            </span>
            <span className="ml-auto flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy !== ""}
                className={secondaryBtnClass}
                onClick={() =>
                  run("allocate", async () => {
                    const result = await allocatePeerReviews(assignmentId);
                    setPeerReviews(null);
                    return result.createdCount > 0
                      ? `Allocated ${result.createdCount} new peer review(s). Reviewers were notified.`
                      : "Reviewers are already fully allocated — nothing new to add.";
                  })
                }
              >
                {busy === "allocate"
                  ? "Allocating…"
                  : overview.peer.allocatedCount > 0
                    ? "Allocate for new submissions"
                    : "Allocate reviewers"}
              </button>
              <button
                type="button"
                disabled={busy !== ""}
                className={secondaryBtnClass}
                onClick={async () => {
                  if (showPeerScores) {
                    setShowPeerScores(false);
                    return;
                  }
                  setBusy("scores");
                  setError("");
                  try {
                    setPeerReviews(await getStaffPeerReviews(assignmentId));
                    setShowPeerScores(true);
                  } catch (err) {
                    setError(
                      errorMessage(err, "Unable to load peer scores.")
                    );
                  } finally {
                    setBusy("");
                  }
                }}
              >
                {busy === "scores"
                  ? "Loading…"
                  : showPeerScores
                    ? "Hide peer scores"
                    : "View peer scores"}
              </button>
            </span>
          </div>
          <p className="mt-1 text-xs text-muted">
            Allocation is balanced and anonymous — students never see
            whose work they are reviewing. Re-allocating only tops up
            new submissions; completed reviews are kept.
          </p>

          {showPeerScores && peerReviews && (
            <div className="mt-3 space-y-4">
              {peerReviews.perSubmission.length === 0 ? (
                <p className="text-sm text-muted">
                  No peer reviews allocated yet.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-md border border-border">
                    <table className="min-w-full border-collapse text-sm">
                      <thead>
                        <tr className="border-b border-border bg-surface-muted/70 text-left">
                          <th scope="col" className="px-4 py-2.5 font-semibold">Submission</th>
                          <th scope="col" className="px-4 py-2.5 text-right font-semibold">Peer average</th>
                          <th scope="col" className="px-4 py-2.5 text-right font-semibold">Reviews</th>
                          <th scope="col" className="px-4 py-2.5 text-right font-semibold">Your marks</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {peerReviews.perSubmission.map((row) => (
                          <tr key={row.submissionId}>
                            <td className="px-4 py-2.5 text-foreground">
                              {row.groupName
                                ? `${row.groupName} (${row.revieweeName ?? "group"})`
                                : (row.revieweeName ?? "Student")}
                            </td>
                            <td className="px-4 py-2.5 text-right font-semibold tabular-nums">
                              {row.averageScore === null
                                ? "—"
                                : `${row.averageScore} / ${maxMarks}`}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-muted">
                              {row.completedCount}/{row.reviewCount}
                            </td>
                            <td className="px-4 py-2.5 text-right tabular-nums text-muted">
                              {row.staffMarks === null
                                ? "—"
                                : `${row.staffMarks} / ${maxMarks}`}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ul className="space-y-2">
                    {peerReviews.reviews.map((review) => (
                      <li
                        key={review.id}
                        className="rounded-md border border-border bg-surface-muted/40 px-4 py-3 text-sm"
                      >
                        <span className="font-medium text-foreground">
                          {review.reviewerName}
                        </span>{" "}
                        <span className="text-muted">
                          → {review.groupName ?? review.revieweeName ?? "student"} ·{" "}
                          {review.status === "completed"
                            ? `${review.totalScore} / ${maxMarks}`
                            : "pending"}
                        </span>
                        {review.rubricScores.length > 0 && (
                          <span className="mt-1 block text-xs text-muted">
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
                </>
              )}
            </div>
          )}
        </div>
      )}

      {/* Groups roster */}
      {settings.groupMode !== "none" && (
        <div className="mt-6">
          <h4 className="text-sm font-semibold uppercase tracking-wide text-muted">
            Group roster
          </h4>
          <p className="mt-1 text-xs text-muted">
            {overview.groups.length} group
            {overview.groups.length === 1 ? "" : "s"} ·{" "}
            {overview.ungroupedStudents.length} student
            {overview.ungroupedStudents.length === 1 ? "" : "s"} not in a
            group yet
            {settings.groupMode === "self_signup"
              ? " · students can also create and join groups themselves"
              : ""}
            .
          </p>

          <div className="mt-3 grid grid-cols-1 gap-4 lg:grid-cols-2">
            {overview.groups.map((group) => (
              <article
                key={group.id}
                className="rounded-lg border border-border bg-surface-muted/30 p-4"
              >
                <div className="flex flex-wrap items-center gap-2">
                  <h5 className="font-semibold text-foreground">{group.name}</h5>
                  <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent-hover">
                    {group.memberCount}/{settings.maxGroupSize} members
                  </span>
                  {group.submission ? (
                    <span className="rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
                      Submitted
                    </span>
                  ) : (
                    <span className="rounded-full border border-border bg-background px-2 py-0.5 text-[11px] font-semibold text-muted">
                      Not submitted
                    </span>
                  )}
                  {!group.submission && (
                    <button
                      type="button"
                      disabled={busy !== ""}
                      className="ml-auto text-xs font-medium text-danger hover:underline disabled:opacity-60"
                      onClick={() =>
                        run(`delete-${group.id}`, async () => {
                          await deleteStaffGroup(assignmentId, group.id);
                          return `Group "${group.name}" deleted.`;
                        })
                      }
                    >
                      Delete group
                    </button>
                  )}
                </div>
                <ul className="mt-2 space-y-1 text-sm">
                  {group.members.map((member) => (
                    <li
                      key={member.studentId}
                      className="flex items-center gap-2 text-foreground"
                    >
                      <span>
                        {member.fullName}
                        {member.role === "leader" && (
                          <span className="ml-1.5 text-xs font-medium text-accent-hover">
                            leader
                          </span>
                        )}
                        {member.registerNumber && (
                          <span className="ml-1.5 text-xs text-muted">
                            {member.registerNumber}
                          </span>
                        )}
                      </span>
                      <button
                        type="button"
                        disabled={busy !== ""}
                        aria-label={`Remove ${member.fullName} from ${group.name}`}
                        className="ml-auto text-xs text-muted hover:text-danger disabled:opacity-60"
                        onClick={() =>
                          run(`remove-${member.studentId}`, async () => {
                            await removeStaffGroupMember(
                              assignmentId,
                              group.id,
                              member.studentId
                            );
                            return `${member.fullName} removed from ${group.name}.`;
                          })
                        }
                      >
                        Remove
                      </button>
                    </li>
                  ))}
                  {group.members.length === 0 && (
                    <li className="text-muted">No members yet.</li>
                  )}
                </ul>
                {!group.isFull && overview.ungroupedStudents.length > 0 && (
                  <div className="mt-3 flex gap-2">
                    <select
                      aria-label={`Add a student to ${group.name}`}
                      value={addMemberSelection[group.id] ?? ""}
                      onChange={(e) =>
                        setAddMemberSelection({
                          ...addMemberSelection,
                          [group.id]: e.target.value,
                        })
                      }
                      className={`${inputClass} flex-1`}
                    >
                      <option value="">Add a student…</option>
                      {overview.ungroupedStudents.map((student) => (
                        <option key={student.studentId} value={student.studentId}>
                          {student.fullName}
                          {student.registerNumber
                            ? ` (${student.registerNumber})`
                            : ""}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busy !== "" || !addMemberSelection[group.id]}
                      className={secondaryBtnClass}
                      onClick={() =>
                        run(`add-${group.id}`, async () => {
                          await addStaffGroupMember(
                            assignmentId,
                            group.id,
                            addMemberSelection[group.id]
                          );
                          setAddMemberSelection({
                            ...addMemberSelection,
                            [group.id]: "",
                          });
                          return `Student added to ${group.name}.`;
                        })
                      }
                    >
                      Add
                    </button>
                  </div>
                )}
                <GroupSubmissionLine group={group} maxMarks={maxMarks} />
                {group.submission && (
                  <div className="mt-3 border-t border-border pt-3">
                    <div className="flex flex-wrap items-end gap-2">
                      <button
                        type="button"
                        disabled={busy !== ""}
                        className={secondaryBtnClass}
                        onClick={() =>
                          run(`download-${group.id}`, async () => {
                            await downloadSubmissionFile(
                              assignmentId,
                              group.submission!.id,
                              group.submission!.fileName
                            );
                            return "";
                          })
                        }
                      >
                        Download
                      </button>
                      <div>
                        <label
                          htmlFor={`pg-marks-${group.id}`}
                          className={labelClass}
                        >
                          Group marks / {maxMarks}
                        </label>
                        <input
                          id={`pg-marks-${group.id}`}
                          type="number"
                          min={0}
                          max={maxMarks}
                          step="0.5"
                          value={
                            groupMarks[group.id] ??
                            (group.submission.marks === null
                              ? ""
                              : String(group.submission.marks))
                          }
                          onChange={(e) =>
                            setGroupMarks({
                              ...groupMarks,
                              [group.id]: e.target.value,
                            })
                          }
                          className={`${inputClass} w-28`}
                        />
                      </div>
                      <div className="min-w-40 flex-1">
                        <label
                          htmlFor={`pg-feedback-${group.id}`}
                          className={labelClass}
                        >
                          Feedback for the group
                        </label>
                        <input
                          id={`pg-feedback-${group.id}`}
                          type="text"
                          value={
                            groupFeedback[group.id] ??
                            group.submission.feedback ??
                            ""
                          }
                          onChange={(e) =>
                            setGroupFeedback({
                              ...groupFeedback,
                              [group.id]: e.target.value,
                            })
                          }
                          className={inputClass}
                        />
                      </div>
                      <button
                        type="button"
                        disabled={busy !== ""}
                        className={primaryBtnClass}
                        onClick={() =>
                          run(`grade-${group.id}`, async () => {
                            const marksInput =
                              groupMarks[group.id] ??
                              (group.submission!.marks === null
                                ? ""
                                : String(group.submission!.marks));
                            const marks = Number(marksInput);
                            if (
                              marksInput === "" ||
                              !Number.isFinite(marks) ||
                              marks < 0 ||
                              marks > maxMarks
                            ) {
                              throw new ApiError(
                                `Enter group marks between 0 and ${maxMarks}.`,
                                400
                              );
                            }
                            await gradeSubmission(
                              assignmentId,
                              group.submission!.id,
                              {
                                marks,
                                feedback:
                                  groupFeedback[group.id] ??
                                  group.submission!.feedback ??
                                  undefined,
                              }
                            );
                            onGraded?.();
                            return `${group.name} graded — all members see the same marks.`;
                          })
                        }
                      >
                        {busy === `grade-${group.id}` ? "Saving…" : "Grade group"}
                      </button>
                    </div>
                  </div>
                )}
              </article>
            ))}
          </div>

          {/* Create group */}
          <div className="mt-4 rounded-lg border border-dashed border-border-strong p-4">
            <h5 className="text-sm font-semibold text-foreground">
              Create a group
            </h5>
            <div className="mt-2 flex flex-wrap gap-2">
              <input
                type="text"
                value={newGroupName}
                onChange={(e) => setNewGroupName(e.target.value)}
                placeholder="Group name, e.g. Team Alpha"
                aria-label="New group name"
                className={`${inputClass} min-w-52 flex-1`}
              />
              <button
                type="button"
                disabled={busy !== "" || !newGroupName.trim()}
                className={primaryBtnClass}
                onClick={() =>
                  run("create-group", async () => {
                    await createStaffGroup(assignmentId, {
                      name: newGroupName.trim(),
                      memberIds: newGroupMembers,
                    });
                    setNewGroupName("");
                    setNewGroupMembers([]);
                    return "Group created.";
                  })
                }
              >
                {busy === "create-group" ? "Creating…" : "Create group"}
              </button>
            </div>
            {overview.ungroupedStudents.length > 0 && (
              <fieldset className="mt-3">
                <legend className="text-xs font-semibold uppercase tracking-wide text-muted">
                  Add students now (optional, max {settings.maxGroupSize})
                </legend>
                <div className="mt-2 flex max-h-40 flex-wrap gap-2 overflow-y-auto">
                  {overview.ungroupedStudents.map((student) => {
                    const checked = newGroupMembers.includes(student.studentId);
                    return (
                      <label
                        key={student.studentId}
                        className={`flex cursor-pointer items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium ${
                          checked
                            ? "border-accent bg-accent/10 text-foreground"
                            : "border-border bg-background text-muted"
                        }`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setNewGroupMembers(
                              e.target.checked
                                ? [...newGroupMembers, student.studentId]
                                : newGroupMembers.filter(
                                    (id) => id !== student.studentId
                                  )
                            )
                          }
                          className="h-3.5 w-3.5 accent-[#b8862c]"
                        />
                        {student.fullName}
                      </label>
                    );
                  })}
                </div>
              </fieldset>
            )}
          </div>
        </div>
      )}
    </PanelShell>
  );
}

/* ------------------------------------------------------------------ */
/* Student panel                                                       */
/* ------------------------------------------------------------------ */

export function StudentPeerGroupPanel({
  assignment,
  onSettingsLoaded,
  onGroupSubmitted,
}: {
  assignment: ClassAssignment;
  /** Lets the page hide the individual submit box for group work. */
  onSettingsLoaded?: (settings: PeerGroupSettings | null) => void;
  onGroupSubmitted?: () => void;
}) {
  const assignmentId = assignment.id;
  const [overview, setOverview] = useState<StudentPeerGroupOverview | null>(
    null
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [newGroupName, setNewGroupName] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const applyOverview = useCallback(
    (data: StudentPeerGroupOverview) => {
      setOverview(data);
      onSettingsLoaded?.(data.available ? data.settings : null);
    },
    // onSettingsLoaded is a stable setState-style callback from the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const load = useCallback(async () => {
    const data = await getStudentPeerGroup(assignmentId);
    applyOverview(data);
    return data;
  }, [assignmentId, applyOverview]);

  useEffect(() => {
    let active = true;
    getStudentPeerGroup(assignmentId)
      .then((data) => {
        if (active) applyOverview(data);
      })
      .catch((err) => {
        if (active) {
          // Peer/group is an enhancement: never break the assignment page.
          onSettingsLoaded?.(null);
          setError(errorMessage(err, ""));
        }
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [assignmentId, applyOverview]);

  async function run(key: string, action: () => Promise<string>) {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      const message = await action();
      await load();
      if (message) setNotice(message);
    } catch (err) {
      setError(errorMessage(err, "Something went wrong. Please try again."));
    } finally {
      setBusy("");
    }
  }

  if (!overview || !overview.available) return null;
  const { settings } = overview;
  const myGroup =
    overview.groups.find((group) => group.id === overview.myGroupId) ?? null;
  const showGroups = settings.groupMode !== "none" || myGroup !== null;
  const showPeer = settings.peerReviewEnabled;
  if (!showGroups && !showPeer) return null;

  function validateAndSelect(file: File | null) {
    setFileError("");
    setSelectedFile(null);
    if (!file) return;
    const kind = classifyFile(file);
    if (!kind || !assignment.allowedTypes.includes(kind)) {
      setFileError(
        `“${file.name}” is not an allowed file type. Please upload ${assignment.allowedTypes
          .map((t) => ALLOWED_TYPE_LABELS[t])
          .join(" or ")}.`
      );
      return;
    }
    if (file.size === 0 || file.size > MAX_SUBMISSION_BYTES) {
      setFileError(
        file.size === 0
          ? `“${file.name}” appears to be empty.`
          : `“${file.name}” is ${formatFileSize(file.size)}. The maximum upload size is 20 MB.`
      );
      return;
    }
    setSelectedFile(file);
  }

  return (
    <PanelShell
      eyebrow={showGroups && showPeer ? "Group work & peer review" : showGroups ? "Group work" : "Peer review"}
      title={
        showGroups && showPeer
          ? "Your group and peer reviews"
          : showGroups
            ? "Your group"
            : "Anonymous peer review"
      }
    >
      {error && (
        <div className="mt-3">
          <Notice kind="error">{error}</Notice>
        </div>
      )}
      {notice && (
        <div className="mt-3">
          <Notice kind="success">{notice}</Notice>
        </div>
      )}

      {showPeer && (
        <div className="mt-4 flex flex-wrap items-center gap-3 rounded-lg border border-accent/40 bg-accent/5 p-4">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-foreground">
              Peer review: {overview.peer.completedByMe}/
              {overview.peer.assignedToMe} reviews completed
            </p>
            <p className="mt-0.5 text-xs text-muted">
              Reviews are anonymous — you will not see whose work you are
              reviewing.
              {settings.peerReviewDeadline
                ? ` Complete them by ${formatDateTime(settings.peerReviewDeadline)}.`
                : ""}
              {overview.peer.receivedCount > 0
                ? ` You have received ${overview.peer.receivedCount} peer review(s), average ${overview.peer.receivedAverageScore} / ${assignment.maxMarks}.`
                : ""}
            </p>
          </div>
          <Link
            href={`/student/assignments/${assignmentId}/peer-review`}
            className={primaryBtnClass}
          >
            {overview.peer.assignedToMe > overview.peer.completedByMe
              ? "Review assigned work"
              : "Open peer reviews"}
          </Link>
        </div>
      )}

      {showGroups && (
        <div className="mt-5">
          {myGroup ? (
            <article className="rounded-lg border border-border bg-surface-muted/30 p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h4 className="font-semibold text-foreground">
                  {myGroup.name}
                </h4>
                <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent-hover">
                  {myGroup.memberCount}/{settings.maxGroupSize} members
                </span>
                {myGroup.submission ? (
                  <span className="rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
                    Group submitted
                  </span>
                ) : (
                  <span className="rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] font-semibold text-warning">
                    Not submitted yet
                  </span>
                )}
                {settings.groupMode === "self_signup" &&
                  !myGroup.submission && (
                    <button
                      type="button"
                      disabled={busy !== ""}
                      className="ml-auto text-xs font-medium text-muted hover:text-danger disabled:opacity-60"
                      onClick={() =>
                        run("leave", async () => {
                          await leaveStudentGroup(assignmentId, myGroup.id);
                          return "You left the group.";
                        })
                      }
                    >
                      Leave group
                    </button>
                  )}
              </div>
              <ul className="mt-2 flex flex-wrap gap-1.5">
                {myGroup.members.map((member) => (
                  <li
                    key={member.studentId}
                    className={`rounded-full border px-2.5 py-1 text-xs font-medium ${
                      member.isMe
                        ? "border-primary/40 bg-primary/5 text-primary"
                        : "border-border bg-background text-foreground"
                    }`}
                  >
                    {member.fullName}
                    {member.isMe ? " (you)" : ""}
                    {member.role === "leader" ? " · leader" : ""}
                  </li>
                ))}
              </ul>
              <GroupSubmissionLine group={myGroup} maxMarks={assignment.maxMarks} />
              {myGroup.submission?.feedback && (
                <p className="mt-2 text-sm text-foreground">
                  <span className="font-semibold">Faculty feedback: </span>
                  {myGroup.submission.feedback}
                </p>
              )}

              <div className="mt-4 border-t border-border pt-4">
                <p className="text-sm font-semibold text-foreground">
                  {myGroup.submission
                    ? "Replace the group submission"
                    : "Submit for your group"}
                </p>
                <p className="mt-0.5 text-xs text-muted">
                  One submission counts for the whole group — any member
                  can upload, and resubmitting replaces the file and
                  clears previous marks.
                </p>
                {fileError && (
                  <p role="alert" className="mt-2 text-sm text-danger">
                    {fileError}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept={acceptAttribute(assignment.allowedTypes)}
                    aria-label="Choose the group submission file"
                    className="hidden"
                    onChange={(e) =>
                      validateAndSelect(e.target.files?.[0] ?? null)
                    }
                  />
                  <button
                    type="button"
                    disabled={busy !== ""}
                    className={secondaryBtnClass}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    Choose file
                  </button>
                  <span className="min-w-0 flex-1 truncate text-sm text-muted">
                    {selectedFile
                      ? `${selectedFile.name} (${formatFileSize(selectedFile.size)})`
                      : `Allowed: ${assignment.allowedTypes
                          .map((t) => ALLOWED_TYPE_LABELS[t])
                          .join(", ")} · max 20 MB`}
                  </span>
                  {myGroup.submission && (
                    <button
                      type="button"
                      disabled={busy !== ""}
                      className={secondaryBtnClass}
                      onClick={() =>
                        run("download-group", async () => {
                          await downloadGroupSubmission(
                            assignmentId,
                            myGroup.submission!.fileName
                          );
                          return "";
                        })
                      }
                    >
                      Download group file
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy !== "" || !selectedFile}
                    className={primaryBtnClass}
                    onClick={() =>
                      run("group-submit", async () => {
                        const submission = await submitGroupAssignment(
                          assignmentId,
                          selectedFile as File
                        );
                        setSelectedFile(null);
                        onGroupSubmitted?.();
                        return `Submitted for ${submission.groupName}${submission.isLate ? " (late)" : ""}.`;
                      })
                    }
                  >
                    {busy === "group-submit"
                      ? "Submitting…"
                      : myGroup.submission
                        ? "Resubmit for group"
                        : "Submit for group"}
                  </button>
                </div>
              </div>
            </article>
          ) : (
            <div>
              <p className="text-sm text-muted">
                {settings.groupMode === "staff_assigned"
                  ? "Your faculty will assign you to a group. One submission is made per group, so check back here."
                  : "Join a group below or create your own — one submission is made per group."}
              </p>
              {settings.groupMode === "self_signup" && (
                <div className="mt-3 flex flex-wrap gap-2">
                  <input
                    type="text"
                    value={newGroupName}
                    onChange={(e) => setNewGroupName(e.target.value)}
                    placeholder="New group name, e.g. Team Delta"
                    aria-label="New group name"
                    className={`${inputClass} min-w-52 flex-1`}
                  />
                  <button
                    type="button"
                    disabled={busy !== "" || !newGroupName.trim()}
                    className={primaryBtnClass}
                    onClick={() =>
                      run("create-group", async () => {
                        const group = await createStudentGroup(
                          assignmentId,
                          newGroupName.trim()
                        );
                        setNewGroupName("");
                        return `Group "${group.name}" created — classmates can join it now.`;
                      })
                    }
                  >
                    {busy === "create-group" ? "Creating…" : "Create group"}
                  </button>
                </div>
              )}
            </div>
          )}

          {overview.groups.length > 0 && (
            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              {overview.groups
                .filter((group) => group.id !== myGroup?.id)
                .map((group) => (
                  <article
                    key={group.id}
                    className="rounded-lg border border-border bg-background p-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <h5 className="font-semibold text-foreground">
                        {group.name}
                      </h5>
                      <span className="rounded-full border border-border bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-muted">
                        {group.memberCount}/{settings.maxGroupSize}
                        {group.isFull ? " · full" : ""}
                      </span>
                      {group.submission && (
                        <span className="rounded-full border border-success/30 bg-success/10 px-2 py-0.5 text-[11px] font-semibold text-success">
                          Submitted
                        </span>
                      )}
                    </div>
                    <p className="mt-1.5 text-sm text-muted">
                      {group.members.length > 0
                        ? group.members.map((m) => m.fullName).join(", ")
                        : "No members yet."}
                    </p>
                    {!myGroup && settings.groupMode === "self_signup" && (
                      <button
                        type="button"
                        disabled={busy !== "" || group.isFull}
                        className={`${secondaryBtnClass} mt-3`}
                        onClick={() =>
                          run(`join-${group.id}`, async () => {
                            await joinStudentGroup(assignmentId, group.id);
                            return `You joined ${group.name}.`;
                          })
                        }
                      >
                        {group.isFull
                          ? "Group full"
                          : busy === `join-${group.id}`
                            ? "Joining…"
                            : "Join group"}
                      </button>
                    )}
                  </article>
                ))}
            </div>
          )}
        </div>
      )}
    </PanelShell>
  );
}
