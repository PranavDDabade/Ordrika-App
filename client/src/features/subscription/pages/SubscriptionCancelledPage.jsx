import { Link, useSearchParams } from 'react-router-dom';
import { XCircle } from 'lucide-react';
import { useSubscription } from '../../../context/SubscriptionContext';
import BillingPageShell from '../components/BillingPageShell';

/** Where checkout lands when the owner closes the payment window or the payment fails. */
export default function SubscriptionCancelledPage() {
  const [params] = useSearchParams();
  const { access } = useSubscription();
  const failed = params.get('reason') === 'failed';

  return (
    <BillingPageShell narrow>
      <section className="bg-surface rounded-lg border border-border p-6 sm:p-8 flex flex-col items-start gap-4">
        <XCircle className="w-10 h-10 text-danger" aria-hidden="true" />
        <h1 className="font-heading font-bold text-[26px] leading-[34px] text-text">
          {failed ? 'Payment failed. Please try again.' : 'Checkout cancelled'}
        </h1>
        <p className="font-sans text-[15px] leading-[24px] text-muted">
          {failed
            ? 'Your subscription was not changed. If your bank took the money, it is normally returned automatically.'
            : 'You closed the payment window, so your subscription was not changed.'}
        </p>
        <div className="flex flex-wrap gap-3 pt-1">
          <Link
            to="/subscription"
            className="px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] leading-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
          >
            Try again
          </Link>
          {access?.hasAccess && (
            <Link
              to="/admin/dashboard"
              className="px-4 py-2.5 rounded-md bg-background text-text font-sans font-semibold text-[14px] leading-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Go to dashboard
            </Link>
          )}
        </div>
      </section>
    </BillingPageShell>
  );
}
