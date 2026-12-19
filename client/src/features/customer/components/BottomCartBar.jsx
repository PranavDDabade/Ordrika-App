import { motion, AnimatePresence } from 'framer-motion';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { formatPaise } from '../../../utils/currency.js';

export default function BottomCartBar({ totalItems, totalPaise, onOpenCart }) {
  const { table } = useCustomerSession();
  const itemWord = totalItems === 1 ? 'item' : 'items';
  const tableText = table?.label || (table?.number ? `Table ${table.number}` : 'Your table');

  return (
    <footer className="sticky bottom-0 z-20 w-full bg-surface p-6 flex flex-col items-start gap-2 shrink-0">
      <AnimatePresence mode="wait" initial={false}>
        <motion.p
          key={totalItems}
          initial={{ opacity: 0.6, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18 }}
          className="font-sans font-normal text-[12px] leading-[18px] text-muted"
        >
          {totalItems} {itemWord} added · {tableText}
        </motion.p>
      </AnimatePresence>

      <motion.button
        type="button"
        onClick={onOpenCart}
        whileHover={{ scale: 1.01 }}
        whileTap={{ scale: 0.98 }}
        transition={{ duration: 0.14 }}
        className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] flex items-center justify-center gap-12 min-[375px]:gap-[88px]"
      >
        <span>View cart</span>
        <motion.span
          key={totalPaise}
          initial={{ opacity: 0.7, scale: 0.96 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.16 }}
        >
          {formatPaise(totalPaise)}
        </motion.span>
      </motion.button>
    </footer>
  );
}
