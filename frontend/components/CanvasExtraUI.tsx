"use client";

import {
  MASTERY_LABELS,
  MasteryCell,
  MasteryLevel,
  ModuleItemType,
} from "@/lib/canvasExtraApi";

/**
 * Shared premium ivory/navy/gold pieces for Canvas extras (Task C):
 * mastery heatmap cells/badges, progress bars, module item chips.
 */

const LEVEL_STYLES: Record<MasteryLevel, string> = {
  mastered: "border-success/40 bg-success/15 text-success",
  proficient: "border-primary/30 bg-primary/10 text-primary",
  developing: "border-accent/50 bg-accent/15 text-accent-hover",
  beginning: "border-danger/40 bg-danger/10 text-danger",
  no_evidence: "border-border bg-surface-muted text-muted",
};

export function MasteryBadge({ level }: { level: MasteryLevel }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold ${LEVEL_STYLES[level]}`}
    >
      {MASTERY_LABELS[level]}
    </span>
  );
}

/** One heatmap cell: percentage + evidence count, colour by band. */
export function MasteryHeatCell({ cell }: { cell: MasteryCell }) {
  if (cell.percentage === null) {
    return (
      <span
        className="inline-flex min-w-16 flex-col items-center rounded-md border border-dashed border-border bg-surface-muted/60 px-2 py-1.5 text-xs text-muted"
        title="No graded evidence aligned to this outcome yet"
      >
        <span className="font-semibold">—</span>
        <span className="text-[10px]">no evidence</span>
      </span>
    );
  }
  return (
    <span
      className={`inline-flex min-w-16 flex-col items-center rounded-md border px-2 py-1.5 ${LEVEL_STYLES[cell.level]}`}
      title={`${MASTERY_LABELS[cell.level]} · ${cell.earned}/${cell.possible} marks across ${cell.evidenceCount} assessment${cell.evidenceCount === 1 ? "" : "s"}`}
    >
      <span className="text-sm font-bold tabular-nums">
        {Math.round(cell.percentage)}%
      </span>
      <span className="text-[10px] font-medium opacity-80">
        {cell.evidenceCount} evidence
      </span>
    </span>
  );
}

export function MasteryLegend() {
  const bands: Array<{ level: MasteryLevel; range: string }> = [
    { level: "mastered", range: "85–100%" },
    { level: "proficient", range: "70–84%" },
    { level: "developing", range: "50–69%" },
    { level: "beginning", range: "below 50%" },
    { level: "no_evidence", range: "not assessed" },
  ];
  return (
    <ul className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-muted" aria-label="Mastery bands">
      {bands.map((band) => (
        <li key={band.level} className="flex items-center gap-1.5">
          <MasteryBadge level={band.level} />
          <span>{band.range}</span>
        </li>
      ))}
    </ul>
  );
}

export function ProgressBar({
  percentage,
  label,
}: {
  percentage: number;
  label: string;
}) {
  const clamped = Math.max(0, Math.min(100, percentage));
  return (
    <div
      className="h-2 overflow-hidden rounded-full bg-surface-muted"
      role="progressbar"
      aria-valuenow={Math.round(clamped)}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-label={label}
    >
      <div
        className="h-full rounded-full bg-gradient-to-r from-primary to-accent transition-all"
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}

const ITEM_TYPE_META: Record<ModuleItemType, { label: string; icon: string }> = {
  resource: { label: "Resource", icon: "DOC" },
  assignment: { label: "Assignment", icon: "ASN" },
  quiz: { label: "Quiz", icon: "QUIZ" },
};

export function ModuleItemIcon({ itemType }: { itemType: ModuleItemType }) {
  const meta = ITEM_TYPE_META[itemType];
  return (
    <span
      aria-hidden="true"
      title={meta.label}
      className="flex h-10 w-11 shrink-0 items-center justify-center rounded-md bg-navy text-[9px] font-bold tracking-wide text-navy-foreground"
    >
      {meta.icon}
    </span>
  );
}

export function itemTypeLabel(itemType: ModuleItemType): string {
  return ITEM_TYPE_META[itemType].label;
}

export function UnreadBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span
      className="inline-flex min-w-6 shrink-0 items-center justify-center rounded-full bg-accent px-1.5 py-0.5 text-[11px] font-bold text-accent-foreground"
      aria-label={`${count} unread`}
    >
      {count > 99 ? "99+" : count}
    </span>
  );
}

export function initials(name: string): string {
  return name
    .replace(/\(Demo\)/g, "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() ?? "")
    .join("");
}
