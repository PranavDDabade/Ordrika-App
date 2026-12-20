import { AnimatePresence, motion } from 'framer-motion';
import { Search, X } from 'lucide-react';

export default function MenuSearch({ value, onChange }) {
  return (
    <label className="w-full h-12 bg-surface rounded-full pl-4 pr-2 flex items-center gap-2 shadow-card focus-within:ring-2 focus-within:ring-primary transition-shadow">
      <Search className="w-[18px] h-[18px] text-muted shrink-0" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder="Search dishes, drinks…"
        aria-label="Search dishes and drinks"
        className="w-full bg-transparent font-sans text-[14px] leading-[22px] text-text placeholder:text-muted focus:outline-none [&::-webkit-search-cancel-button]:hidden"
      />
      <AnimatePresence>
        {value && (
          <motion.button
            type="button"
            initial={{ scale: 0.5, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.5, opacity: 0 }}
            onClick={() => onChange('')}
            aria-label="Clear search"
            className="w-8 h-8 rounded-full flex items-center justify-center text-muted hover:bg-background hover:text-text shrink-0"
          >
            <X className="w-4 h-4" />
          </motion.button>
        )}
      </AnimatePresence>
    </label>
  );
}
