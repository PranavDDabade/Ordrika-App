import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import PolicyLinks from '../../legal/components/PolicyLinks';
import Alert from '../../../components/ui/Alert';
import Modal from '../../../components/ui/Modal';
import { useSubscription } from '../../../context/SubscriptionContext';
import { openRazorpayCheckout } from '../../../services/paymentService';
import {
  createSubscriptionOrder,
  getSubscriptionQuote,
  reportPaymentOutcome,
  verifySubscriptionPayment,
} from '../../../services/subscriptionService';
import { formatPaise } from '../../../utils/currency';
import { formatCycle, formatDate, pluralDays } from '../../../utils/subscriptionFormat';

/** Shows the server's price and dates, then runs Razorpay checkout. */
export default function CheckoutDialog({ plan, billingCycle, onClose, onPayingChange }) {
  const navigate = useNavigate();
  const { refresh } = useSubscription();
  const [quote, setQuote] = useState(null);
  const [error, setError] = useState('');
  const [step, setStep] = useState('review'); // review | paying | verifying
  const mounted = useRef(true);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  useEffect(() => {
    let active = true;
    getSubscriptionQuote({ planId: plan.id, billingCycle })
      .then((data) => active && setQuote(data))
      .catch((err) => active && setError(err?.message || 'Unable to load the price.'));
    return () => {
      active = false;
    };
  }, [plan.id, billingCycle]);

  const pay = async () => {
    if (step !== 'review') return;
    setError('');
    setStep('paying');
    onPayingChange?.(true);
    let checkout;
    let response;
    try {
      checkout = await createSubscriptionOrder({ planId: plan.id, billingCycle });
      response = await openRazorpayCheckout({
        ...checkout,
        cafeName: 'CafeFlow',
        description: `${checkout.planName} plan, ${billingCycle}`,
      });
    } catch (err) {
      const outcome = { PAYMENT_FAILED: 'failed', MODAL_DISMISSED: 'cancelled' }[err?.code];
      if (!outcome) {
        // The payment window never opened
        onPayingChange?.(false);
        if (mounted.current) {
          setError(err?.message || 'Unable to start the payment. Please try again.');
          setStep('review');
        }
        return;
      }
      await reportPaymentOutcome({
        razorpayOrderId: checkout.razorpayOrderId,
        outcome,
        description: err.message,
      }).catch(() => {});
      refresh();
      navigate(`/subscription/cancelled?reason=${outcome}`, { replace: true });
      return;
    }

    setStep('verifying');
    try {
      await verifySubscriptionPayment(response);
    } catch {
      // The money may already be taken: the next page keeps checking with the server
    }
    navigate(`/subscription/success?payment=${encodeURIComponent(checkout.paymentId)}`, { replace: true });
  };

  const isBusy = step !== 'review';
  return (
    <Modal title={`${plan.name}, ${formatCycle(billingCycle).toLowerCase()}`} onClose={isBusy ? () => {} : onClose}>
      {error && <Alert>{error}</Alert>}
      {!quote && !error && (
        <div className="h-[120px] rounded-md bg-background animate-pulse" role="status" aria-label="Loading price" />
      )}
      {quote && (
        <>
          <dl className="bg-background rounded-md p-4 flex flex-col gap-2 font-sans text-[14px] leading-[20px]">
            {[
              ['Amount to pay now', formatPaise(quote.amountPaise)],
              ['Period starts', formatDate(quote.periodStart)],
              ['Access until', formatDate(quote.periodEnd)],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between gap-3">
                <dt className="text-muted">{label}</dt>
                <dd className="font-semibold text-text">{value}</dd>
              </div>
            ))}
          </dl>
          <p className="font-sans text-[13px] leading-[20px] text-muted">
            {quote.extendsCurrent && 'The new period starts when your current one ends, so you lose no days. '}
            {quote.creditDays > 0 &&
              `The new plan starts now. The unused value of your current plan adds ${pluralDays(quote.creditDays)}. `}
            This is a one-time payment. CafeFlow never charges you automatically.
          </p>
          <PolicyLinks className="" />
        </>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button
          type="button"
          disabled={isBusy}
          onClick={onClose}
          className="px-4 py-2.5 rounded-md bg-background text-text font-sans font-semibold text-[14px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Back
        </button>
        <button
          type="button"
          disabled={!quote || isBusy}
          onClick={pay}
          className="px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {step === 'verifying' ? 'Confirming payment…' : step === 'paying' ? 'Opening Razorpay…' : 'Pay with Razorpay'}
        </button>
      </div>
    </Modal>
  );
}
