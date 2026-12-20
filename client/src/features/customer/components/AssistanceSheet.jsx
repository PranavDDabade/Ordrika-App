import { motion } from 'framer-motion';
import { BellRing, Check, GlassWater, ReceiptText, UtensilsCrossed } from 'lucide-react';
import BottomSheet from './BottomSheet.jsx';
import { ASSISTANCE_OPTIONS, useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { listContainer, listItem } from './motion.js';

const ICONS = {
  waiter_assistance: BellRing,
  water: GlassWater,
  cutlery: UtensilsCrossed,
  bill: ReceiptText,
};

const STATUS_LABEL = {
  submitting: 'Sending…',
  pending: 'Requested',
  acknowledged: 'On the way',
};

export default function AssistanceSheet({ open, onClose }) {
  const { table, assistanceByType, assistanceNotice, requestAssistance, cafe } =
    useCustomerSession();
  const tableLabel = table?.label || (table?.number ? `Table ${table.number}` : 'your table');
  const disabled = cafe?.orderingPreferences?.tableService === false;

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      labelId="assistance-title"
      title="How can we help?"
      subtitle={`We'll send a waiter to ${tableLabel}.`}
    >
      {disabled ? (
        <p className="font-sans text-[14px] leading-[22px] text-muted pb-4">
          Table service is turned off right now. Please visit the counter.
        </p>
      ) : (
        <motion.ul
          variants={listContainer}
          initial="initial"
          animate="animate"
          className="grid grid-cols-2 gap-3 pb-2"
        >
          {ASSISTANCE_OPTIONS.map((opt) => {
            const Icon = ICONS[opt.type] || BellRing;
            const status = assistanceByType[opt.type] || 'idle';
            const busy = status === 'submitting' || status === 'pending' || status === 'acknowledged';
            return (
              <motion.li key={opt.type} variants={listItem}>
                <motion.button
                  type="button"
                  whileTap={{ scale: busy ? 1 : 0.96 }}
                  disabled={busy}
                  onClick={() => requestAssistance(opt.type)}
                  className={`relative w-full h-full text-left rounded-lg p-4 flex flex-col gap-3 border transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    busy
                      ? 'bg-secondary border-transparent'
                      : 'bg-background border-border hover:border-mocha/60'
                  }`}
                >
                  <span
                    className={`relative w-10 h-10 rounded-full flex items-center justify-center ${
                      busy ? 'bg-primary text-surface' : 'bg-surface text-primary shadow-card'
                    }`}
                  >
                    {status === 'pending' && (
                      <span className="absolute inset-0 rounded-full bg-primary animate-pulse-ring" aria-hidden="true" />
                    )}
                    {status === 'acknowledged' ? (
                      <Check className="w-5 h-5 relative" />
                    ) : (
                      <Icon className="w-5 h-5 relative" />
                    )}
                  </span>
                  <span className="flex flex-col gap-0.5">
                    <span className="font-sans font-semibold text-[14px] leading-[20px] text-text">
                      {opt.label}
                    </span>
                    <span className="font-sans text-[12px] leading-[17px] text-muted">
                      {STATUS_LABEL[status] || opt.hint}
                    </span>
                  </span>
                </motion.button>
              </motion.li>
            );
          })}
        </motion.ul>
      )}
      {assistanceNotice && (
        <motion.p
          key={assistanceNotice}
          initial={{ opacity: 0, y: 6 }}
          animate={{ opacity: 1, y: 0 }}
          role="status"
          className="mt-2 mb-2 rounded-md bg-secondary px-3 py-2.5 font-sans text-[13px] leading-[19px] text-primary"
        >
          {assistanceNotice}
        </motion.p>
      )}
    </BottomSheet>
  );
}
