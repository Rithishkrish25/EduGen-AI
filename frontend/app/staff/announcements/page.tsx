"use client";

import { FormEvent, useEffect, useMemo, useState } from "react";
import { AnnouncementCard } from "@/components/AnnouncementUI";
import ConfirmDialog from "@/components/ConfirmDialog";
import DashboardLayout from "@/components/DashboardLayout";
import RequireRole from "@/components/RequireRole";
import {
  EmptyState,
  Notice,
  PageHeading,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from "@/components/ClassAssignmentUI";
import { ApiError, Subject, listMySubjects } from "@/lib/api";
import {
  Announcement,
  AnnouncementStatus,
  createStaffAnnouncement,
  deleteStaffAnnouncement,
  listStaffAnnouncements,
  sortAnnouncements,
  updateStaffAnnouncement,
} from "@/lib/canvasApi";
import { STAFF_LINKS } from "@/lib/staffNav";

export default function StaffAnnouncementsPage() {
  const [announcements, setAnnouncements] = useState<Announcement[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [search, setSearch] = useState("");
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [busy, setBusy] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<Announcement | null>(null);

  // Create form state
  const [showForm, setShowForm] = useState(false);
  const [subjectId, setSubjectId] = useState("");
  const [title, setTitle] = useState("");
  const [message, setMessage] = useState("");
  const [isPinned, setIsPinned] = useState(false);
  const [formError, setFormError] = useState("");
  const [saving, setSaving] = useState<AnnouncementStatus | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([listStaffAnnouncements(), listMySubjects()])
      .then(([announcementsData, subjectsData]) => {
        if (!active) return;
        setAnnouncements(announcementsData.announcements);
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

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    const filtered = announcements.filter(
      (item) =>
        !query ||
        item.title.toLowerCase().includes(query) ||
        item.message.toLowerCase().includes(query) ||
        item.subjectCode.toLowerCase().includes(query) ||
        item.subjectName.toLowerCase().includes(query)
    );
    return sortAnnouncements(filtered);
  }, [announcements, search]);

  function replaceAnnouncement(updated: Announcement) {
    setAnnouncements((current) =>
      sortAnnouncements(
        current.map((item) => (item.id === updated.id ? updated : item))
      )
    );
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

  async function handleCreate(status: AnnouncementStatus) {
    setFormError("");
    if (!subjectId) {
      setFormError("Please choose a subject for this announcement.");
      return;
    }
    if (!title.trim()) {
      setFormError("Please enter a title.");
      return;
    }
    if (!message.trim()) {
      setFormError("Please enter the announcement message.");
      return;
    }
    setSaving(status);
    setError("");
    setNotice("");
    try {
      const { announcement } = await createStaffAnnouncement({
        subjectId,
        title: title.trim(),
        message: message.trim(),
        isPinned,
        status,
      });
      const subject = subjects.find((item) => item.id === subjectId);
      setAnnouncements((current) =>
        sortAnnouncements([
          {
            ...announcement,
            subjectCode: announcement.subjectCode || subject?.subject_code || "",
            subjectName: announcement.subjectName || subject?.subject_name || "",
          },
          ...current,
        ])
      );
      setTitle("");
      setMessage("");
      setIsPinned(false);
      setShowForm(false);
      setNotice(
        status === "published"
          ? "Announcement published. Students in this subject can now see it."
          : "Draft saved. Publish it when you are ready for students to see it."
      );
    } catch (err) {
      setFormError(
        err instanceof ApiError
          ? err.message
          : "Unable to save the announcement. Please try again."
      );
    } finally {
      setSaving(null);
    }
  }

  function handleFormSubmit(event: FormEvent) {
    event.preventDefault();
    void handleCreate("published");
  }

  function handleTogglePin(item: Announcement) {
    void runAction(
      `pin-${item.id}`,
      async () => {
        const { announcement } = await updateStaffAnnouncement(item.id, {
          isPinned: !item.isPinned,
        });
        replaceAnnouncement({
          ...item,
          ...announcement,
          isPinned: announcement.id ? announcement.isPinned : !item.isPinned,
        });
      },
      item.isPinned ? "Announcement unpinned." : "Announcement pinned to the top."
    );
  }

  function handleToggleStatus(item: Announcement) {
    const next: AnnouncementStatus =
      item.status === "published" ? "draft" : "published";
    void runAction(
      `status-${item.id}`,
      async () => {
        const { announcement } = await updateStaffAnnouncement(item.id, {
          status: next,
        });
        replaceAnnouncement({
          ...item,
          ...announcement,
          status: announcement.id ? announcement.status : next,
        });
      },
      next === "published"
        ? "Announcement published."
        : "Announcement moved back to draft. Students can no longer see it."
    );
  }

  return (
    <RequireRole role="staff">
      <DashboardLayout role="Staff" title="Announcements" links={STAFF_LINKS}>
        <PageHeading
          eyebrow="Faculty"
          title="Announcements"
          description="Post subject announcements for your students. Pinned announcements stay at the top of the student list."
          action={
            <button
              type="button"
              onClick={() => setShowForm((current) => !current)}
              aria-expanded={showForm}
              className={primaryBtnClass}
            >
              {showForm ? "Close form" : "New announcement"}
            </button>
          }
        />

        {error && <Notice kind="error">{error}</Notice>}
        {notice && <Notice kind="success">{notice}</Notice>}

        {showForm && (
          <form
            onSubmit={handleFormSubmit}
            className="mb-6 rounded-lg border border-border bg-background p-5 sm:p-6"
          >
            <span className="section-label">New Announcement</span>
            {formError && (
              <p role="alert" className="mt-3 text-sm text-danger">
                {formError}
              </p>
            )}
            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="announcement-subject" className={labelClass}>
                  Subject
                </label>
                <select
                  id="announcement-subject"
                  value={subjectId}
                  onChange={(event) => setSubjectId(event.target.value)}
                  className={inputClass}
                >
                  {subjects.length === 0 && (
                    <option value="">No subjects assigned</option>
                  )}
                  {subjects.map((subject) => (
                    <option key={subject.id} value={subject.id}>
                      {subject.subject_code} — {subject.subject_name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex items-end pb-1">
                <label className="flex cursor-pointer items-center gap-2 text-sm font-medium text-foreground">
                  <input
                    type="checkbox"
                    checked={isPinned}
                    onChange={(event) => setIsPinned(event.target.checked)}
                    className="h-4 w-4 accent-[#b8862c]"
                  />
                  Pin to the top of the student list
                </label>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="announcement-title" className={labelClass}>
                  Title
                </label>
                <input
                  id="announcement-title"
                  type="text"
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="e.g. Unit 3 notes uploaded"
                  maxLength={200}
                  className={inputClass}
                />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="announcement-message" className={labelClass}>
                  Message
                </label>
                <textarea
                  id="announcement-message"
                  value={message}
                  onChange={(event) => setMessage(event.target.value)}
                  placeholder="Write the announcement for your students…"
                  rows={5}
                  maxLength={5000}
                  className={`${inputClass} resize-y`}
                />
              </div>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              <button
                type="submit"
                disabled={saving !== null}
                className={primaryBtnClass}
              >
                {saving === "published" ? "Publishing…" : "Publish announcement"}
              </button>
              <button
                type="button"
                onClick={() => void handleCreate("draft")}
                disabled={saving !== null}
                className={secondaryBtnClass}
              >
                {saving === "draft" ? "Saving…" : "Save as draft"}
              </button>
            </div>
          </form>
        )}

        <div className="mb-4 flex flex-wrap items-center gap-2">
          <h3 className="mr-2 text-lg font-semibold text-foreground">
            Your announcements
          </h3>
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search title, message or subject…"
            aria-label="Search announcements"
            className="min-w-0 flex-1 rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted/70 sm:max-w-xs"
          />
        </div>

        {loading ? (
          <p className="text-sm text-muted">Loading announcements…</p>
        ) : visible.length === 0 ? (
          <EmptyState
            title={
              announcements.length === 0
                ? "No announcements yet"
                : "No announcements match your search"
            }
            description={
              announcements.length === 0
                ? "Use “New announcement” to post your first subject announcement for students."
                : "Try a different search term."
            }
          />
        ) : (
          <div className="space-y-4">
            {visible.map((item) => (
              <AnnouncementCard
                key={item.id}
                announcement={item}
                showStatus
                expanded={expandedId === item.id}
                onToggle={() =>
                  setExpandedId((current) =>
                    current === item.id ? null : item.id
                  )
                }
                actions={
                  <span className="ml-auto flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => handleTogglePin(item)}
                      disabled={busy !== ""}
                      className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-accent/60 hover:bg-accent/5 disabled:opacity-60"
                    >
                      {busy === `pin-${item.id}`
                        ? "Saving…"
                        : item.isPinned
                          ? "Unpin"
                          : "Pin"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleStatus(item)}
                      disabled={busy !== ""}
                      className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-foreground hover:border-primary/40 hover:bg-primary/5 disabled:opacity-60"
                    >
                      {busy === `status-${item.id}`
                        ? "Saving…"
                        : item.status === "published"
                          ? "Move to draft"
                          : "Publish"}
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      disabled={busy !== ""}
                      className="rounded-md border border-danger/40 px-3 py-1.5 text-sm font-medium text-danger hover:bg-danger/5 disabled:opacity-60"
                    >
                      Delete
                    </button>
                  </span>
                }
              />
            ))}
          </div>
        )}

        <ConfirmDialog
          open={deleteTarget !== null}
          title="Delete this announcement?"
          message={
            deleteTarget
              ? `“${deleteTarget.title}” will be removed for all students. This cannot be undone.`
              : ""
          }
          confirmLabel="Delete announcement"
          variant="danger"
          loading={busy === "delete"}
          onCancel={() => setDeleteTarget(null)}
          onConfirm={() => {
            if (!deleteTarget) return;
            const target = deleteTarget;
            void runAction(
              "delete",
              async () => {
                await deleteStaffAnnouncement(target.id);
                setAnnouncements((current) =>
                  current.filter((item) => item.id !== target.id)
                );
                setDeleteTarget(null);
              },
              "Announcement deleted."
            );
          }}
        />
      </DashboardLayout>
    </RequireRole>
  );
}
