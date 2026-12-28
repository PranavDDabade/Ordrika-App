import { motion } from 'framer-motion';
import { ChevronRight } from 'lucide-react';

/** One table as a row. Its guests, orders and money are in the popup that a tap opens. */
export default function TableStatusCard({ table, index, currentUserId, onOpen }) {
  const isAvailable = table.status === 'Available';
  const isMine =
    Boolean(table.assignedWaiter?.id) && String(table.assignedWaiter.id) === String(currentUserId);
  const place = [table.seats && `${table.seats} seats`, isMine && 'Your table'].filter(Boolean);

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      aria-haspopup="dialog"
      aria-label={`Open table ${table.number}, ${table.status}`}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, delay: Math.min(index, 8) * 0.03 }}
      className="w-full min-h-[68px] bg-surface rounded-lg px-4 py-3 flex items-center gap-3 text-left hover:bg-secondary/40 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
    >
      <span className="min-w-0 flex-1 flex flex-col">
        <span className="font-heading font-semibold text-[16px] leading-[24px] text-text truncate">
          Table {table.number}
        </span>
        {place.length > 0 && (
          <span className="font-sans text-[12px] leading-[18px] text-muted">{place.join(' · ')}</span>
        )}
      </span>
      <span
        className={`shrink-0 px-3 py-1 rounded-sm font-sans text-[12px] leading-[18px] ${
          isAvailable ? 'bg-secondary text-primary' : 'bg-warning text-text'
        }`}
      >
        {table.status}
      </span>
      <ChevronRight className="w-5 h-5 shrink-0 text-muted" aria-hidden="true" />
    </motion.button>
  );
}
