import { AnimatePresence, motion } from 'framer-motion';
import { ChevronRight, ShoppingBag } from 'lucide-react';
import { formatPaise } from '../../../utils/currency.js';
import { springSoft } from './motion.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

/**
 * Floating cart pill. Slides in with the first item and the badge pops on every change.
 */
export default function BottomCartBar({ totalItems, totalPaise, onOpenCart }) {
  const t = useT();

  return (
    <div className="sticky bottom-0 z-30 w-full px-5 pb-safe pt-3 pointer-events-none">
      <AnimatePresence>
        {totalItems > 0 && (
          <motion.button
            type="button"
            onClick={onOpenCart}
            initial={{ y: 90, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: 90, opacity: 0 }}
            transition={springSoft}
            whileTap={{ scale: 0.98 }}
            className="pointer-events-auto w-full h-14 rounded-full bg-primary text-surface shadow-lift pl-2 pr-5 flex items-center gap-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
          >
            <span className="relative w-10 h-10 rounded-full bg-surface/10 flex items-center justify-center">
              <ShoppingBag className="w-5 h-5" />
              <motion.span
                key={totalItems}
                initial={{ scale: 1.8 }}
                animate={{ scale: 1 }}
                transition={{ type: 'spring', stiffness: 520, damping: 14 }}
                className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-secondary text-primary font-sans font-bold text-[10px] leading-[18px] text-center"
              >
                {totalItems}
              </motion.span>
            </span>
            <span className="flex flex-col items-start leading-tight">
              <span className="font-sans font-semibold text-[14px]">{t('cart.view')}</span>
              <span className="font-sans text-[11px] text-surface/70">
                {totalItems === 1 ? t('common.item') : t('common.items', { n: totalItems })}
              </span>
            </span>
            <span className="ml-auto inline-flex items-center gap-1 font-sans font-semibold text-[15px] tabular">
              <motion.span
                key={totalPaise}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22 }}
              >
                {formatPaise(totalPaise)}
              </motion.span>
              <ChevronRight className="w-4 h-4" />
            </span>
          </motion.button>
        )}
      </AnimatePresence>
    </div>
  );
}
