import { motion } from 'framer-motion';
import { BellRing, ChefHat, ClipboardCheck, CookingPot, HandPlatter } from 'lucide-react';
import { EASE_OUT } from './motion.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

export const ORDER_STAGES = [
  { key: 'new', tsKey: 'receivedAt', Icon: ClipboardCheck },
  { key: 'accepted', tsKey: 'acceptedAt', Icon: ChefHat },
  { key: 'preparing', tsKey: 'preparingAt', Icon: CookingPot },
  { key: 'ready', tsKey: 'readyAt', Icon: BellRing },
  { key: 'served', tsKey: 'servedAt', Icon: HandPlatter },
];

export function stageIndexFor(status) {
  if (status === 'completed') return ORDER_STAGES.length - 1;
  return ORDER_STAGES.findIndex((s) => s.key === status);
}

function formatTime(value) {
  if (!value) return '';
  try {
    return new Date(value).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

/**
 * Five-stage tracker with an animated fill line; the current stage breathes.
 */
export default function OrderProgress({ order }) {
  const t = useT();
  const current = Math.max(0, stageIndexFor(order?.status));
  const pct = (current / (ORDER_STAGES.length - 1)) * 100;
  const ts = order?.timestampsByStatus || {};

  return (
    <div className="w-full" aria-label={t('aria.orderStatus')}>
      <div className="relative mx-4 h-1 rounded-full bg-border">
        <motion.div
          className="absolute inset-y-0 left-0 rounded-full bg-primary"
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={{ duration: 0.8, ease: EASE_OUT }}
        />
      </div>
      <ol className="relative -mt-[22px] grid grid-cols-5">
        {ORDER_STAGES.map((stage, idx) => {
          const done = idx < current || order?.status === 'completed';
          const active = idx === current && order?.status !== 'completed';
          const { Icon } = stage;
          return (
            <li key={stage.key} className="flex flex-col items-center gap-1.5 text-center">
              <motion.span
                initial={false}
                animate={{ scale: active ? 1.08 : 1 }}
                transition={{ type: 'spring', stiffness: 300, damping: 18 }}
                className={`relative w-10 h-10 rounded-full flex items-center justify-center border-2 transition-colors duration-500 ${
                  done || active
                    ? 'bg-primary border-primary text-surface'
                    : 'bg-surface border-border text-muted'
                }`}
                aria-current={active ? 'step' : undefined}
              >
                {active && (
                  <span className="absolute inset-0 rounded-full bg-primary animate-pulse-ring" aria-hidden="true" />
                )}
                <Icon className="relative w-[18px] h-[18px]" />
              </motion.span>
              <span
                className={`font-sans text-[11px] leading-[14px] ${
                  done || active ? 'text-text font-semibold' : 'text-muted'
                }`}
              >
                {t(`stage.${stage.key}`)}
              </span>
              <span className="font-sans text-[10px] leading-[12px] text-muted tabular min-h-[12px]">
                {formatTime(ts[stage.tsKey] || (idx === 0 ? order?.createdAt : null))}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
