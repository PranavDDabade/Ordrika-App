import { useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import { formatPaise } from '../../../utils/currency.js';

export default function RevenueOverviewCard({
  totalRevenuePaise = 0,
  revenueChart = [],
  timezone = '',
}) {
  const [hoveredCol, setHoveredCol] = useState(null);

  const columns = useMemo(() => {
    if (!Array.isArray(revenueChart) || revenueChart.length === 0) return [];
    const maxPaise = Math.max(...revenueChart.map((b) => b.amountPaise || 0), 1);
    let peakIndex = 0;
    revenueChart.forEach((b, i) => {
      if ((b.amountPaise || 0) >= (revenueChart[peakIndex]?.amountPaise || 0)) {
        peakIndex = i;
      }
    });

    return revenueChart.map((entry, idx) => ({
      hour: entry.bucket,
      amountPaise: entry.amountPaise || 0,
      amountLabel: formatPaise(entry.amountPaise || 0),
      heightPx: Math.max(12, Math.round(((entry.amountPaise || 0) / maxPaise) * 88)),
      highlighted: idx === peakIndex,
    }));
  }, [revenueChart]);

  return (
    <motion.section
      aria-label="Revenue overview"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: 0.14 }}
      className="bg-surface rounded-lg p-5 flex flex-col items-start gap-3 lg:col-span-2"
    >
      <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
        Revenue overview
      </h2>

      <div className="w-full flex flex-wrap items-start justify-between gap-4">
        <p className="font-heading font-bold text-[20px] leading-[28px] text-text whitespace-nowrap">
          {formatPaise(totalRevenuePaise)}
        </p>

        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-pre">
          {hoveredCol
            ? `${hoveredCol.hour} revenue: ${hoveredCol.amountLabel}`
            : `Today · ${timezone || 'Cafe timezone'}`}
        </p>
      </div>

      {columns.length === 0 ? (
        <div className="w-full h-[112px] flex items-center justify-center rounded-md bg-background/60">
          <p className="font-sans text-[13px] text-muted">
            No eligible paid revenue recorded today yet.
          </p>
        </div>
      ) : (
        <div
          className="w-full h-[112px] flex items-end gap-2 sm:gap-3"
          role="img"
          aria-label="Hourly eligible revenue bar chart for today"
        >
          {columns.map((col, idx) => (
            <div
              key={col.hour}
              className="flex-1 min-w-0 flex flex-col items-center gap-1"
              onMouseEnter={() => setHoveredCol(col)}
              onMouseLeave={() => setHoveredCol(null)}
            >
              <motion.div
                initial={{ height: 0 }}
                animate={{ height: col.heightPx }}
                transition={{ duration: 0.35, delay: 0.16 + idx * 0.03, ease: 'easeOut' }}
                tabIndex={0}
                onFocus={() => setHoveredCol(col)}
                onBlur={() => setHoveredCol(null)}
                aria-label={`${col.hour}: ${col.amountLabel}`}
                className={`w-5 sm:w-6 rounded-[4px] shrink-0 transition-opacity hover:opacity-85 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  col.highlighted ? 'bg-accent' : 'bg-primary'
                }`}
              />
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
                {col.hour}
              </span>
            </div>
          ))}
        </div>
      )}
    </motion.section>
  );
}
