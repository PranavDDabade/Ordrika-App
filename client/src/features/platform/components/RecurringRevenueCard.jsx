import { useState } from 'react';
import { motion } from 'framer-motion';
import { formatPaise } from '../../../utils/currency';

export default function RecurringRevenueCard({
  title = 'Captured payment volume',
  summary = '—',
  rangeLabel = 'Selected period',
  series = [],
  emptyMessage = 'No captured payment periods recorded yet.',
  isLoading = false,
}) {
  const [hoveredItem, setHoveredItem] = useState(null);
  const maxVal = Math.max(
    1,
    ...(series || []).map((item) => Number(item.amountPaise || 0))
  );

  return (
    <motion.section
      aria-label={title}
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: 0.14 }}
      className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3"
    >
      <div className="w-full flex flex-wrap items-start justify-between gap-4">
        <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
          {title}
        </h2>
        <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
          {hoveredItem
            ? `${hoveredItem.label}: ${formatPaise(hoveredItem.amountPaise)}${
                hoveredItem.secondaryText ? ` · ${hoveredItem.secondaryText}` : ''
              }`
            : rangeLabel}
        </span>
      </div>

      <p className="font-heading font-bold text-[20px] leading-[28px] text-text">
        {summary}
      </p>

      {isLoading ? (
        <div className="w-full h-[112px] bg-background/60 rounded animate-pulse" />
      ) : series.length === 0 ? (
        <div className="w-full h-[112px] flex items-center justify-center bg-background/50 rounded-md font-sans text-[13px] text-muted">
          {emptyMessage}
        </div>
      ) : (
        <div
          className="w-full h-[120px] flex items-end gap-2 sm:gap-4 pt-2 overflow-x-auto"
          role="img"
          aria-label={title}
        >
          {series.map((col, idx) => {
            const val = Number(col.amountPaise || 0);
            const heightPx =
              val > 0 ? Math.max(12, Math.round((val / maxVal) * 84)) : 6;
            const isHighlighted = col.highlighted ?? idx === series.length - 1;
            return (
              <div
                key={col.label}
                className="flex-1 min-w-[36px] flex flex-col items-center gap-1"
                onMouseEnter={() => setHoveredItem(col)}
                onMouseLeave={() => setHoveredItem(null)}
              >
                <motion.div
                  initial={{ height: 0 }}
                  animate={{ height: heightPx }}
                  transition={{
                    duration: 0.35,
                    delay: Math.min(idx, 10) * 0.025,
                    ease: 'easeOut',
                  }}
                  tabIndex={0}
                  onFocus={() => setHoveredItem(col)}
                  onBlur={() => setHoveredItem(null)}
                  aria-label={`${col.label}: ${formatPaise(val)}`}
                  className={`w-4 sm:w-6 rounded-[4px] shrink-0 transition-opacity hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    isHighlighted ? 'bg-accent' : 'bg-primary'
                  }`}
                />
                <span className="font-sans font-normal text-[11px] leading-[16px] text-muted whitespace-nowrap">
                  {col.label}
                </span>
              </div>
            );
          })}
        </div>
      )}
    </motion.section>
  );
}
