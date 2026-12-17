interface PaginationProps {
  page: number;
  totalPages: number;
  onPageChange: (page: number) => void;
}

export default function Pagination({ page, totalPages, onPageChange }: PaginationProps) {
  // APIs can report totalPages 0 for an empty list; never show "Page 1 of 0".
  const safeTotal = Math.max(1, totalPages || 1);
  const safePage = Math.min(Math.max(1, page || 1), safeTotal);
  return (
    <nav
      aria-label="Pagination"
      className="flex items-center justify-between border-t border-border px-1 py-3 text-sm text-muted"
    >
      <span aria-live="polite">
        Page {safePage} of {safeTotal}
      </span>
      <div className="flex gap-2">
        <button
          type="button"
          disabled={safePage <= 1}
          onClick={() => onPageChange(safePage - 1)}
          aria-label="Previous page"
          className="rounded-md border border-border px-3 py-1 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Previous
        </button>
        <button
          type="button"
          disabled={safePage >= safeTotal}
          onClick={() => onPageChange(safePage + 1)}
          aria-label="Next page"
          className="rounded-md border border-border px-3 py-1 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Next
        </button>
      </div>
    </nav>
  );
}
