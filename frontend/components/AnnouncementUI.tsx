"use client";

import type { Announcement } from "@/lib/canvasApi";
import { formatDateTime } from "@/lib/format";

export function PinnedBadge() {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full border border-accent/50 bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent-hover">
      <span aria-hidden="true">📌</span> Pinned
    </span>
  );
}

export function AnnouncementStatusBadge({
  status,
}: {
  status: Announcement["status"];
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${
        status === "published"
          ? "border-success/30 bg-success/10 text-success"
          : "border-warning/30 bg-warning/10 text-warning"
      }`}
    >
      {status}
    </span>
  );
}

/**
 * One announcement card. `actions` renders staff controls (pin / publish /
 * delete); `unread` shows the unread dot; `onOpen` fires when a student
 * opens (expands) the card so the page can mark it read.
 */
export function AnnouncementCard({
  announcement,
  unread = false,
  showStatus = false,
  expanded,
  onToggle,
  actions,
}: {
  announcement: Announcement;
  unread?: boolean;
  showStatus?: boolean;
  expanded: boolean;
  onToggle: () => void;
  actions?: React.ReactNode;
}) {
  const when = announcement.publishedAt ?? announcement.createdAt;
  return (
    <article
      className={`relative overflow-hidden rounded-lg border bg-background p-5 ${
        announcement.isPinned
          ? "border-accent/50"
          : "border-border"
      }`}
    >
      <span
        aria-hidden="true"
        className={`absolute left-0 top-0 h-full w-1 ${
          announcement.isPinned
            ? "bg-accent"
            : "bg-gradient-to-b from-primary to-accent"
        }`}
      />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p
            className="text-xs font-semibold uppercase tracking-wide text-accent-hover"
            style={{ fontFamily: "var(--font-serif)" }}
          >
            {announcement.subjectCode}
            {announcement.subjectName ? ` · ${announcement.subjectName}` : ""}
          </p>
          <h3 className="mt-1 flex items-center gap-2 text-base font-bold tracking-tight text-foreground">
            {unread && (
              <span
                aria-label="Unread"
                title="Unread"
                className="h-2.5 w-2.5 shrink-0 rounded-full bg-accent"
              />
            )}
            <span className={unread ? "" : "font-semibold"}>
              {announcement.title}
            </span>
          </h3>
          <p className="mt-1 text-xs text-muted">
            {announcement.staffName} · {formatDateTime(when)}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {announcement.isPinned && <PinnedBadge />}
          {showStatus && <AnnouncementStatusBadge status={announcement.status} />}
          {unread && (
            <span className="inline-flex shrink-0 items-center rounded-full border border-accent/40 bg-accent/10 px-2.5 py-0.5 text-xs font-semibold text-accent-hover">
              New
            </span>
          )}
        </div>
      </div>

      <p
        className={`mt-3 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground ${
          expanded ? "" : "line-clamp-3"
        }`}
      >
        {announcement.message}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onToggle}
          aria-expanded={expanded}
          className="text-sm font-medium text-primary hover:underline"
        >
          {expanded ? "Show less" : "Read announcement"}
        </button>
        {actions}
      </div>
    </article>
  );
}
