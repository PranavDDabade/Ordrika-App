import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import Alert from '../../../components/ui/Alert';
import { getSubscriptionPlans } from '../../../services/subscriptionService';
import CheckoutDialog from './CheckoutDialog';
import SubscriptionPlanCard from './SubscriptionPlanCard';

function actionLabelFor(plan, currentPlan, hasPaidPlan) {
  if (!hasPaidPlan || !currentPlan) return 'Subscribe Now';
  if (plan.id === currentPlan.id) return 'Renew';
  return plan.monthlyPricePaise >= currentPlan.monthlyPricePaise ? 'Upgrade' : 'Downgrade';
}

/** All plans on sale with a monthly / yearly switch. `renewRequest` opens the current plan's checkout. */
export default function PlanPicker({ subscription = null, canBuy, renewRequest = 0, onPayingChange }) {
  const [plans, setPlans] = useState(null);
  const [error, setError] = useState('');
  const [cycle, setCycle] = useState(subscription?.billingCycle || 'monthly');
  const [chosen, setChosen] = useState(null);

  const load = useCallback(async () => {
    setError('');
    try {
      setPlans(await getSubscriptionPlans());
    } catch (err) {
      setError(err?.message || 'Unable to load plans.');
    }
  }, []);
  useEffect(() => {
    load();
  }, [load]);

  const currentPlan = plans?.find((p) => p.id === subscription?.planId) || null;
  const hasPaidPlan = Boolean(subscription?.hasAccess && !subscription.isTrial);

  useEffect(() => {
    if (!renewRequest || !currentPlan) return;
    const renewCycle = subscription.billingCycle || 'monthly';
    setCycle(renewCycle);
    setChosen({ plan: currentPlan, cycle: renewCycle });
  }, [renewRequest]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <section aria-label="Subscription plans" className="w-full flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-heading font-semibold text-[18px] leading-[24px] text-text">Plans</h2>
        <div role="group" aria-label="Billing cycle" className="inline-flex p-1 rounded-md bg-surface border border-border">
          {['monthly', 'yearly'].map((id) => (
            <button
              key={id}
              type="button"
              aria-pressed={cycle === id}
              onClick={() => setCycle(id)}
              className={`px-4 py-2 rounded-sm font-sans font-semibold text-[13px] leading-[18px] capitalize focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                cycle === id ? 'bg-primary text-surface' : 'text-text'
              }`}
            >
              {id}
            </button>
          ))}
        </div>
      </div>

      {!canBuy && (
        <p className="font-sans text-[13px] leading-[20px] text-muted">Only the cafe owner can buy or change a plan.</p>
      )}
      {error && (
        <Alert actionLabel="Retry" onAction={load}>
          {error}
        </Alert>
      )}
      {!plans && !error && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4" role="status" aria-label="Loading plans">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-[420px] rounded-lg bg-surface animate-pulse" />
          ))}
        </div>
      )}
      {plans?.length === 0 && (
        <p className="bg-surface rounded-lg p-8 text-center font-sans text-[14px] text-muted">
          No plans are on sale right now. Contact CafeFlow support.
        </p>
      )}
      {plans?.length > 0 && (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {plans.map((plan) => (
            <SubscriptionPlanCard
              key={plan.id}
              plan={plan}
              billingCycle={cycle}
              isCurrent={hasPaidPlan && plan.id === currentPlan?.id}
              actionLabel={actionLabelFor(plan, currentPlan, hasPaidPlan)}
              onSelect={canBuy ? (p) => setChosen({ plan: p, cycle }) : undefined}
            />
          ))}
        </div>
      )}

      <AnimatePresence>
        {chosen && (
          <CheckoutDialog
            key={`${chosen.plan.id}-${chosen.cycle}`}
            plan={chosen.plan}
            billingCycle={chosen.cycle}
            onClose={() => setChosen(null)}
            onPayingChange={onPayingChange}
          />
        )}
      </AnimatePresence>
    </section>
  );
}
