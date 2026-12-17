"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  AppNotification,
  NotificationType,
  fetchNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/lib/notifications";

const TYPE_LABEL: Record<NotificationType, string> = {
  assignment_deadline: "Deadline reminder",
  quiz_assigned: "Quiz",
  online_class_scheduled: "Online class",
  question_paper_approved: "Question paper",
  account_approved: "Account",
  general: "Update",
};

const POLL_MS = 60_000;

function relativeTime(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.max(0, Math.floor((Date.now() - then) / 60_000));
  if (minutes < 1) return "Just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  return new Date(iso).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
  });
}

/**
 * Floating notification bell mounted by DashboardLayout (the header itself
 * is not editable from here, and a floating bell stays reachable on mobile
 * without crowding the header). Fetches on mount, polls every minute, and
 * refreshes on open — no websockets. All failures are silent (see
 * lib/notifications.ts), so it can never break a dashboard.
 */
export default function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [unreadCount, setUnreadCount] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  const refresh = useCallback(() => {
    return fetchNotifications(1, 20).then((result) => {
      setItems(result.notifications);
      setUnreadCount(result.unreadCount);
      setLoaded(true);
    });
  }, []);

  useEffect(() => {
    let active = true;
    const load = () => {
      void fetchNotifications(1, 20).then((result) => {
        if (!active) return;
        setItems(result.notifications);
        setUnreadCount(result.unreadCount);
        setLoaded(true);
      });
    };
    load();
    const timer = window.setInterval(load, POLL_MS);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function onPointerDown(event: MouseEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setOpen(false);
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const markRead = useCallback(async (item: AppNotification) => {
    if (item.isRead) return;
    setItems((prev) =>
      prev.map((entry) =>
        entry.id === item.id ? { ...entry, isRead: true } : entry
      )
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));
    await markNotificationRead(item.id);
  }, []);

  const markAll = useCallback(async () => {
    setItems((prev) => prev.map((entry) => ({ ...entry, isRead: true })));
    setUnreadCount(0);
    await markAllNotificationsRead();
  }, []);

  return (
    <div ref={rootRef} className="fixed right-4 bottom-4 z-40 sm:right-6 sm:bottom-6">
      {open && (
        <section
          aria-label="Notifications"
          className="absolute right-0 bottom-16 flex max-h-[min(70vh,32rem)] w-[min(92vw,24rem)] flex-col overflow-hidden rounded-xl border border-border bg-background shadow-[var(--shadow-raised)]"
        >
          <div className="flex items-center justify-between gap-3 border-b border-border bg-navy px-4 py-3">
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-navy-foreground">
                Notifications
              </h2>
              <p className="text-[11px] tracking-wide text-navy-foreground/70 uppercase">
                {unreadCount > 0 ? `${unreadCount} unread` : "All caught up"}
              </p>
            </div>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAll()}
                className="shrink-0 rounded-sm border border-accent/50 px-2.5 py-1 text-xs font-semibold text-accent hover:bg-accent/10"
              >
                Mark all read
              </button>
            )}
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {!loaded ? (
              <p className="px-4 py-8 text-center text-sm text-muted">
                Loading notifications…
              </p>
            ) : items.length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-muted">
                No notifications yet. Quiz, class and approval updates will
                appear here.
              </p>
            ) : (
              <ul className="divide-y divide-border">
                {items.map((item) => {
                  const content = (
                    <>
                      <span
                        aria-hidden="true"
                        className={`mt-1.5 h-2 w-2 shrink-0 rounded-full ${
                          item.isRead ? "bg-border-strong" : "bg-accent"
                        }`}
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span
                            className={`truncate text-sm ${
                              item.isRead
                                ? "font-medium text-foreground"
                                : "font-semibold text-foreground"
                            }`}
                          >
                            {item.title}
                          </span>
                          <span className="shrink-0 text-[11px] text-muted">
                            {relativeTime(item.createdAt)}
                          </span>
                        </span>
                        {item.body && (
                          <span className="mt-0.5 line-clamp-2 block text-[13px] leading-snug text-muted">
                            {item.body}
                          </span>
                        )}
                        <span className="mt-1.5 inline-block rounded-full border border-accent/30 bg-accent/10 px-2 py-0.5 text-[10px] font-semibold tracking-wide text-accent-hover uppercase">
                          {TYPE_LABEL[item.type] ?? "Update"}
                        </span>
                      </span>
                    </>
                  );
                  const className = `flex w-full items-start gap-2.5 px-4 py-3 text-left ${
                    item.isRead ? "bg-background" : "bg-accent/5"
                  } hover:bg-primary/5`;
                  return (
                    <li key={item.id}>
                      {item.link ? (
                        <Link
                          href={item.link}
                          className={className}
                          onClick={() => {
                            void markRead(item);
                            setOpen(false);
                          }}
                        >
                          {content}
                        </Link>
                      ) : (
                        <button
                          type="button"
                          className={className}
                          onClick={() => void markRead(item)}
                        >
                          {content}
                        </button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </section>
      )}

      <button
        type="button"
        onClick={() => {
          if (!open) void refresh();
          setOpen((prev) => !prev);
        }}
        aria-expanded={open}
        aria-label={
          unreadCount > 0
            ? `Notifications, ${unreadCount} unread`
            : "Notifications"
        }
        className="relative flex h-12 w-12 items-center justify-center rounded-full bg-navy text-navy-foreground shadow-[var(--shadow-raised)] ring-1 ring-accent/40 hover:bg-primary-hover"
      >
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          className="h-5 w-5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9" />
          <path d="M13.73 21a2 2 0 0 1-3.46 0" />
        </svg>
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-5 min-w-5 items-center justify-center rounded-full bg-accent px-1 text-[11px] font-bold text-accent-foreground">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>
    </div>
  );
}
