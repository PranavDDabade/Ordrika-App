import { useRef, useState } from 'react';
import PaymentMethodButtons, {
  PAYMENT_METHOD_NAMES,
} from '../../../components/staff/PaymentMethodButtons.jsx';
import { createOrderRefund } from '../../../services/adminService';
import { formatPaise, parseRupees } from '../../../utils/currency';

const STATUS_NAMES = { pending: 'In progress', processed: 'Done', failed: 'Failed' };
const MIN_REASON = 3;

function RefundRow({ refund }) {
  const when = new Date(refund.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' });
  return (
    <li className="rounded-md bg-background px-3 py-2 flex flex-col gap-0.5 font-sans text-[12px] leading-[18px]">
      <span className="flex items-center justify-between gap-2 text-text">
        <span className="font-semibold">
          {formatPaise(refund.amountPaise)} · {PAYMENT_METHOD_NAMES[refund.method] || refund.method}
        </span>
        <span className={refund.status === 'failed' ? 'text-danger font-semibold' : 'text-muted'}>
          {STATUS_NAMES[refund.status]}
        </span>
      </span>
      <span className="text-muted break-words">{refund.reason}</span>
      {refund.failureReason && <span className="text-danger break-words">{refund.failureReason}</span>}
      <span className="text-muted">
        {when}
        {refund.initiatedByName ? ` · ${refund.initiatedByName}` : ''}
      </span>
    </li>
  );
}

/** Past refunds of a served or completed order and, for the owner, a form to give more back. */
export default function OrderRefundPanel({ order, isOwner, onRefunded }) {
  const [isOpen, setIsOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [method, setMethod] = useState('');
  const [reason, setReason] = useState('');
  const [isConfirming, setIsConfirming] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState('');
  // The same key is sent again if the answer was lost, so the money can never go back twice
  const requestRef = useRef(null);

  const refunds = order.refunds || [];
  const left = order.refundablePaise || 0;
  const isWaiting = refunds.some((r) => r.status === 'pending');
  const canRefund = isOwner && left > 0 && !isWaiting;
  if (refunds.length === 0 && !canRefund) return null;

  const open = () => {
    setAmount(String(left / 100));
    setMethod(order.refundMethods?.length === 1 ? order.refundMethods[0] : '');
    setReason('');
    setError('');
    setIsConfirming(false);
    setIsOpen(true);
  };

  const amountPaise = parseRupees(amount);
  const review = (event) => {
    event.preventDefault();
    if (!amountPaise) return setError('Enter the amount, for example 120 or 99.50.');
    if (amountPaise > left) return setError(`You can refund up to ${formatPaise(left)}.`);
    if (!method) return setError('Choose how the money goes back.');
    if (reason.trim().length < MIN_REASON) return setError('Write a short reason.');
    setError('');
    setIsConfirming(true);
    return undefined;
  };

  const send = async () => {
    const details = { amountPaise, method, reason: reason.trim() };
    const signature = JSON.stringify(details);
    if (requestRef.current?.signature !== signature) {
      requestRef.current = { signature, key: crypto.randomUUID() };
    }
    setIsSaving(true);
    setError('');
    try {
      const updated = await createOrderRefund(order.orderNumber, {
        ...details,
        idempotencyKey: requestRef.current.key,
      });
      requestRef.current = null;
      setIsOpen(false);
      onRefunded(updated);
    } catch (err) {
      setError(err?.message || 'The refund could not be saved.');
      setIsConfirming(false);
    } finally {
      setIsSaving(false);
    }
  };

  const isCorrection = method === 'correction';
  return (
    <section aria-label="Refunds" className="flex flex-col gap-2 pt-2 border-t border-border">
      {refunds.length > 0 && (
        <>
          <h4 className="font-sans font-semibold text-[13px] text-text">Refunds</h4>
          <ul className="flex flex-col gap-2">
            {refunds.map((refund) => (
              <RefundRow key={refund.id} refund={refund} />
            ))}
          </ul>
        </>
      )}

      {canRefund && !isOpen && (
        <button
          type="button"
          onClick={open}
          className="w-full rounded-md border border-border bg-surface text-text px-4 py-2.5 font-sans font-semibold text-[13px] hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Refund or correct this payment
        </button>
      )}

      {canRefund && isOpen && (
        <form onSubmit={review} className="rounded-md bg-background p-3 flex flex-col gap-3">
          <label className="flex flex-col gap-1 font-sans text-[12px] text-text">
            Amount in ₹ (up to {formatPaise(left)})
            <input
              inputMode="decimal"
              value={amount}
              disabled={isSaving}
              onChange={(e) => {
                setAmount(e.target.value);
                setIsConfirming(false);
              }}
              className="rounded-md bg-surface border border-border px-3 py-2 text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </label>
          <PaymentMethodButtons
            label="How does the money go back?"
            methods={order.refundMethods || []}
            value={method}
            disabled={isSaving}
            onPick={(picked) => {
              setMethod(picked);
              setIsConfirming(false);
            }}
          />
          {isCorrection && (
            <p className="font-sans text-[12px] leading-[18px] text-muted">
              Use this when the payment was recorded by mistake. It lowers your sales; no money is
              given back.
            </p>
          )}
          <label className="flex flex-col gap-1 font-sans text-[12px] text-text">
            Reason
            <input
              value={reason}
              maxLength={200}
              disabled={isSaving}
              onChange={(e) => {
                setReason(e.target.value);
                setIsConfirming(false);
              }}
              placeholder="e.g. One coffee was cold"
              className="rounded-md bg-surface border border-border px-3 py-2 text-[14px] text-text focus:outline-none focus:ring-2 focus:ring-primary"
            />
          </label>
          {error && (
            <p role="alert" className="font-sans text-[12px] leading-[18px] text-danger">
              {error}
            </p>
          )}
          {isConfirming && (
            <p role="status" className="rounded-md bg-warning px-3 py-2 font-sans text-[13px] leading-[19px] text-text">
              {isCorrection
                ? `Take ${formatPaise(amountPaise)} off the sales of order #${order.orderNumber}?`
                : method === 'razorpay'
                  ? `Send ${formatPaise(amountPaise)} back to the guest through Razorpay?`
                  : `Record that you gave the guest ${formatPaise(amountPaise)} back?`}{' '}
              This cannot be undone.
            </p>
          )}
          <div className="flex justify-end gap-2">
            <button
              type="button"
              disabled={isSaving}
              onClick={() => setIsOpen(false)}
              className="px-4 py-2 rounded-md bg-surface border border-border font-sans font-semibold text-[13px] text-text"
            >
              Close
            </button>
            {isConfirming ? (
              <button
                type="button"
                onClick={send}
                disabled={isSaving}
                className="px-4 py-2 rounded-md bg-danger text-surface font-sans font-semibold text-[13px] disabled:opacity-60"
              >
                {isSaving ? 'Saving…' : 'Yes, confirm'}
              </button>
            ) : (
              <button
                type="submit"
                className="px-4 py-2 rounded-md bg-primary text-surface font-sans font-semibold text-[13px]"
              >
                Continue
              </button>
            )}
          </div>
        </form>
      )}
    </section>
  );
}
