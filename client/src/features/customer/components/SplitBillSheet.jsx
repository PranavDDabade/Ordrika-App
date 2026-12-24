import { useMemo, useState } from 'react';
import { LayoutGroup, motion } from 'framer-motion';
import { Minus, Plus, Share2 } from 'lucide-react';
import BottomSheet from './BottomSheet.jsx';
import { formatPaise } from '../../../utils/currency.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

const PERSON_TONES = ['bg-primary', 'bg-mocha-deep', 'bg-success', 'bg-danger', 'bg-mocha', 'bg-muted'];

/** Split equally, rounding each share down to the rupee; the last person covers the remainder. */
export function splitEqually(totalPaise, people) {
  const n = Math.max(1, people);
  const base = Math.floor(totalPaise / n / 100) * 100;
  const shares = Array.from({ length: n }, () => base);
  shares[n - 1] = totalPaise - base * (n - 1);
  return shares;
}

/**
 * Split by item: each line goes to the people who had it (shared lines split evenly).
 * Discounts and taxes are spread in proportion to each person's item total, so shares
 * always add up to the bill. Unassigned lines are reported separately.
 */
export function splitByItem(lines, assignments, people, totalPaise) {
  const itemShares = Array.from({ length: people }, () => 0);
  let assignedPaise = 0;
  let allItemsPaise = 0;
  lines.forEach((line, idx) => {
    allItemsPaise += line.lineTotalPaise;
    const who = (assignments[idx] || []).filter((p) => p < people);
    if (!who.length) return;
    assignedPaise += line.lineTotalPaise;
    const each = line.lineTotalPaise / who.length;
    who.forEach((p) => {
      itemShares[p] += each;
    });
  });
  const factor = allItemsPaise > 0 ? totalPaise / allItemsPaise : 0;
  const shares = itemShares.map((v) => Math.round(v * factor));
  const unassigned = Math.max(0, totalPaise - Math.round(assignedPaise * factor));
  // Fix rounding so assigned shares + unassigned == total
  const drift = totalPaise - unassigned - shares.reduce((a, b) => a + b, 0);
  if (drift !== 0) {
    const last = shares.reduce((best, v, i) => (v > shares[best] ? i : best), 0);
    shares[last] += drift;
  }
  return { shares, unassigned };
}

/** Bill-splitting calculator across one or more of this table's orders. */
export default function SplitBillSheet({ open, onClose, orders = [], cafeName = '' }) {
  const t = useT();
  const [mode, setMode] = useState('equal');
  const [people, setPeople] = useState(2);
  const [assignments, setAssignments] = useState({});
  const [copied, setCopied] = useState(false);

  const usable = orders.filter((o) => o && !['rejected', 'cancelled'].includes(o.status));
  const totalPaise = usable.reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const lines = useMemo(
    () =>
      usable.flatMap((o) =>
        (o.items || []).map((item) => ({
          key: `${o.orderNumber}-${item.name}-${item.lineTotalPaise}`,
          label: `${item.quantity}× ${item.name}`,
          lineTotalPaise: item.lineTotalPaise || 0,
        }))
      ),
    [usable] // eslint-disable-line react-hooks/exhaustive-deps
  );

  const equalShares = splitEqually(totalPaise, people);
  const itemSplit = splitByItem(lines, assignments, people, totalPaise);
  const shares = mode === 'equal' ? equalShares : itemSplit.shares;
  const roundingDiff = equalShares[people - 1] - equalShares[0];

  const toggle = (lineIdx, person) => {
    setAssignments((prev) => {
      const cur = prev[lineIdx] || [];
      const next = cur.includes(person) ? cur.filter((p) => p !== person) : [...cur, person];
      return { ...prev, [lineIdx]: next };
    });
  };

  const share = async () => {
    const text = t('split.shareText', {
      cafe: cafeName || 'Cafe',
      lines: shares.map((v, i) => `${t('split.person', { n: i + 1 })} ${formatPaise(v)}`).join(', '),
    });
    try {
      if (navigator.share) {
        await navigator.share({ text });
        return;
      }
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      /* the guest closed the share sheet */
    }
  };

  const ordersLabel =
    usable.length > 1 ? t('split.allOrders') : usable[0] ? t('common.order', { n: usable[0].orderNumber }) : '';

  return (
    <BottomSheet open={open} onClose={onClose} labelId="split-sheet-title" title={t('split.title')} subtitle={t('split.subtitle', { orders: ordersLabel })}>
      <div className="flex flex-col gap-4 pb-2">
        <LayoutGroup id="split-mode">
          <div className="flex p-1 rounded-full bg-background self-start" role="tablist">
            {[
              ['equal', t('split.equally')],
              ['item', t('split.byItem')],
            ].map(([id, label]) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={mode === id}
                onClick={() => setMode(id)}
                className={`relative h-9 px-4 rounded-full font-sans font-semibold text-[13px] ${mode === id ? 'text-surface' : 'text-text'}`}
              >
                {mode === id && <motion.span layoutId="split-pill" className="absolute inset-0 rounded-full bg-primary" />}
                <span className="relative">{label}</span>
              </button>
            ))}
          </div>
        </LayoutGroup>

        <div className="flex items-center justify-between rounded-lg bg-background px-4 py-3">
          <span className="font-sans font-semibold text-[14px] text-text">{t('split.people')}</span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              aria-label="−"
              disabled={people <= 2}
              onClick={() => setPeople((p) => Math.max(2, p - 1))}
              className="w-9 h-9 rounded-full bg-surface shadow-card flex items-center justify-center text-primary disabled:opacity-40"
            >
              <Minus className="w-4 h-4" />
            </button>
            <motion.span key={people} initial={{ scale: 0.7 }} animate={{ scale: 1 }} className="w-6 text-center font-display font-semibold text-[20px] tabular text-text">
              {people}
            </motion.span>
            <button
              type="button"
              aria-label="+"
              disabled={people >= 12}
              onClick={() => setPeople((p) => Math.min(12, p + 1))}
              className="w-9 h-9 rounded-full bg-surface shadow-card flex items-center justify-center text-primary disabled:opacity-40"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {mode === 'equal' ? (
          <div className="rounded-lg bg-secondary px-4 py-4 flex flex-col items-center gap-1 text-center">
            <span className="font-sans text-[12px] uppercase tracking-[0.12em] text-primary/80">{t('split.eachPays')}</span>
            <motion.span key={`${people}-${totalPaise}`} initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="font-display font-semibold text-[32px] text-primary tabular">
              {formatPaise(equalShares[0])}
            </motion.span>
            {roundingDiff > 0 && (
              <span className="font-sans text-[12px] text-primary/80">{t('split.roundNote', { amount: formatPaise(roundingDiff) })}</span>
            )}
          </div>
        ) : (
          <div className="flex flex-col gap-3">
            <p className="font-sans text-[12px] leading-[17px] text-muted">{t('split.tapToAssign')}</p>
            <ul className="flex flex-col gap-2.5">
              {lines.map((line, idx) => (
                <li key={line.key + idx} className="rounded-lg bg-background px-3 py-2.5 flex flex-col gap-2">
                  <div className="flex justify-between gap-2 font-sans text-[13px]">
                    <span className="text-text">{line.label}</span>
                    <span className="tabular text-text">{formatPaise(line.lineTotalPaise)}</span>
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {Array.from({ length: people }, (_, p) => {
                      const on = (assignments[idx] || []).includes(p);
                      return (
                        <button
                          key={p}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggle(idx, p)}
                          className={`h-7 px-2.5 rounded-full font-sans font-semibold text-[11px] transition-colors ${
                            on ? `${PERSON_TONES[p % PERSON_TONES.length]} text-surface` : 'bg-surface text-muted ring-1 ring-border'
                          }`}
                        >
                          P{p + 1}
                        </button>
                      );
                    })}
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}

        <ul className="rounded-lg bg-surface ring-1 ring-border divide-y divide-border">
          {shares.map((v, i) => (
            <li key={i} className="px-4 py-2.5 flex items-center justify-between font-sans text-[14px]">
              <span className="inline-flex items-center gap-2 text-text">
                <span className={`w-2.5 h-2.5 rounded-full ${PERSON_TONES[i % PERSON_TONES.length]}`} aria-hidden="true" />
                {t('split.person', { n: i + 1 })}
              </span>
              <span className="font-semibold tabular text-text">{formatPaise(v)}</span>
            </li>
          ))}
          {mode === 'item' && itemSplit.unassigned > 0 && (
            <li className="px-4 py-2.5 font-sans text-[13px] text-danger">{t('split.unassigned', { amount: formatPaise(itemSplit.unassigned) })}</li>
          )}
          <li className="px-4 py-2.5 flex items-center justify-between font-sans text-[14px] font-semibold">
            <span className="text-text">{t('bill.total')}</span>
            <span className="tabular text-text">{formatPaise(totalPaise)}</span>
          </li>
        </ul>

        <div className="flex items-center justify-between gap-3">
          <p className="font-sans text-[11px] leading-[16px] text-muted flex-1">{copied ? t('split.copied') : t('split.payNote')}</p>
          <button
            type="button"
            onClick={share}
            className="h-10 px-4 rounded-full bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center gap-1.5 shrink-0"
          >
            <Share2 className="w-4 h-4" />
            {t('split.share')}
          </button>
        </div>
      </div>
    </BottomSheet>
  );
}
