"use client";

import { useEffect, useMemo, useState } from "react";
import { AnnouncementCard } from "@/components/AnnouncementUI";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
  secondaryBtnClass,
} from "@/components/ClassAssignmentUI";
import { ApiError } from "@/lib/api";
import {
  Announcement,
  listStudentAnnouncements,
  markAnnouncementRead,
  sortAnnouncements,
} from "@/lib/canvasApi";
import { STUDENT_LINKS } from "@/lib/studentNav";

export default function StudentAnnouncementsPage() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [subjectFilter, setSubjectFilter] = useState("all");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [markingAll, setMarkingAll] = useState(false);

  useEffect(() => {
    let active = true;
    listStudentAnnouncements()
      .then((data) => {
        if (active) setAnnouncements(data.announcements);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to load announcements."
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

  const subjects = useMemo(() => {
    const seen = new Map<string, string>();
    announcements.forEach((item) => {
      if (item.subjectId && !seen.has(item.subjectId)) {
        seen.set(
          item.subjectId,
          item.subjectCode
            ? `${item.subjectCode}${item.subjectName ? ` — ${item.subjectName}` : ""}`
            : item.subjectName || "Subject"
        );
      }
    });
    return [...seen.entries()].map(([id, label]) => ({ id, label }));
  }, [announcements]);

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return sortAnnouncements(
      announcements.filter(
        (item) =>
          (subjectFilter === "all" || item.subjectId === subjectFilter) &&
          (!query ||
            item.title.toLowerCase().includes(query) ||
            item.message.toLowerCase().includes(query) ||
            item.subjectCode.toLowerCase().includes(query) ||
            item.subjectName.toLowerCase().includes(query) ||
            item.staffName.toLowerCase().includes(query))
      )
    );
  }, [announcements, search, subjectFilter]);

  const unreadCount = announcements.filter((item) => !item.isRead).length;

  function markReadLocally(id: string) {
    setAnnouncements((current) =>
      current.map((item) =>
        item.id === id ? { ...item, isRead: true } : item
      )
    );
  }

  function handleToggle(item: Announcement) {
    const opening = expandedId !== item.id;
    setExpandedId(opening ? item.id : null);
    if (opening && !item.isRead) {
      // Optimistic: clear the unread dot now, persist in the background.
      markReadLocally(item.id);
      markAnnouncementRead(item.id).catch(() => {
        // Keep the optimistic state; it will re-sync on next page load.
      });
    }
  }

  async function handleMarkAllRead() {
    const unread = announcements.filter((item) => !item.isRead);
    if (unread.length === 0 || markingAll) return;
    setMarkingAll(true);
    setError("");
    setNotice("");
    const results = await Promise.allSettled(
      unread.map((item) => markAnnouncementRead(item.id))
    );
    const succeeded = new Set(
      unread
        .filter((_, index) => results[index].status === "fulfilled")
        .map((item) => item.id)
    );
    setAnnouncements((current) =>
      current.map((item) =>
        succeeded.has(item.id) ? { ...item, isRead: true } : item
      )
    );
    if (succeeded.size === unread.length) {
      setNotice("All announcements marked as read.");
    } else {
      setError(
        "Some announcements could not be marked as read. Please try again."
      );
    }
    setMarkingAll(false);
  }

  return (
    <RequireRole role="student">
      <DashboardLayout role="Student" title="Announcements" links={STUDENT_LINKS}>
        <PageHeading
          eyebrow="Student"
          title="Announcements"
          description={
            unreadCount > 0
              ? `You have ${unreadCount} unread announcement${unreadCount === 1 ? "" : "s"} from your faculty. Pinned announcements stay at the top.`
              : "Updates from your faculty for your subjects. Pinned announcements stay at the top."
          }
          action={
            unreadCount > 0 ? (
              <button
                type="button"
                onClick={() => void handleMarkAllRead()}
                disabled={markingAll}
                className={secondaryBtnClass}
              >
                {markingAll ? "Marking…" : "Mark all as read"}
              </button>
            ) : undefined
          }
        />

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search announcements…"
            aria-label="Search announcements"
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted/70 sm:max-w-xs"
          />
          <select
            value={subjectFilter}
            onChange={(event) => setSubjectFilter(event.target.value)}
            aria-label="Filter by subject"
            className="rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
          >
            <option value="all">All subjects</option>
            {subjects.map((subject) => (
              <option key={subject.id} value={subject.id}>
                {subject.label}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading announcements…</p>
        ) : visible.length === 0 ? (
          <EmptyState
            title={
              announcements.length === 0
                ? "No announcements yet"
                : "No announcements match your filter"
            }
            description={
              announcements.length === 0
                ? "When your faculty post subject announcements, they will appear here."
                : "Try a different search term or subject."
            }
          />
        ) : (
          <div className="space-y-4">
            {visible.map((item) => (
              <AnnouncementCard
                key={item.id}
                announcement={item}
                unread={!item.isRead}
                expanded={expandedId === item.id}
                onToggle={() => handleToggle(item)}
              />
            ))}
          </div>
        )}
      </DashboardLayout>
    </RequireRole>
  );
}
