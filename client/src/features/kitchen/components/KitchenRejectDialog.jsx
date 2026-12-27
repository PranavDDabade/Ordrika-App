import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertTriangle, ChevronDown, RefreshCw, X } from 'lucide-react';
import { KITCHEN_REJECTION_OPTIONS } from '../../../services/kitchenService.js';

/**
 * Reject an order using a preset reason dropdown plus manual text allowance.
 * "Item out of stock" asks which dish ran out so the server marks those dishes Sold out.
 */
export default function KitchenRejectDialog({ order, onClose, onConfirm }) {
  const [reason, setReason] = useState('out_of_stock');
  const [picked, setPicked] = useState([]);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    setReason('out_of_stock');
    setPicked([]);
    setNote('');
    setError('');
  }, [order?.id]);

  // One entry per dish (an order may list the same dish twice with different add-ons)
  const dishes = order
    ? [...new Map(order.items.filter((i) => i.menuItemId).map((i) => [i.menuItemId, i])).values()]
    : [];

  const selectedOption =
    KITCHEN_REJECTION_OPTIONS.find((opt) => opt.id === reason) || KITCHEN_REJECTION_OPTIONS[0];

  const submit = async (e) => {
    e.preventDefault();
    if (reason === 'out_of_stock' && picked.length === 0) {
      setError('Tick the item(s) that ran out.');
      return;
    }
    if (reason === 'other' && !note.trim()) {
      setError('Please enter a custom reason for rejecting this order.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onConfirm({
        reason,
        outOfStockItemIds: reason === 'out_of_stock' ? picked : undefined,
        note: note.trim() || undefined,
      });
    } catch (err) {
      setError(err?.message || 'Could not reject this order.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {order && (
        <div className="fixed inset-0 z-50 flex items-center justify-center px-4" role="dialog" aria-modal="true" aria-label={`Reject order ${order.orderNumber}`}>
          <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className="fixed inset-0 bg-text/45 backdrop-blur-[1px]" />
          <motion.form
            onSubmit={submit}
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            className="relative z-10 w-full max-w-[440px] max-h-[90vh] overflow-y-auto bg-surface rounded-lg p-6 flex flex-col gap-4 shadow-xl"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <span className="w-10 h-10 rounded-full bg-danger/10 text-danger flex items-center justify-center shrink-0">
                  <AlertTriangle className="w-5 h-5" />
                </span>
                <div>
                  <h2 className="font-heading font-bold text-[19px] leading-[26px] text-text">Reject #{order.orderNumber}</h2>
                  <p className="font-sans text-[12px] text-muted">{order.place} · {order.orderType === 'dine_in' ? 'the guest' : 'the counter'} sees the reason right away</p>
                </div>
              </div>
              <button type="button" onClick={onClose} aria-label="Close" className="p-1.5 rounded-sm bg-background text-text">
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="flex flex-col gap-1.5">
              <span className="font-sans font-semibold text-[13px] text-text">Rejection reason</span>
              <div className="relative">
                <select
                  aria-label="Rejection reason"
                  value={reason}
                  onChange={(e) => {
                    setReason(e.target.value);
                    setError('');
                  }}
                  className="w-full appearance-none bg-background rounded-md pl-3.5 pr-9 py-2.5 font-sans text-[14px] text-text border border-border focus:outline-none focus:ring-2 focus:ring-primary"
                >
                  {KITCHEN_REJECTION_OPTIONS.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
                <ChevronDown className="w-4 h-4 text-muted pointer-events-none absolute right-3 top-1/2 -translate-y-1/2" aria-hidden="true" />
              </div>
              <span className="font-sans text-[11px] text-muted">{selectedOption.hint}</span>
            </label>

            {reason === 'out_of_stock' && (
              <motion.fieldset initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} className="flex flex-col gap-2">
                <legend className="font-sans font-semibold text-[13px] text-text mb-1">Which item ran out?</legend>
                {dishes.length === 0 ? (
                  <p className="font-sans text-[12px] text-muted">These items are no longer linked to the menu — pick another reason.</p>
                ) : (
                  dishes.map((item) => {
                    const on = picked.includes(item.menuItemId);
                    return (
                      <label key={item.menuItemId} className={`flex items-center gap-3 rounded-md px-3 py-2.5 cursor-pointer ${on ? 'bg-warning' : 'bg-background'}`}>
                        <input
                          type="checkbox"
                          checked={on}
                          onChange={() =>
                            setPicked((prev) => (on ? prev.filter((id) => id !== item.menuItemId) : [...prev, item.menuItemId]))
                          }
                          className="w-4 h-4 accent-danger"
                        />
                        <span className="font-sans text-[14px] text-text">{item.name}</span>
                        {on && <span className="ml-auto font-sans text-[11px] font-semibold text-danger">→ Sold out</span>}
                      </label>
                    );
                  })
                )}
              </motion.fieldset>
            )}

            <label className="flex flex-col gap-1.5">
              <span className="font-sans text-[12px] text-muted">
                {reason === 'other'
                  ? 'Custom reason for the guest (required)'
                  : 'Additional note / manual reason (optional)'}
              </span>
              <textarea
                rows={2}
                value={note}
                required={reason === 'other'}
                maxLength={160}
                onChange={(e) => {
                  setNote(e.target.value);
                  if (error) setError('');
                }}
                placeholder={
                  reason === 'out_of_stock'
                    ? 'e.g. Freshly sold out — try our cold coffee instead!'
                    : reason === 'other'
                      ? 'Write your reason for rejecting this order...'
                      : 'Optional note for the guest (e.g. Back in 20 minutes)'
                }
                className="bg-background rounded-md px-3 py-2 font-sans text-[14px] text-text border border-border resize-none focus:outline-none focus:ring-2 focus:ring-primary"
              />
            </label>

            {error && <p role="alert" className="font-sans text-[13px] text-danger">{error}</p>}

            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={onClose} className="px-4 py-2.5 rounded-md bg-background font-sans font-semibold text-[14px] text-text">
                Keep order
              </button>
              <button type="submit" disabled={busy} className="px-5 py-2.5 rounded-md bg-danger text-surface font-sans font-semibold text-[14px] inline-flex items-center gap-2 disabled:opacity-60">
                {busy && <RefreshCw className="w-4 h-4 animate-spin" />}
                Reject order
              </button>
            </div>
          </motion.form>
        </div>
      )}
    </AnimatePresence>
  );
}
