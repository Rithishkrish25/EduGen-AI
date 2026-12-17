"use client";

import { FormEvent, useEffect, useState } from "react";
import ConfirmDialog from "@/components/ConfirmDialog";
import {
  EmptyState,
  Notice,
  PageHeading,
  inputClass,
  labelClass,
  primaryBtnClass,
} from "@/components/ClassAssignmentUI";
import { SubjectOption, SubjectSelect } from "@/components/Phase2UI";
import { ApiError } from "@/lib/api";
import { formatDateTime } from "@/lib/format";
import {
  DiscussionReply,
  DiscussionRole,
  DiscussionThread,
  createDiscussion,
  deleteDiscussion,
  deleteDiscussionReply,
  getDiscussion,
  listDiscussions,
  replyToDiscussion,
  sortThreads,
  updateStaffDiscussion,
} from "@/lib/phase2Api";
import { useSession } from "@/lib/session";

/**
 * Subject discussion board shared by the staff and student pages.
 * Thread list (pinned first) with an inline expanding detail view:
 * replies, reply box, staff pin / lock, and delete (own posts, or any
 * post in the subject for staff).
 */
export default function DiscussionBoard({
  role,
  subjects,
}: {
  role: DiscussionRole;
  subjects: SubjectOption[];
}) {
  const { user } = useSession();
  const isStaff = role === "staff";

  const [subjectId, setSubjectId] = useState("");
  const [threads, setThreads] = useState<DiscussionThread[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [formSubjectId, setFormSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [formError, setFormError] = useState("");

  const [openThreadId, setOpenThreadId] = useState<string | null>(null);
  const [replies, setReplies] = useState<Record<string, DiscussionReply[]>>({});
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});
  const [detailLoading, setDetailLoading] = useState("");
  const [confirmDeleteThread, setConfirmDeleteThread] =
    useState<DiscussionThread | null>(null);

  useEffect(() => {
    let active = true;
    listDiscussions(role, subjectId || undefined)
      .then((data) => {
        if (active) setThreads(data);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load discussions."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [role, subjectId]);

  function canDelete(authorId: string): boolean {
    return isStaff || (Boolean(user?.id) && authorId === user?.id);
  }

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
        err instanceof ApiError
          ? err.message
          : "Something went wrong. Please try again."
      );
    } finally {
      setBusy("");
    }
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    setFormError("");
    const targetSubject = formSubjectId || subjectId || subjects[0]?.id || "";
    if (!targetSubject) return setFormError("Please select a subject.");
    if (!title.trim()) return setFormError("Please enter a discussion title.");
    if (!body.trim()) return setFormError("Please write your message.");

    await runAction(
      "create",
      async () => {
        const created = await createDiscussion(role, {
          subjectId: targetSubject,
          title: title.trim(),
          body: body.trim(),
        });
        const subject = subjects.find((s) => s.id === targetSubject);
        const thread: DiscussionThread = {
          ...created,
          subjectId: created.subjectId || targetSubject,
          subjectCode: created.subjectCode || subject?.code || "",
          subjectName: created.subjectName || subject?.name || "",
          authorId: created.authorId || user?.id || "",
          authorName: created.authorName || user?.fullName || "You",
          authorRole: role,
          title: created.title || title.trim(),
          body: created.body || body.trim(),
          createdAt: created.createdAt || new Date().toISOString(),
        };
        if (!subjectId || subjectId === targetSubject) {
          setThreads((current) => sortThreads([thread, ...current]));
        }
        setTitle("");
        setBody("");
        setShowForm(false);
      },
      "Discussion posted."
    );
  }

  async function toggleThread(thread: DiscussionThread) {
    if (openThreadId === thread.id) {
      setOpenThreadId(null);
      return;
    }
    setOpenThreadId(thread.id);
    if (replies[thread.id]) return;
    setDetailLoading(thread.id);
    setError("");
    try {
      const detail = await getDiscussion(role, thread.id);
      setReplies((current) => ({ ...current, [thread.id]: detail.replies }));
      setThreads((current) =>
        current.map((entry) =>
          entry.id === thread.id
            ? {
                ...entry,
                ...detail.thread,
                replyCount: detail.replies.length || entry.replyCount,
              }
            : entry
        )
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to load this discussion."
      );
    } finally {
      setDetailLoading("");
    }
  }

  async function handleReply(thread: DiscussionThread) {
    const draft = (replyDrafts[thread.id] ?? "").trim();
    if (!draft) return;
    await runAction(
      `reply-${thread.id}`,
      async () => {
        const reply = await replyToDiscussion(role, thread.id, draft);
        const entry: DiscussionReply = reply ?? {
          id: `local-${Date.now()}`,
          threadId: thread.id,
          authorId: user?.id ?? "",
          authorName: user?.fullName ?? "You",
          authorRole: role,
          body: draft,
          createdAt: new Date().toISOString(),
        };
        setReplies((current) => ({
          ...current,
          [thread.id]: [...(current[thread.id] ?? []), entry],
        }));
        setThreads((current) =>
          current.map((item) =>
            item.id === thread.id
              ? { ...item, replyCount: item.replyCount + 1 }
              : item
          )
        );
        setReplyDrafts((current) => ({ ...current, [thread.id]: "" }));
      },
      "Reply posted."
    );
  }

  function handlePinLock(
    thread: DiscussionThread,
    patch: { isPinned?: boolean; isLocked?: boolean }
  ) {
    void runAction(
      `patch-${thread.id}`,
      async () => {
        const updated = await updateStaffDiscussion(thread.id, patch);
        setThreads((current) =>
          sortThreads(
            current.map((entry) =>
              entry.id === thread.id
                ? {
                    ...entry,
                    isPinned: patch.isPinned ?? updated.isPinned ?? entry.isPinned,
                    isLocked: patch.isLocked ?? updated.isLocked ?? entry.isLocked,
                  }
                : entry
            )
          )
        );
      },
      patch.isPinned !== undefined
        ? patch.isPinned
          ? "Discussion pinned to the top."
          : "Discussion unpinned."
        : patch.isLocked
          ? "Discussion locked. New replies are closed."
          : "Discussion unlocked."
    );
  }

  function handleDeleteReply(thread: DiscussionThread, reply: DiscussionReply) {
    void runAction(
      `delete-reply-${reply.id}`,
      async () => {
        await deleteDiscussionReply(role, thread.id, reply.id);
        setReplies((current) => ({
          ...current,
          [thread.id]: (current[thread.id] ?? []).filter(
            (entry) => entry.id !== reply.id
          ),
        }));
        setThreads((current) =>
          current.map((item) =>
            item.id === thread.id
              ? { ...item, replyCount: Math.max(0, item.replyCount - 1) }
              : item
          )
        );
      },
      "Reply deleted."
    );
  }

  return (
    <>
      <PageHeading
        eyebrow={isStaff ? "Faculty Workspace" : "Student Workspace"}
        title="Discussions"
        description={
          isStaff
            ? "Answer questions and guide subject discussions. Pin important threads and lock threads that are complete."
            : "Ask questions and discuss topics with your faculty and classmates, subject by subject."
        }
        action={
          <button
            type="button"
            onClick={() => setShowForm((open) => !open)}
            className={primaryBtnClass}
            aria-expanded={showForm}
          >
            {showForm ? "Close form" : "+ New discussion"}
          </button>
        }
      />

      {error && <Notice kind="error">{error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}

      {showForm && (
        <form
          onSubmit={handleCreate}
          className="mb-8 rounded-lg border border-border bg-background p-5 sm:p-6"
        >
          <span className="section-label">New Discussion</span>
          <h3 className="mt-1 text-base font-semibold text-foreground">
            Start a discussion
          </h3>
          {formError && (
            <div className="mt-4">
              <Notice kind="error">{formError}</Notice>
            </div>
          )}
          <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SubjectSelect
              id="discussion-subject"
              subjects={subjects}
              value={formSubjectId || subjectId || subjects[0]?.id || ""}
              onChange={setFormSubjectId}
            />
            <div>
              <label htmlFor="discussion-title" className={labelClass}>
                Title
              </label>
              <input
                id="discussion-title"
                type="text"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                placeholder="e.g. Doubt in Unit 3 — normalisation"
                className={inputClass}
                required
              />
            </div>
            <div className="sm:col-span-2">
              <label htmlFor="discussion-body" className={labelClass}>
                Message
              </label>
              <textarea
                id="discussion-body"
                value={body}
                onChange={(event) => setBody(event.target.value)}
                placeholder="Describe your question or topic clearly so others can help."
                rows={4}
                className={inputClass}
                required
              />
            </div>
          </div>
          <div className="mt-6 flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy !== "" || subjects.length === 0}
              className={primaryBtnClass}
            >
              {busy === "create" ? "Posting…" : "Post discussion"}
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

      <div className="mb-5 max-w-sm">
        <SubjectSelect
          id="discussion-filter"
          label="Filter by subject"
          subjects={subjects}
          value={subjectId}
          onChange={(value) => {
            setLoading(true);
            setSubjectId(value);
          }}
          includeAll
        />
      </div>

      {loading ? (
        <p className="text-sm text-muted">Loading discussions…</p>
      ) : threads.length === 0 ? (
        <EmptyState
          title="No discussions yet"
          description="Start the first discussion for this subject — questions, announcements and study topics are all welcome here."
        />
      ) : (
        <ul className="space-y-3">
          {threads.map((thread) => {
            const isOpen = openThreadId === thread.id;
            const threadReplies = replies[thread.id] ?? [];
            return (
              <li
                key={thread.id}
                className="relative overflow-hidden rounded-lg border border-border bg-background"
              >
                {thread.isPinned && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 top-0 h-full w-1 bg-gradient-to-b from-primary to-accent"
                  />
                )}
                <div className="px-4 py-4 sm:px-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p
                      className="text-xs font-semibold uppercase tracking-wide text-accent-hover"
                      style={{ fontFamily: "var(--font-serif)" }}
                    >
                      {thread.subjectCode || "Subject"}
                      {thread.subjectName ? ` · ${thread.subjectName}` : ""}
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {thread.isPinned && (
                        <span className="rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent-hover">
                          Pinned
                        </span>
                      )}
                      {thread.isLocked && (
                        <span className="rounded-full border border-border bg-surface-muted px-2.5 py-0.5 text-xs font-semibold text-muted">
                          Locked
                        </span>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => toggleThread(thread)}
                    aria-expanded={isOpen}
                    className="mt-1 block text-left text-base font-semibold leading-snug text-foreground hover:text-primary"
                  >
                    {thread.title}
                  </button>
                  <p className="mt-1 line-clamp-2 whitespace-pre-wrap text-sm text-muted">
                    {thread.body}
                  </p>
                  <p className="mt-2 flex flex-wrap gap-x-3 text-xs text-muted">
                    <span>
                      {thread.authorName}
                      {thread.authorRole === "staff" ? " · Faculty" : ""}
                    </span>
                    <span>{formatDateTime(thread.createdAt)}</span>
                    <span>
                      {thread.replyCount}{" "}
                      {thread.replyCount === 1 ? "reply" : "replies"}
                    </span>
                  </p>

                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => toggleThread(thread)}
                      aria-expanded={isOpen}
                      className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-primary/40 hover:bg-primary/5"
                    >
                      {isOpen ? "Hide replies" : "View replies"}
                    </button>
                    {isStaff && (
                      <>
                        <button
                          type="button"
                          disabled={busy !== ""}
                          onClick={() =>
                            handlePinLock(thread, {
                              isPinned: !thread.isPinned,
                            })
                          }
                          className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-accent/60 hover:bg-accent/5 disabled:opacity-60"
                        >
                          {thread.isPinned ? "Unpin" : "Pin"}
                        </button>
                        <button
                          type="button"
                          disabled={busy !== ""}
                          onClick={() =>
                            handlePinLock(thread, {
                              isLocked: !thread.isLocked,
                            })
                          }
                          className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-accent/60 hover:bg-accent/5 disabled:opacity-60"
                        >
                          {thread.isLocked ? "Unlock" : "Lock"}
                        </button>
                      </>
                    )}
                    {canDelete(thread.authorId) && (
                      <button
                        type="button"
                        disabled={busy !== ""}
                        onClick={() => setConfirmDeleteThread(thread)}
                        className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-danger hover:border-danger/40 hover:bg-danger/5 disabled:opacity-60"
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </div>

                {isOpen && (
                  <div className="border-t border-border bg-surface-muted/60 px-4 py-4 sm:px-5">
                    {detailLoading === thread.id ? (
                      <p className="text-sm text-muted">Loading replies…</p>
                    ) : threadReplies.length === 0 ? (
                      <p className="text-sm text-muted">
                        No replies yet. Be the first to respond.
                      </p>
                    ) : (
                      <ul className="space-y-3">
                        {threadReplies.map((reply) => (
                          <li
                            key={reply.id}
                            className="rounded-md border border-border bg-background px-4 py-3"
                          >
                            <p className="flex flex-wrap items-baseline gap-x-2 text-xs text-muted">
                              <span className="text-sm font-semibold text-foreground">
                                {reply.authorName}
                              </span>
                              {reply.authorRole === "staff" && (
                                <span className="rounded-full border border-accent/40 bg-accent/10 px-2 py-0.5 text-[11px] font-semibold text-accent-hover">
                                  Faculty
                                </span>
                              )}
                              <span>{formatDateTime(reply.createdAt)}</span>
                            </p>
                            <p className="mt-1 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
                              {reply.body}
                            </p>
                            {canDelete(reply.authorId) && (
                              <button
                                type="button"
                                disabled={busy !== ""}
                                onClick={() => handleDeleteReply(thread, reply)}
                                className="mt-2 text-xs font-medium text-danger hover:underline disabled:opacity-60"
                              >
                                {busy === `delete-reply-${reply.id}`
                                  ? "Deleting…"
                                  : "Delete reply"}
                              </button>
                            )}
                          </li>
                        ))}
                      </ul>
                    )}

                    {thread.isLocked ? (
                      <p className="mt-4 rounded-md border border-border bg-background px-4 py-3 text-sm text-muted">
                        This discussion is locked by faculty. New replies are
                        closed.
                      </p>
                    ) : (
                      <div className="mt-4">
                        <label
                          htmlFor={`reply-${thread.id}`}
                          className={labelClass}
                        >
                          Your reply
                        </label>
                        <textarea
                          id={`reply-${thread.id}`}
                          value={replyDrafts[thread.id] ?? ""}
                          onChange={(event) =>
                            setReplyDrafts((current) => ({
                              ...current,
                              [thread.id]: event.target.value,
                            }))
                          }
                          placeholder="Write a helpful reply…"
                          rows={3}
                          className={inputClass}
                        />
                        <button
                          type="button"
                          disabled={
                            busy !== "" ||
                            !(replyDrafts[thread.id] ?? "").trim()
                          }
                          onClick={() => handleReply(thread)}
                          className={`${primaryBtnClass} mt-2`}
                        >
                          {busy === `reply-${thread.id}`
                            ? "Posting…"
                            : "Post reply"}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      <ConfirmDialog
        open={confirmDeleteThread !== null}
        title="Delete this discussion?"
        message="The discussion and all its replies will be removed. This cannot be undone."
        confirmLabel="Delete discussion"
        variant="danger"
        loading={busy === "delete-thread"}
        onCancel={() => setConfirmDeleteThread(null)}
        onConfirm={() => {
          const thread = confirmDeleteThread;
          if (!thread) return;
          void runAction(
            "delete-thread",
            async () => {
              await deleteDiscussion(role, thread.id);
              setThreads((current) =>
                current.filter((entry) => entry.id !== thread.id)
              );
              if (openThreadId === thread.id) setOpenThreadId(null);
              setConfirmDeleteThread(null);
            },
            "Discussion deleted."
          );
        }}
      />
    </>
  );
}
