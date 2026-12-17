"use client";

import { Subject } from "@/lib/api";
import { formatDate, formatFileSize } from "@/lib/format";
import {
  AttendanceStatus,
  RESOURCE_TYPE_LABELS,
  ResourceItem,
} from "@/lib/phase2Api";

export interface SubjectOption {
  id: string;
  code: string;
  name: string;
}

export function toSubjectOptions(subjects: Subject[]): SubjectOption[] {
  return subjects.map((subject) => ({
    id: subject.id,
    code: subject.subject_code,
    name: subject.subject_name,
  }));
}

export function SubjectSelect({
  id,
  label = "Subject",
  subjects,
  value,
  onChange,
  includeAll = false,
  allLabel = "All subjects",
}: {
  id: string;
  label?: string;
  subjects: SubjectOption[];
  value: string;
  onChange: (value: string) => void;
  includeAll?: boolean;
  allLabel?: string;
}) {
  return (
    <div className="min-w-0">
      <label
        htmlFor={id}
        className="mb-1 block text-xs font-semibold uppercase tracking-wide text-muted"
      >
        {label}
      </label>
      <select
        id={id}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground"
      >
        {includeAll && <option value="">{allLabel}</option>}
        {subjects.length === 0 && !includeAll && (
          <option value="">No subjects available</option>
        )}
        {subjects.map((subject) => (
          <option key={subject.id} value={subject.id}>
            {subject.code ? `${subject.code} — ` : ""}
            {subject.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Circular percentage ring in navy / gold, red below the 75% threshold. */
export function PercentRing({
  percentage,
  size = 92,
  label,
}: {
  percentage: number;
  size?: number;
  label?: string;
}) {
  const clamped = Math.max(0, Math.min(100, percentage));
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const low = clamped < 75;
  return (
    <div
      className="relative shrink-0"
      style={{ width: size, height: size }}
      role="img"
      aria-label={label ?? `${Math.round(clamped)} percent`}
    >
      <svg viewBox="0 0 96 96" className="h-full w-full -rotate-90">
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          strokeWidth="9"
          className="stroke-surface-muted"
        />
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          strokeWidth="9"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - clamped / 100)}
          className={low ? "stroke-danger" : "stroke-accent"}
        />
      </svg>
      <span className="absolute inset-0 flex items-center justify-center text-lg font-bold text-foreground">
        {Math.round(clamped)}%
      </span>
    </div>
  );
}

const ATTENDANCE_STYLES: Record<AttendanceStatus, string> = {
  present: "border-success/30 bg-success/10 text-success",
  absent: "border-danger/30 bg-danger/10 text-danger",
  late: "border-warning/30 bg-warning/10 text-warning",
};

export function AttendanceBadge({ status }: { status: AttendanceStatus }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold capitalize ${ATTENDANCE_STYLES[status]}`}
    >
      {status}
    </span>
  );
}

export function LowAttendanceBadge() {
  return (
    <span className="inline-flex shrink-0 items-center rounded-full border border-danger/30 bg-danger/10 px-2.5 py-0.5 text-xs font-semibold text-danger">
      Below 75%
    </span>
  );
}

const RESOURCE_ICONS: Record<ResourceItem["resourceType"], string> = {
  pdf: "PDF",
  ppt: "PPT",
  image: "IMG",
  link: "URL",
};

export function ResourceList({
  resources,
  busyId,
  onOpen,
  onDelete,
}: {
  resources: ResourceItem[];
  busyId?: string;
  onOpen: (resource: ResourceItem) => void;
  onDelete?: (resource: ResourceItem) => void;
}) {
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-background">
      {resources.map((resource) => (
        <li
          key={resource.id}
          className="flex flex-wrap items-center gap-3 px-4 py-3.5 sm:px-5"
        >
          <span
            aria-hidden="true"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-md bg-navy text-[10px] font-bold tracking-wide text-navy-foreground"
          >
            {RESOURCE_ICONS[resource.resourceType]}
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold text-foreground">
              {resource.title}
            </p>
            {resource.description && (
              <p className="mt-0.5 line-clamp-2 text-xs text-muted">
                {resource.description}
              </p>
            )}
            <p className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
              <span>
                {resource.subjectCode}
                {resource.subjectName ? ` · ${resource.subjectName}` : ""}
              </span>
              <span>{RESOURCE_TYPE_LABELS[resource.resourceType]}</span>
              {resource.fileName && (
                <span className="max-w-48 truncate">{resource.fileName}</span>
              )}
              {resource.fileSize !== null && resource.fileSize > 0 && (
                <span>{formatFileSize(resource.fileSize)}</span>
              )}
              <span>
                {resource.staffName} · {formatDate(resource.createdAt)}
              </span>
            </p>
          </div>
          <div className="flex shrink-0 gap-2">
            <button
              type="button"
              onClick={() => onOpen(resource)}
              disabled={busyId === resource.id}
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-60"
            >
              {busyId === resource.id
                ? "Opening…"
                : resource.resourceType === "link"
                  ? "Open link"
                  : "Download"}
            </button>
            {onDelete && (
              <button
                type="button"
                onClick={() => onDelete(resource)}
                disabled={busyId === resource.id}
                className="rounded-md border border-border px-3 py-1.5 text-sm font-medium text-danger hover:border-danger/40 hover:bg-danger/5 disabled:opacity-60"
              >
                Delete
              </button>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}
