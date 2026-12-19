import { motion } from 'framer-motion';

export default function TableStatusCard({ table, index }) {
  const isAvailable = table.status === 'Available';

  return (
    <motion.article
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, delay: Math.min(index, 8) * 0.03 }}
      aria-label={`Table ${table.number}, ${table.status}, ${table.detail}`}
      className="w-full bg-surface rounded-lg p-4 flex flex-col items-start gap-2 text-left"
    >
      <div className="w-full flex items-baseline justify-between gap-2">
        <h3 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
          Table {table.number}
        </h3>
        {table.seats ? (
          <span className="font-sans text-[11px] leading-[16px] text-muted">
            {table.seats} seats
          </span>
        ) : null}
      </div>

      <span
        className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] ${
          isAvailable
            ? 'bg-secondary text-primary'
            : 'bg-warning text-text'
        }`}
      >
        {table.status}
      </span>

      <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
        {table.detail}
      </p>
    </motion.article>
  );
}
