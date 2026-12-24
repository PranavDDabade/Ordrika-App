import { useState } from 'react';
import { Link, Navigate } from 'react-router-dom';
import Alert from '../../../components/ui/Alert';
import { useAuth } from '../../../context/AuthContext';
import { useSubscription } from '../../../context/SubscriptionContext';
import { formatDate } from '../../../utils/subscriptionFormat';
import BillingPageShell from '../components/BillingPageShell';
import PlanPicker from '../components/PlanPicker';

function describe(access) {
  if (access.statusCode === 'SUSPENDED') {
    return {
      heading: 'Your Subscription Is Suspended',
      body: 'CafeFlow has paused this workspace. Contact support to find out why and to open it again.',
    };
  }
  if (!access.trialUsed && !access.planName) {
    return {
      heading: 'Choose a Plan to Get Started',
      body: 'The free trial was already used with this email address. Subscribe to a plan to open this workspace.',
    };
  }
  return {
    heading: 'Your Subscription Has Expired',
    endedAt: access.endsAt,
    body: 'Your dashboards are paused and guests can’t place new orders. Your menu, orders, staff and reports are safe. Everything opens again as soon as you subscribe.',
  };
}

export default function SubscriptionExpiredPage() {
  const { user } = useAuth();
  const { access, error, isLoading, refresh } = useSubscription();

  // The live update of a payment may arrive first; let checkout finish and show its result
  const [isPaying, setIsPaying] = useState(false);

  if (access?.hasAccess && !isPaying) return <Navigate to="/admin/dashboard" replace />;
  if (isLoading || !access) {
    return (
      <BillingPageShell>
        {error ? (
          <Alert actionLabel="Retry" onAction={refresh}>
            {error}
          </Alert>
        ) : (
          <div className="h-[200px] rounded-lg bg-surface animate-pulse" role="status" aria-label="Loading" />
        )}
      </BillingPageShell>
    );
  }

  const { heading, body, endedAt } = describe(access);
  const isSuspended = access.statusCode === 'SUSPENDED';
  return (
    <BillingPageShell>
      <section className="flex flex-col gap-3 max-w-[720px]">
        <h1 className="font-heading font-bold text-[28px] sm:text-[34px] leading-[36px] sm:leading-[42px] text-text">
          {heading}
        </h1>
        {endedAt && (
          <p className="font-sans font-semibold text-[15px] leading-[22px] text-danger">Expired on {formatDate(endedAt)}</p>
        )}
        <p className="font-sans text-[15px] leading-[24px] text-muted">{body}</p>
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1 font-sans font-semibold text-[14px] leading-[20px] text-primary">
          <Link to="/subscription#payments" className="underline">
            View payment history
          </Link>
          {access.supportEmail ? (
            <a href={`mailto:${access.supportEmail}`} className="underline">
              Contact support
            </a>
          ) : (
            <span className="font-normal text-muted">Need help? Contact CafeFlow support.</span>
          )}
        </div>
      </section>
      {access.statusCode === 'PAYMENT_FAILED' && <Alert>Payment failed. Please try again.</Alert>}
      {access.statusCode === 'PENDING' && (
        <Alert tone="success">A payment was started. If you completed it, this page opens your workspace once it is confirmed.</Alert>
      )}
      {!isSuspended && <PlanPicker canBuy={user.role === 'owner'} onPayingChange={setIsPaying} />}
    </BillingPageShell>
  );
}
