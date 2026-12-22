import { AnimatePresence, motion } from 'framer-motion';
import { Minus, Plus } from 'lucide-react';
import { useRef } from 'react';
import { springSnappy } from './motion.js';

/**
 * Compact −/+ stepper whose number rolls up or down depending on direction.
 */
export default function QuantityStepper({
  value,
  onIncrement,
  onDecrement,
  min = 0,
  max = 50,
  label = 'item',
  tone = 'solid',
  size = 'md',
}) {
  const prev = useRef(value);
  const direction = value >= prev.current ? 1 : -1;
  prev.current = value;

  const solid = tone === 'solid';
  const pad = size === 'sm' ? 'h-8' : 'h-10';
  const btn = size === 'sm' ? 'w-8' : 'w-10';

  return (
    <div
      className={`inline-flex items-center rounded-full ${pad} ${
        solid ? 'bg-primary text-surface shadow-card' : 'bg-secondary text-primary'
      }`}
    >
      <motion.button
        type="button"
        whileTap={{ scale: 0.82 }}
        onClick={onDecrement}
        disabled={value <= min}
        aria-label={`Decrease ${label} quantity`}
        className={`${btn} h-full flex items-center justify-center rounded-full disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha`}
      >
        <Minus className="w-4 h-4" strokeWidth={2.5} />
      </motion.button>
      <span className="relative w-6 h-full overflow-hidden flex items-center justify-center font-sans font-semibold text-[14px] tabular" aria-live="polite">
        <AnimatePresence initial={false} mode="popLayout" custom={direction}>
          <motion.span
            key={value}
            custom={direction}
            initial={{ y: direction * 14, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: direction * -14, opacity: 0 }}
            transition={springSnappy}
            className="absolute"
          >
            {value}
          </motion.span>
        </AnimatePresence>
      </span>
      <motion.button
        type="button"
        whileTap={{ scale: 0.82 }}
        onClick={onIncrement}
        disabled={value >= max}
        aria-label={`Increase ${label} quantity`}
        className={`${btn} h-full flex items-center justify-center rounded-full disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha`}
      >
        <Plus className="w-4 h-4" strokeWidth={2.5} />
      </motion.button>
    </div>
  );
}
