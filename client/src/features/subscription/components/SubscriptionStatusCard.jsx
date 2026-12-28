import { formatPaise } from '../../../utils/currency';
import { formatCycle, formatDate } from '../../../utils/subscriptionFormat';
import SubscriptionStatusBadge from './SubscriptionStatusBadge';
import TrialCountdown from './TrialCountdown';

function planLabel(subscription) {
  if (subscription.isTrial) return 'Free trial';
  return subscription.planName || 'No plan yet';
}

export default function SubscriptionStatusCard({ subscription, canManage, onRenew, onCancel }) {
  const { hasAccess, isTrial } = subscription;
  const facts = [
    ['Started', formatDate(subscription.startDate)],
    [hasAccess && !subscription.graceEndsAt ? 'Access until' : 'Ended', formatDate(subscription.expiryDate)],
    ...(subscription.graceEndsAt ? [['New orders stop', formatDate(subscription.graceEndsAt)]] : []),
    ['Next payment due', subscription.nextBillingDate ? formatDate(subscription.nextBillingDate) : 'None'],
    ['Billing cycle', formatCycle(subscription.billingCycle)],
    ['Last amount paid', subscription.amountPaidPaise ? formatPaise(subscription.amountPaidPaise) : '—'],
  ];

  return (
    <section aria-label="Current subscription" className="w-full bg-surface rounded-lg p-5 sm:p-6 flex flex-col gap-5">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <p className="font-sans text-[12px] leading-[18px] text-muted">Current plan</p>
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="font-heading font-bold text-[24px] leading-[32px] text-text">{planLabel(subscription)}</h2>
            <SubscriptionStatusBadge status={subscription.status} />
          </div>
          {subscription.source === 'complimentary' && (
            <p className="font-sans text-[13px] leading-[20px] text-muted">Complimentary access from CafeFlow</p>
          )}
          {subscription.statusCode === 'CANCELLED' && hasAccess && (
            <p className="font-sans text-[13px] leading-[20px] text-muted">
              Cancelled. You keep full access until {formatDate(subscription.expiryDate)}.
            </p>
          )}
        </div>
        {canManage && (
          <div className="flex flex-wrap items-center gap-2">
            {onRenew && (
              <button
                type="button"
                onClick={onRenew}
                className="px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] leading-[20px] hover:opacity-95 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
              >
                Renew now
              </button>
            )}
            {subscription.canCancel && (
              <button
                type="button"
                onClick={onCancel}
                className="px-4 py-2.5 rounded-md bg-background text-danger font-sans font-semibold text-[14px] leading-[20px] hover:bg-danger/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                Cancel subscription
              </button>
            )}
          </div>
        )}
      </div>

      {isTrial && hasAccess && (
        <TrialCountdown
          trial={{ ...subscription.trial, endsAt: subscription.expiryDate }}
          daysRemaining={subscription.daysRemaining}
          serverTime={subscription.serverTime}
        />
      )}

      <dl className="grid grid-cols-2 md:grid-cols-5 gap-4">
        {facts.map(([label, value]) => (
          <div key={label} className="flex flex-col gap-0.5">
            <dt className="font-sans text-[12px] leading-[18px] text-muted">{label}</dt>
            <dd className="font-sans font-semibold text-[14px] leading-[20px] text-text">{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}
