"use client";

import { useEffect, useState } from "react";
import {
  ClassAssignment,
  ClassAssignmentStatus,
  deadlineLabel,
  isPastDeadline,
  studentAssignmentState,
} from "@/lib/classAssignmentApi";

export const inputClass =
  "w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-muted/70";
export const labelClass =
  "mb-1 block text-xs font-semibold uppercase tracking-wide text-muted";
export const primaryBtnClass =
  "rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:cursor-not-allowed disabled:opacity-60";
export const secondaryBtnClass =
  "rounded-md border border-border bg-background px-4 py-2 text-sm font-medium text-foreground hover:border-primary/40 hover:bg-primary/5 disabled:cursor-not-allowed disabled:opacity-60";

/** Re-renders once a minute so countdowns stay honest. */
export function useNow(): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 60000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const STAFF_STATUS_STYLES: Record<ClassAssignmentStatus, string> = {
  draft: "border-warning/30 bg-warning/10 text-warning",
  published: "border-success/30 bg-success/10 text-success",
  closed: "border-border bg-surface-muted text-muted",
};

export function AssignmentStatusBadge({
  status,
}: {
  status: ClassAssignmentStatus;
}) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${STAFF_STATUS_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

const STUDENT_STATE: Record<
  string,
  { label: string; classes: string }
> = {
  graded: { label: "Graded", classes: "border-success/30 bg-success/10 text-success" },
  submitted: { label: "Submitted", classes: "border-primary/30 bg-primary/5 text-primary" },
  late: { label: "Submitted late", classes: "border-warning/30 bg-warning/10 text-warning" },
  missing: { label: "Missing", classes: "border-danger/30 bg-danger/10 text-danger" },
  todo: { label: "To do", classes: "border-accent/40 bg-accent/10 text-accent-hover" },
  closed: { label: "Closed", classes: "border-border bg-surface-muted text-muted" },
};

export function StudentStateBadge({
  assignment,
  now,
}: {
  assignment: ClassAssignment;
  now?: Date;
}) {
  const state = studentAssignmentState(assignment, now);
  const meta = STUDENT_STATE[state];
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${meta.classes}`}
    >
      {meta.label}
    </span>
  );
}

export function LateBadge() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-warning/30 bg-warning/10 px-2 py-0.5 text-[11px] font-semibold text-warning">
      Late
    </span>
  );
}

export function DeadlinePill({
  deadline,
  now,
}: {
  deadline: string;
  now?: Date;
}) {
  const overdue = isPastDeadline(deadline, now);
  const dueSoon =
    !overdue &&
    new Date(deadline).getTime() - (now ?? new Date()).getTime() < 86400000;
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-xs font-semibold ${
        overdue
          ? "border-danger/30 bg-danger/10 text-danger"
          : dueSoon
            ? "border-warning/30 bg-warning/10 text-warning"
            : "border-border bg-surface-muted text-muted"
      }`}
    >
      <span aria-hidden="true">◷</span>
      {deadlineLabel(deadline, now)}
    </span>
  );
}

export function SubmissionProgress({
  submitted,
  total,
}: {
  submitted: number;
  total: number;
}) {
  const pct = total > 0 ? Math.min(100, Math.round((submitted / total) * 100)) : 0;
  return (
    <div>
      <div className="flex items-center justify-between text-xs text-muted">
        <span>
          <span className="font-semibold text-foreground">{submitted}</span>
          {" of "}
          {total} submitted
        </span>
        <span className="font-semibold text-foreground">{pct}%</span>
      </div>
      <div
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-surface-muted"
        role="progressbar"
        aria-valuenow={pct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${submitted} of ${total} students submitted`}
      >
        <div
          className="h-full rounded-full bg-gradient-to-r from-primary to-accent transition-all"
          style={{ width: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="mb-6 flex flex-wrap items-start justify-between gap-4 border-l-2 border-accent pl-4">
      <div className="min-w-0">
        <span className="section-label">{eyebrow}</span>
        <h2 className="mt-1 text-xl font-bold tracking-tight text-foreground">
          {title}
        </h2>
        <p className="mt-1 max-w-2xl text-sm text-muted">{description}</p>
      </div>
      {action}
    </div>
  );
}

export function Notice({
  kind,
  children,
}: {
  kind: "error" | "success" | "info";
  children: React.ReactNode;
}) {
  const classes =
    kind === "error"
      ? "border-danger/30 bg-danger/5 text-danger"
      : kind === "success"
        ? "border-success/30 bg-success/5 text-success"
        : "border-accent/40 bg-accent/5 text-foreground";
  return (
    <p
      role={kind === "error" ? "alert" : "status"}
      className={`mb-4 rounded-md border px-4 py-3 text-sm ${classes}`}
    >
      {children}
    </p>
  );
}

export function EmptyState({
  title,
  description,
}: {
  title: string;
  description: string;
}) {
  return (
    <div className="rounded-lg border border-dashed border-border-strong bg-background px-6 py-12 text-center">
      <p className="text-base font-semibold text-foreground">{title}</p>
      <p className="mx-auto mt-1 max-w-md text-sm text-muted">{description}</p>
    </div>
  );
}
