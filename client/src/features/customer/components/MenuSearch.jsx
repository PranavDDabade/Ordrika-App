import { X } from 'lucide-react';

export default function MenuSearch({ value, onChange }) {
  return (
    <div className="w-full bg-surface rounded-md p-4 flex items-center gap-2 shrink-0">
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search dishes, drinks…"
        aria-label="Search dishes, drinks"
        className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text placeholder:text-muted focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear search"
          className="text-muted hover:text-text transition-colors shrink-0 p-0.5 rounded-sm"
        >
          <X className="w-4 h-4" />
        </button>
      )}
    </div>
  );
}
