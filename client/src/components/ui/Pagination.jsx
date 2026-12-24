export default function Pagination({ pagination, onPage }) {
  const { page, totalPages, total } = pagination;
  if (totalPages <= 1) return null;
  const button =
    'px-3 py-1.5 rounded-sm bg-background text-text disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
  return (
    <nav
      aria-label="Pages"
      className="px-5 py-3 border-t border-border flex items-center justify-between gap-3 font-sans text-[12px] text-muted"
    >
      <span>
        Page {page} of {totalPages} ({total} in total)
      </span>
      <div className="flex items-center gap-2">
        <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className={button}>
          Previous
        </button>
        <button type="button" disabled={page >= totalPages} onClick={() => onPage(page + 1)} className={button}>
          Next
        </button>
      </div>
    </nav>
  );
}
