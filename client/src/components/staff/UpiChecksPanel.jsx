import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Loader2, Smartphone, X } from 'lucide-react';
import { confirmUpiPayment, listUpiPayments, rejectUpiPayment } from '../../services/upiService.js';
import { formatPaise } from '../../utils/currency.js';

const REASONS = ['Not in our UPI app', 'Amount does not match', 'Reference number is wrong'];

function minutesAgo(iso) {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  return mins < 1 ? 'just now' : `${mins} min ago`;
}

/**
 * "UPI payments to check": guests paid the cafe's UPI ID and typed the reference number. Staff
 * look for it in the cafe's UPI app, then tap Received or Not received. Hidden when nothing waits.
 * `area` is 'admin' or 'waiter'; `refreshKey` changes whenever a socket event arrives.
 */
export default function UpiChecksPanel({ area, refreshKey = 0, className = '' }) {
  const [payments, setPayments] = useState([]);
  const [busyId, setBusyId] = useState('');
  const [rejectingId, setRejectingId] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setPayments(await listUpiPayments(area));
    } catch {
      /* the panel stays as it was; the next event or refresh tries again */
    }
  }, [area]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const decide = async (payment, decision, reason) => {
    setBusyId(payment.id);
    setError('');
    try {
      if (decision === 'confirm') await confirmUpiPayment(area, payment.id);
      else await rejectUpiPayment(area, payment.id, reason);
      setPayments((list) => list.filter((p) => p.id !== payment.id));
      setRejectingId('');
    } catch (err) {
      setError(err?.message || 'Could not save that. Try again.');
      load();
    } finally {
      setBusyId('');
    }
  };

  if (payments.length === 0) return null;

  return (
    <section
      aria-label="UPI payments to check"
      className={`w-full rounded-lg bg-surface border border-primary/25 shadow-card p-4 flex flex-col gap-3 ${className}`}
    >
      <div className="flex items-center gap-2">
        <span className="relative w-8 h-8 rounded-full bg-primary text-surface flex items-center justify-center">
          <Smartphone className="w-4 h-4" aria-hidden="true" />
          <span className="absolute -top-0.5 -right-0.5 w-2.5 h-2.5 rounded-full bg-mocha animate-ping" aria-hidden="true" />
        </span>
        <div className="flex flex-col">
          <h2 className="font-sans font-semibold text-[14px] text-text">
            UPI payments to check <span className="tabular text-muted">({payments.length})</span>
          </h2>
          <p className="font-sans text-[12px] text-muted">
            Find each payment in your UPI app (reference number, or amount and time), then answer.
          </p>
        </div>
      </div>

      {error && (
        <p role="alert" className="rounded-md bg-warning px-3 py-2 font-sans text-[12px] text-text">{error}</p>
      )}

      <ul className="flex flex-col gap-2">
        <AnimatePresence initial={false}>
          {payments.map((p) => {
            const busy = busyId === p.id;
            return (
              <motion.li
                key={p.id}
                layout
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, x: 24 }}
                className="rounded-md bg-background p-3 flex flex-col gap-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex flex-col gap-0.5 min-w-0">
                    <p className="font-sans font-semibold text-[14px] text-text">
                      Table {p.tableNumber} ·{' '}
                      {p.scope === 'bill'
                        ? `whole bill (${p.orderNumbers.map((n) => `#${n}`).join(', ')})`
                        : `order #${p.orderNumbers[0]}`}
                    </p>
                    <p className="font-sans text-[12px] text-muted">
                      {p.reference ? (
                        <>
                          Ref <span className="font-mono text-[13px] text-text tracking-wide">{p.reference}</span>
                        </>
                      ) : (
                        <span className="text-text">No reference: match the amount, time and note</span>
                      )}{' '}
                      · {minutesAgo(p.claimedAt)}
                    </p>
                  </div>
                  <span className="font-display font-semibold text-[18px] text-text tabular whitespace-nowrap">
                    {formatPaise(p.amountPaise)}
                  </span>
                </div>

                {rejectingId === p.id ? (
                  <div className="flex flex-col gap-2">
                    <p className="font-sans text-[12px] text-text">Why? The guest sees this.</p>
                    <div className="flex flex-wrap gap-1.5">
                      {REASONS.filter((reason) => p.reference || !/Reference/.test(reason)).map((reason) => (
                        <button
                          key={reason}
                          type="button"
                          disabled={busy}
                          onClick={() => decide(p, 'reject', `${reason}.`)}
                          className="h-8 px-3 rounded-full border border-border bg-surface font-sans text-[12px] text-text hover:bg-secondary disabled:opacity-60"
                        >
                          {reason}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => setRejectingId('')}
                        className="h-8 px-3 rounded-full font-sans text-[12px] text-muted underline"
                      >
                        Back
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setRejectingId(p.id)}
                      className="h-10 rounded-full border border-border bg-surface font-sans font-semibold text-[13px] text-danger inline-flex items-center justify-center gap-1.5 hover:bg-secondary disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    >
                      <X className="w-4 h-4" aria-hidden="true" /> Not received
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => decide(p, 'confirm')}
                      className="h-10 rounded-full bg-primary text-surface font-sans font-semibold text-[13px] inline-flex items-center justify-center gap-1.5 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
                    >
                      {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" aria-hidden="true" />}
                      Received
                    </button>
                  </div>
                )}
              </motion.li>
            );
          })}
        </AnimatePresence>
      </ul>
    </section>
  );
}
