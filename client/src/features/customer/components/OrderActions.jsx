import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useOrderActions } from '../hooks/useOrderActions.js';

const BUTTON =
  'w-full h-12 bg-surface border border-border rounded-full px-5 font-sans font-semibold text-[14px] leading-[20px] text-center transition-colors hover:bg-secondary disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha';

/** Cancel, edit, switch to counter and payment check. Shown only while they are possible. */
export default function OrderActions({ orderSession, onChanged }) {
  const navigate = useNavigate();
  const [confirming, setConfirming] = useState('');
  const [notice, setNotice] = useState('');
  const { busyAction, actionError, cancelOrder, editOrder, switchToCounter, refreshPayment } =
    useOrderActions(orderSession);

  const order = orderSession?.order;
  if (!order || order.status !== 'new') return null;
  const isPaid = order.paymentStatus === 'Paid';
  const isUnpaidOnline = order.paymentMethod === 'razorpay' && !isPaid;
  const busy = Boolean(busyAction);

  const handleRefresh = async () => {
    setNotice('');
    const result = await refreshPayment();
    if (!result) return;
    if (result.paymentState === 'paid') onChanged?.(result.order);
    else if (result.paymentState === 'processing') {
      setNotice('Your payment is still being confirmed. Please do not pay again. Check in a minute.');
    } else if (result.paymentState === 'unknown') {
      setNotice('We could not reach Razorpay just now. Please check again in a minute.');
    } else setNotice('No payment has been received for this order yet.');
  };

  const handleCounter = async () => {
    setNotice('');
    const result = await switchToCounter();
    if (result) onChanged?.(result.order);
  };

  const handleConfirm = async () => {
    if (confirming === 'edit') {
      if (await editOrder()) navigate('/customer/cart');
    } else {
      const result = await cancelOrder();
      if (result) onChanged?.(result.order);
    }
    setConfirming('');
  };

  return (
    <section aria-label="Change this order" className="w-full flex flex-col gap-2">
      {(actionError || notice) && (
        <p
          role={actionError ? 'alert' : 'status'}
          className="w-full rounded-md bg-warning p-3 font-sans text-[13px] leading-[19px] text-text"
        >
          {actionError || notice}
        </p>
      )}

      {confirming ? (
        <div className="w-full bg-surface rounded-lg p-4 flex flex-col gap-3">
          <p className="font-sans text-[14px] leading-[20px] text-text">
            {confirming === 'edit'
              ? 'This cancels the order and puts its dishes back in your cart.'
              : `Cancel order #${order.orderNumber}?`}
            {isPaid && ' Your payment will be refunded, which usually takes 5–7 working days.'}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming('')}
              className={BUTTON}
            >
              Keep order
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={handleConfirm}
              className={`${BUTTON} text-danger`}
            >
              {busy ? 'Please wait…' : confirming === 'edit' ? 'Edit order' : 'Yes, cancel'}
            </button>
          </div>
        </div>
      ) : (
        <>
          {isUnpaidOnline && (
            <>
              <button type="button" disabled={busy} onClick={handleRefresh} className={BUTTON}>
                {busyAction === 'refresh' ? 'Checking…' : 'I have already paid'}
              </button>
              <button type="button" disabled={busy} onClick={handleCounter} className={BUTTON}>
                {busyAction === 'counter' ? 'Switching…' : 'Pay at the counter instead'}
              </button>
            </>
          )}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming('edit')}
              className={BUTTON}
            >
              Edit order
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setConfirming('cancel')}
              className={`${BUTTON} text-danger`}
            >
              Cancel order
            </button>
          </div>
        </>
      )}
    </section>
  );
}
