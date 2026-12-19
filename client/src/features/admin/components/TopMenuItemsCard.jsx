import { motion } from 'framer-motion';
import { formatPaise } from '../../../utils/currency.js';

export default function TopMenuItemsCard({ items = [] }) {
  return (
    <motion.section
      aria-label="Popular menu items"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: 0.18 }}
      className="bg-surface rounded-lg p-5 flex flex-col items-start gap-3 lg:col-span-1"
    >
      <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
        Popular menu items
      </h2>

      {items.length === 0 ? (
        <p className="font-sans text-[13px] leading-[20px] text-muted">
          No eligible item sales recorded yet.
        </p>
      ) : (
        <div className="w-full flex flex-col gap-3">
          {items.map((item) => (
            <div
              key={item.name}
              className="w-full flex items-start justify-between gap-3"
            >
              <span className="font-sans font-normal text-[14px] leading-[22px] text-text">
                {item.name}
              </span>
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
                {item.unitsSold} sold · {formatPaise(item.revenuePaise)}
              </span>
            </div>
          ))}
        </div>
      )}
    </motion.section>
  );
}
