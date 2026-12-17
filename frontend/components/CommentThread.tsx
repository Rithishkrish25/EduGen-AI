"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Notice, inputClass, primaryBtnClass } from "@/components/ClassAssignmentUI";
import { ApiError } from "@/lib/api";
import type { AssignmentComment } from "@/lib/classAssignmentApi";
import { formatDateTime } from "@/lib/format";

interface CommentThreadProps {
  /** Loads the thread (student or staff endpoint, decided by the caller). */
  load: () => Promise<AssignmentComment[]>;
  /** Posts a comment; may return the created comment for instant display. */
  post: (body: string) => Promise<AssignmentComment | null>;
  placeholder: string;
  emptyText: string;
  /** Called with the new total whenever the thread size changes. */
  onCountChange?: (count: number) => void;
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("") || "?";
}

/**
 * Student ↔ faculty comment thread for one class assignment.
 * Used on the student assignment page and inside each roster row on the
 * staff assignment page.
 */
export default function CommentThread({
  load,
  post,
  placeholder,
  emptyText,
  onCountChange,
}: CommentThreadProps) {
  const [comments, setComments] = useState<AssignmentComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [draft, setDraft] = useState("");
  const [posting, setPosting] = useState(false);
  const loadRef = useRef(load);
  useEffect(() => {
    loadRef.current = load;
  }, [load]);

  const refresh = useCallback(async () => {
    const list = await loadRef.current();
    setComments(list);
    onCountChange?.(list.length);
  }, [onCountChange]);

  useEffect(() => {
    let active = true;
    loadRef
      .current()
      .then((list) => {
        if (!active) return;
        setComments(list);
        onCountChange?.(list.length);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load comments. Please try again."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
    // Load once on mount; callers remount (key) when the thread changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handlePost() {
    const body = draft.trim();
    if (!body || posting) return;
    setPosting(true);
    setError("");
    try {
      const created = await post(body);
      setDraft("");
      if (created) {
        setComments((current) => {
          const next = [...current, created];
          onCountChange?.(next.length);
          return next;
        });
      } else {
        await refresh();
      }
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "Unable to post your comment. Please try again."
      );
    } finally {
      setPosting(false);
    }
  }

  return (
    <div>
      {error && <Notice kind="error">{error}</Notice>}

      {loading ? (
        <p className="text-sm text-muted">Loading comments…</p>
      ) : comments.length === 0 ? (
        <p className="text-sm text-muted">{emptyText}</p>
      ) : (
        <ul className="space-y-3">
          {comments.map((comment) => {
            const isStaff = comment.authorRole === "staff";
            return (
              <li key={comment.id} className="flex gap-3">
                <span
                  aria-hidden="true"
                  className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    isStaff
                      ? "bg-primary text-primary-foreground"
                      : "border border-accent/50 bg-accent/10 text-accent-hover"
                  }`}
                >
                  {initials(comment.authorName)}
                </span>
                <div className="min-w-0 flex-1 rounded-lg border border-border bg-background px-3.5 py-2.5">
                  <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                    <span className="font-semibold text-foreground">
                      {comment.authorName}
                    </span>
                    <span
                      className={`rounded-full border px-1.5 py-px text-[10px] font-semibold uppercase tracking-wide ${
                        isStaff
                          ? "border-primary/30 bg-primary/5 text-primary"
                          : "border-accent/40 bg-accent/10 text-accent-hover"
                      }`}
                    >
                      {isStaff ? "Faculty" : "Student"}
                    </span>
                    <span className="text-muted">
                      {formatDateTime(comment.createdAt)}
                    </span>
                  </p>
                  <p className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">
                    {comment.body}
                  </p>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <div className="mt-4">
        <textarea
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          placeholder={placeholder}
          rows={3}
          maxLength={2000}
          aria-label="Add a comment"
          className={`${inputClass} resize-y`}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
              event.preventDefault();
              void handlePost();
            }
          }}
        />
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-muted">
            {draft.length > 0 ? `${draft.length} / 2000` : "Ctrl + Enter to post"}
          </p>
          <button
            type="button"
            onClick={() => void handlePost()}
            disabled={posting || !draft.trim()}
            className={primaryBtnClass}
          >
            {posting ? "Posting…" : "Post comment"}
          </button>
        </div>
      </div>
    </div>
  );
}
