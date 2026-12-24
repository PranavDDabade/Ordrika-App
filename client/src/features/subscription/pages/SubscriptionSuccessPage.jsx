import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock, XCircle } from 'lucide-react';
import { useSubscription } from '../../../context/SubscriptionContext';
import { getPaymentHistory } from '../../../services/subscriptionService';
import { formatPaise } from '../../../utils/currency';
import { formatDate } from '../../../utils/subscriptionFormat';
import BillingPageShell from '../components/BillingPageShell';

const POLL_MS = 4000;
const MAX_CHECKS = 15;

/** Shows success only when the server has confirmed the payment; otherwise keeps checking for a minute. */
export default function SubscriptionSuccessPage() {
  const [params] = useSearchParams();
  const paymentId = params.get('payment');
  const { refresh } = useSubscription();
  const [payment, setPayment] = useState(null);
  const [checks, setChecks] = useState(0);

  const isSettled = ['captured', 'refunded', 'failed', 'cancelled'].includes(payment?.status);
  const isWaiting = !isSettled && checks < MAX_CHECKS;

  useEffect(() => {
    if (!isWaiting) return undefined;
    let active = true;
    const timer = window.setTimeout(
      async () => {
        const found = await getPaymentHistory({ limit: 20 })
          .then(({ payments }) => (paymentId ? payments.find((p) => p.id === paymentId) : payments[0]))
          .catch(() => null);
        if (!active) return;
        if (found) setPayment(found);
        setChecks((n) => n + 1);
      },
      checks === 0 ? 0 : POLL_MS
    );
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isWaiting, checks, paymentId]);

  const isPaid = payment?.status === 'captured';
  useEffect(() => {
    if (isPaid) refresh();
  }, [isPaid, refresh]);

  let view;
  if (isPaid) {
    view = {
      Icon: CheckCircle2,
      tone: 'text-success',
      heading: 'Payment successful!',
      body: `Your subscription is now active. ${payment.planName} is paid until ${formatDate(payment.periodEnd)} (${formatPaise(payment.amountPaise)}).`,
    };
  } else if (isSettled) {
    view = {
      Icon: XCircle,
      tone: 'text-danger',
      heading: 'This payment did not go through',
      body: 'Your subscription was not changed. You can try again.',
    };
  } else {
    view = {
      Icon: Clock,
      tone: 'text-primary',
      heading: 'Confirming your payment',
      body: isWaiting
        ? 'This usually takes a few seconds. You can leave this page open.'
        : 'Your bank has not confirmed the payment yet. Your subscription starts automatically once it does, so please don’t pay again. Check your payment history in a few minutes.',
    };
  }
  const { Icon } = view;

  return (
    <BillingPageShell narrow>
      <section role="status" className="bg-surface rounded-lg border border-border p-6 sm:p-8 flex flex-col items-start gap-4">
        <Icon className={`w-10 h-10 ${view.tone}`} aria-hidden="true" />
        <h1 className="font-heading font-bold text-[26px] leading-[34px] text-text">{view.heading}</h1>
        <p className="font-sans text-[15px] leading-[24px] text-muted">{view.body}</p>
        <div className="flex flex-wrap gap-3 pt-1">
          {isPaid && (
            <Link
              to="/admin/dashboard"
              className="px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] leading-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
            >
              Go to dashboard
            </Link>
          )}
          <Link
            to="/subscription#payments"
            className="px-4 py-2.5 rounded-md bg-background text-text font-sans font-semibold text-[14px] leading-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            View subscription
          </Link>
        </div>
      </section>
    </BillingPageShell>
  );
}
