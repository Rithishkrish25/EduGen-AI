"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  EmptyState,
  Notice,
  inputClass,
  labelClass,
  primaryBtnClass,
  secondaryBtnClass,
} from "@/components/ClassAssignmentUI";
import { UnreadBadge, initials } from "@/components/CanvasExtraUI";
import { SubjectOption, SubjectSelect } from "@/components/Phase2UI";
import { ApiError } from "@/lib/api";
import {
  InboxContact,
  InboxMessage,
  InboxRole,
  InboxThreadSummary,
  createInboxThread,
  getInboxThread,
  listInboxContacts,
  listInboxThreads,
  markInboxThreadRead,
  replyToInboxThread,
} from "@/lib/canvasExtraApi";
import { formatDateTime } from "@/lib/format";

/**
 * Staff<->student inbox workspace shared by /staff/inbox and
 * /student/inbox: thread list with unread counts, conversation view
 * with reply, and a compose form scoped to shared subjects.
 */
export default function InboxWorkspace({
  role,
  subjects,
}: {
  role: InboxRole;
  subjects: SubjectOption[];
}) {
  const [threads, setThreads] = useState<InboxThreadSummary[]>([]);
  const [unreadTotal, setUnreadTotal] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [messages, setMessages] = useState<InboxMessage[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  const [composing, setComposing] = useState(false);
  const [composeSubjectId, setComposeSubjectId] = useState("");
  const [contacts, setContacts] = useState<InboxContact[]>([]);
  const [recipientId, setRecipientId] = useState("");
  const [composeTitle, setComposeTitle] = useState("");
  const [composeBody, setComposeBody] = useState("");
  const [composeBusy, setComposeBusy] = useState(false);

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const recipientLabel = role === "staff" ? "Student" : "Faculty member";

  const refreshThreads = useCallback(async () => {
    const data = await listInboxThreads(role);
    setThreads(data.threads);
    setUnreadTotal(data.unreadTotal);
    return data.threads;
  }, [role]);

  useEffect(() => {
    let active = true;
    listInboxThreads(role)
      .then((data) => {
        if (!active) return;
        setThreads(data.threads);
        setUnreadTotal(data.unreadTotal);
        if (data.threads.length > 0) {
          setSelectedId((current) => current || data.threads[0].id);
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError ? err.message : "Unable to load your inbox."
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [role]);

  useEffect(() => {
    if (!selectedId) return;
    let active = true;
    getInboxThread(role, selectedId)
      .then(async (data) => {
        if (!active) return;
        setMessages(data.messages);
        if (data.thread.unreadCount > 0) {
          await markInboxThreadRead(role, selectedId).catch(() => undefined);
          if (!active) return;
          setThreads((current) =>
            current.map((thread) =>
              thread.id === selectedId
                ? { ...thread, unreadCount: 0 }
                : thread
            )
          );
          setUnreadTotal((current) =>
            Math.max(0, current - data.thread.unreadCount)
          );
        }
      })
      .catch((err) => {
        if (active) {
          setMessages([]);
          setError(
            err instanceof ApiError
              ? err.message
              : "Unable to open this conversation."
          );
        }
      });
    return () => {
      active = false;
    };
  }, [role, selectedId]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages.length]);

  useEffect(() => {
    if (!composing) return;
    let active = true;
    listInboxContacts(role, composeSubjectId || undefined)
      .then((data) => {
        if (!active) return;
        setContacts(data.contacts);
        setRecipientId((current) =>
          data.contacts.some((c) => c.id === current)
            ? current
            : data.contacts[0]?.id ?? ""
        );
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof ApiError
              ? err.message
              : `Unable to load ${recipientLabel.toLowerCase()} contacts.`
          );
        }
      });
    return () => {
      active = false;
    };
  }, [composing, composeSubjectId, role, recipientLabel]);

  const selected = threads.find((thread) => thread.id === selectedId) ?? null;

  async function handleReply(event: FormEvent) {
    event.preventDefault();
    const text = reply.trim();
    if (!text || !selectedId) return;
    setSending(true);
    setError("");
    try {
      const data = await replyToInboxThread(role, selectedId, text);
      setMessages((current) => [...current, data.message]);
      setReply("");
      await refreshThreads().catch(() => undefined);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to send your reply."
      );
    } finally {
      setSending(false);
    }
  }

  async function handleCompose(event: FormEvent) {
    event.preventDefault();
    if (!recipientId) {
      setError(`Please choose a ${recipientLabel.toLowerCase()}.`);
      return;
    }
    if (!composeTitle.trim() || !composeBody.trim()) {
      setError("Please add a subject line and a message.");
      return;
    }
    setComposeBusy(true);
    setError("");
    try {
      const data = await createInboxThread(role, {
        recipientId,
        subjectId: composeSubjectId || null,
        title: composeTitle.trim(),
        body: composeBody.trim(),
      });
      setComposing(false);
      setComposeTitle("");
      setComposeBody("");
      setNotice("Message sent.");
      await refreshThreads().catch(() => undefined);
      setSelectedId(data.thread.id);
      setMessages(data.messages);
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "Unable to send your message."
      );
    } finally {
      setComposeBusy(false);
    }
  }

  if (loading) {
    return <p className="text-sm text-muted">Loading your inbox…</p>;
  }

  return (
    <div>
      {error && <Notice kind="error">{error}</Notice>}
      {notice && <Notice kind="success">{notice}</Notice>}

      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted">
          {threads.length} conversation{threads.length === 1 ? "" : "s"}
          {unreadTotal > 0 && (
            <span className="ml-2 inline-flex items-center gap-1.5 font-semibold text-foreground">
              <UnreadBadge count={unreadTotal} /> unread
            </span>
          )}
        </p>
        <button
          type="button"
          className={primaryBtnClass}
          onClick={() => {
            setComposing((current) => !current);
            setNotice("");
          }}
        >
          {composing ? "Close compose" : "New message"}
        </button>
      </div>

      {composing && (
        <form
          onSubmit={handleCompose}
          className="mb-5 rounded-lg border border-border bg-background p-5"
        >
          <h3 className="text-base font-semibold text-foreground">
            New message
          </h3>
          <p className="mt-0.5 text-xs text-muted">
            {role === "staff"
              ? "You can message students in your subjects."
              : "You can message faculty assigned to your subjects."}
          </p>
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
            <SubjectSelect
              id="inbox-compose-subject"
              label="Subject context (optional)"
              subjects={subjects}
              value={composeSubjectId}
              onChange={setComposeSubjectId}
              includeAll
              allLabel="No specific subject"
            />
            <div>
              <label htmlFor="inbox-recipient" className={labelClass}>
                {recipientLabel}
              </label>
              <select
                id="inbox-recipient"
                value={recipientId}
                onChange={(event) => setRecipientId(event.target.value)}
                className={inputClass}
              >
                {contacts.length === 0 && (
                  <option value="">No contacts available</option>
                )}
                {contacts.map((contact) => (
                  <option key={contact.id} value={contact.id}>
                    {contact.name}
                    {contact.registerNumber
                      ? ` — ${contact.registerNumber}`
                      : contact.employeeId
                        ? ` — ${contact.employeeId}`
                        : ""}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div className="mt-4">
            <label htmlFor="inbox-title" className={labelClass}>
              Subject line
            </label>
            <input
              id="inbox-title"
              value={composeTitle}
              onChange={(event) => setComposeTitle(event.target.value)}
              maxLength={255}
              placeholder={
                role === "staff"
                  ? "e.g. Feedback on Assignment 2"
                  : "e.g. Doubt in Unit 3"
              }
              className={inputClass}
            />
          </div>
          <div className="mt-4">
            <label htmlFor="inbox-body" className={labelClass}>
              Message
            </label>
            <textarea
              id="inbox-body"
              value={composeBody}
              onChange={(event) => setComposeBody(event.target.value)}
              maxLength={5000}
              rows={4}
              className={inputClass}
              placeholder="Write your message…"
            />
          </div>
          <div className="mt-4 flex gap-2">
            <button type="submit" disabled={composeBusy} className={primaryBtnClass}>
              {composeBusy ? "Sending…" : "Send message"}
            </button>
            <button
              type="button"
              className={secondaryBtnClass}
              onClick={() => setComposing(false)}
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {threads.length === 0 && !composing ? (
        <EmptyState
          title="No conversations yet"
          description={
            role === "staff"
              ? "Start a direct conversation with a student in your subjects using New message."
              : "Message your faculty directly using New message — replies will appear here."
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <ul
            className="max-h-[36rem] divide-y divide-border overflow-y-auto rounded-lg border border-border bg-background"
            aria-label="Conversations"
          >
            {threads.map((thread) => {
              const active = thread.id === selectedId;
              return (
                <li key={thread.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(thread.id)}
                    aria-current={active ? "true" : undefined}
                    className={`flex w-full items-start gap-3 px-4 py-3.5 text-left transition-colors ${
                      active
                        ? "bg-primary/5 shadow-[inset_3px_0_0_var(--accent)]"
                        : "hover:bg-surface-muted/60"
                    }`}
                  >
                    <span
                      aria-hidden="true"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-navy text-xs font-bold text-navy-foreground"
                    >
                      {initials(thread.otherParty.name)}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center justify-between gap-2">
                        <span className="truncate text-sm font-semibold text-foreground">
                          {thread.otherParty.name}
                        </span>
                        <UnreadBadge count={thread.unreadCount} />
                      </span>
                      <span className="block truncate text-sm font-medium text-foreground/80">
                        {thread.title}
                      </span>
                      {thread.lastMessagePreview && (
                        <span
                          className={`mt-0.5 line-clamp-2 block text-xs ${
                            thread.unreadCount > 0
                              ? "font-semibold text-foreground"
                              : "text-muted"
                          }`}
                        >
                          {thread.lastMessagePreview}
                        </span>
                      )}
                      <span className="mt-1 block text-[11px] text-muted">
                        {thread.subject
                          ? `${thread.subject.code} · `
                          : ""}
                        {formatDateTime(thread.lastMessageAt)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>

          <section className="flex min-h-96 flex-col overflow-hidden rounded-lg border border-border bg-background">
            {selected ? (
              <>
                <header className="border-b border-border bg-surface-muted/50 px-5 py-4">
                  <h3 className="text-base font-semibold text-foreground">
                    {selected.title}
                  </h3>
                  <p className="mt-0.5 text-xs text-muted">
                    {selected.otherParty.name}
                    {selected.otherParty.registerNumber
                      ? ` · ${selected.otherParty.registerNumber}`
                      : ""}
                    {selected.subject
                      ? ` · ${selected.subject.code} — ${selected.subject.name}`
                      : ""}
                  </p>
                </header>
                <div className="max-h-[28rem] flex-1 space-y-3 overflow-y-auto px-5 py-4">
                  {messages.length === 0 ? (
                    <p className="text-sm text-muted">No messages yet.</p>
                  ) : (
                    messages.map((message) => (
                      <div
                        key={message.id}
                        className={`flex ${message.mine ? "justify-end" : "justify-start"}`}
                      >
                        <div
                          className={`max-w-[85%] rounded-lg px-4 py-3 sm:max-w-[75%] ${
                            message.mine
                              ? "bg-primary text-primary-foreground"
                              : "border border-border bg-surface-muted/60 text-foreground"
                          }`}
                        >
                          <p className="whitespace-pre-wrap text-sm leading-relaxed">
                            {message.body}
                          </p>
                          <p
                            className={`mt-1.5 text-[11px] ${
                              message.mine
                                ? "text-primary-foreground/70"
                                : "text-muted"
                            }`}
                          >
                            {message.mine ? "You" : message.senderName} ·{" "}
                            {formatDateTime(message.createdAt)}
                            {message.mine && message.readAt ? " · Read" : ""}
                          </p>
                        </div>
                      </div>
                    ))
                  )}
                  <div ref={messagesEndRef} />
                </div>
                <form
                  onSubmit={handleReply}
                  className="border-t border-border px-5 py-4"
                >
                  <label htmlFor="inbox-reply" className={labelClass}>
                    Reply
                  </label>
                  <div className="flex items-end gap-2">
                    <textarea
                      id="inbox-reply"
                      value={reply}
                      onChange={(event) => setReply(event.target.value)}
                      maxLength={5000}
                      rows={2}
                      placeholder={`Reply to ${selected.otherParty.name}…`}
                      className={inputClass}
                    />
                    <button
                      type="submit"
                      disabled={sending || !reply.trim()}
                      className={`${primaryBtnClass} shrink-0`}
                    >
                      {sending ? "Sending…" : "Send"}
                    </button>
                  </div>
                </form>
              </>
            ) : (
              <div className="flex flex-1 items-center justify-center px-6 py-16 text-center">
                <p className="text-sm text-muted">
                  Select a conversation to read and reply.
                </p>
              </div>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
