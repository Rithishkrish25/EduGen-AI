import { ReactNode } from "react";

/**
 * Stacked-card replacement for wide tables on small screens.
 *
 * Pair with a desktop table wrapped in `hidden ... md:block`:
 *   <div className="hidden overflow-x-auto ... md:block"><table>…</table></div>
 *   <MobileCardList>{rows.map(…)}</MobileCardList>
 *
 * Cards use the institutional ivory / navy / gold palette: ivory surface,
 * navy titles, and a gold spine down the left edge. Everything is
 * min-w-0 / break-words so long names, register numbers and question text
 * wrap instead of forcing horizontal scroll on a phone.
 */

export function MobileCardList({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return <ul className={`flex flex-col gap-3 md:hidden ${className}`}>{children}</ul>;
}

export function MobileCard({
  children,
  className = "",
  tone = "default",
}: {
  children: ReactNode;
  className?: string;
  /** "muted" for summary rows (e.g. gradebook class average). */
  tone?: "default" | "muted";
}) {
  return (
    <li
      className={`relative min-w-0 overflow-hidden rounded-xl border border-border ${tone === "muted" ? "bg-surface-muted" : "bg-background"} py-4 pr-4 pl-5 [box-shadow:var(--shadow-card)] before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-accent ${className}`}
    >
      {children}
    </li>
  );
}

/** Loading / empty state shown in place of the card list on mobile. */
export function MobileCardEmpty({ children }: { children: ReactNode }) {
  return (
    <li className="rounded-xl border border-border bg-background px-4 py-6 text-center text-sm text-muted [box-shadow:var(--shadow-card)]">
      {children}
    </li>
  );
}

/** Card header: navy title on the left, optional badge/chip on the right. */
export function MobileCardHeader({
  title,
  badge,
}: {
  title: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <p className="min-w-0 text-[15px] font-semibold break-words text-primary">{title}</p>
      {badge ? <div className="shrink-0">{badge}</div> : null}
    </div>
  );
}

/** One label/value row inside a card (the table columns, stacked). */
export function CardField({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-border/60 py-2 last:border-b-0">
      <dt className="shrink-0 text-[11px] font-semibold tracking-wider text-muted uppercase">
        {label}
      </dt>
      <dd className="min-w-0 text-right text-sm font-medium break-words text-foreground">
        {children}
      </dd>
    </div>
  );
}

/** Definition-list wrapper for CardField rows, with breathing room under the header. */
export function CardFields({ children }: { children: ReactNode }) {
  return <dl className="mt-2">{children}</dl>;
}

/** Footer row for card actions (links/buttons), thumb-friendly wrapping. */
export function MobileCardActions({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`mt-3 flex flex-wrap items-center gap-2 border-t border-border/60 pt-3 ${className}`}
    >
      {children}
    </div>
  );
}
