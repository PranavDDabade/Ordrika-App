import { useCallback, useEffect, useState } from 'react';
import Alert from '../../../components/ui/Alert';
import { getSubscriptionsOverview } from '../../../services/platformService';
import { formatPlanPrice, formatDate, pluralDays } from '../../../utils/subscriptionFormat';
import MetricCard from '../../admin/components/MetricCard';
import SubscriptionStatusBadge from '../../subscription/components/SubscriptionStatusBadge';

export default function SubscriptionOverview({ realtimeTick }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setData(await getSubscriptionsOverview());
      setError('');
    } catch (err) {
      setError(err?.message || 'Unable to load the overview.');
    }
  }, []);
  useEffect(() => {
    load();
  }, [load, realtimeTick]);

  if (error) {
    return (
      <Alert actionLabel="Retry" onAction={load}>
        {error}
      </Alert>
    );
  }
  if (!data) {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4" role="status" aria-label="Loading overview">
        {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
          <div key={n} className="h-[128px] rounded-lg bg-surface animate-pulse" />
        ))}
      </div>
    );
  }

  const metrics = [
    ['Monthly recurring revenue', formatPlanPrice(data.monthlyRecurringRevenuePaise), 'Paid plans, yearly ÷ 12'],
    ['Annual recurring revenue', formatPlanPrice(data.annualRecurringRevenuePaise), 'Monthly × 12'],
    ['Total revenue', formatPlanPrice(data.totalRevenuePaise), 'All payments minus refunds'],
    ['Failed payments', data.failedPayments, 'All time'],
    ['Total cafes', data.totalCafes, `${data.suspendedSubscriptions} suspended`],
    ['Active subscriptions', data.activeSubscriptions, 'Paid, manual and complimentary'],
    ['Active trials', data.activeTrials, 'Free trial running'],
    ['Expired', data.expiredSubscriptions, `${data.cancelledSubscriptions} cancelled`],
  ];

  return (
    <>
      <section aria-label="Subscription figures" className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {metrics.map(([label, value, note], index) => (
          <MetricCard key={label} label={label} value={String(value)} trend={note} index={index} />
        ))}
      </section>

      <section aria-label="Ending soon" className="w-full bg-surface rounded-lg overflow-hidden">
        <h2 className="p-5 font-heading font-semibold text-[16px] leading-[24px] text-text">Ending in the next 7 days</h2>
        {data.upcomingExpirations.length === 0 ? (
          <p className="px-5 pb-6 font-sans text-[14px] text-muted">Nothing ends in the next 7 days.</p>
        ) : (
          <ul>
            {data.upcomingExpirations.map((sub) => (
              <li
                key={sub.id}
                className="px-5 py-3 border-t border-border flex flex-wrap items-center justify-between gap-3 font-sans text-[14px] leading-[20px] text-text"
              >
                <span>
                  <span className="font-semibold">{sub.cafeName}</span>
                  <span className="block text-[12px] text-muted">{sub.planName}</span>
                </span>
                <span className="flex items-center gap-3">
                  <SubscriptionStatusBadge status={sub.status} />
                  <span className="text-[13px] text-muted">
                    {formatDate(sub.renewalDate)} ({pluralDays(sub.daysRemaining)})
                  </span>
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
