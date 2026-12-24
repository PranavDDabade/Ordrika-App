import { Check, Minus } from 'lucide-react';
import { formatPlanPrice } from '../../../utils/subscriptionFormat';

const LEVEL_SUFFIX = { basic: ' (basic)', advanced: ' (advanced)' };

export default function SubscriptionPlanCard({
  plan,
  billingCycle,
  isCurrent = false,
  actionLabel = 'Subscribe Now',
  disabled = false,
  busy = false,
  onSelect,
}) {
  const isYearly = billingCycle === 'yearly';
  const pricePaise = isYearly ? plan.yearlyPricePaise : plan.monthlyPricePaise;
  const otherPaise = isYearly ? plan.monthlyPricePaise : plan.yearlyPricePaise;
  const isSold = Number.isInteger(pricePaise) && pricePaise > 0;
  const savedPaise = isYearly && isSold ? plan.monthlyPricePaise * 12 - pricePaise : 0;
  const limits = [
    plan.limits?.maxTables ? `Up to ${plan.limits.maxTables} tables` : null,
    plan.limits?.maxStaff ? `Up to ${plan.limits.maxStaff} staff members` : null,
  ].filter(Boolean);

  return (
    <article
      className={`rounded-lg p-5 sm:p-6 flex flex-col gap-4 border ${
        isCurrent ? 'bg-surface border-primary' : plan.isFeatured ? 'bg-secondary border-secondary' : 'bg-surface border-border'
      }`}
    >
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-heading font-semibold text-[18px] leading-[24px] text-text">{plan.name}</h3>
          {(isCurrent || plan.isFeatured) && (
            <span className="px-2 py-0.5 rounded-sm bg-primary text-surface font-sans text-[11px] leading-[16px]">
              {isCurrent ? 'Your plan' : 'Recommended'}
            </span>
          )}
        </div>
        <p className="font-sans text-[13px] leading-[20px] text-muted">{plan.description || plan.tagline}</p>
      </div>

      <div className="flex flex-col gap-0.5">
        {isSold ? (
          <p className="font-heading font-bold text-[28px] leading-[36px] text-primary">
            {formatPlanPrice(pricePaise)}
            <span className="font-sans font-normal text-[14px] text-muted"> / {isYearly ? 'year' : 'month'}</span>
          </p>
        ) : (
          <p className="font-heading font-semibold text-[18px] leading-[36px] text-muted">
            Not sold {isYearly ? 'yearly' : 'monthly'}
          </p>
        )}
        <p className="font-sans text-[12px] leading-[18px] text-muted">
          {savedPaise > 0
            ? `Saves ${formatPlanPrice(savedPaise)} compared with paying monthly`
            : otherPaise
              ? `or ${formatPlanPrice(otherPaise)} per ${isYearly ? 'month' : 'year'}`
              : ''}
        </p>
      </div>

      <ul className="flex flex-col gap-1.5 font-sans text-[13px] leading-[20px]">
        {plan.entitlements.map((feature) => {
          const included = feature.level !== 'off';
          const Icon = included ? Check : Minus;
          return (
            <li key={feature.key} className={`flex items-start gap-2 ${included ? 'text-text' : 'text-muted'}`}>
              <Icon className={`w-4 h-4 mt-0.5 shrink-0 ${included ? 'text-success' : ''}`} aria-hidden="true" />
              <span>
                {feature.label}
                {LEVEL_SUFFIX[feature.level] || ''}
                {!included && <span className="sr-only"> not included</span>}
              </span>
            </li>
          );
        })}
        {[...plan.features, ...limits].map((text) => (
          <li key={text} className="flex items-start gap-2 text-text">
            <Check className="w-4 h-4 mt-0.5 shrink-0 text-success" aria-hidden="true" />
            <span>{text}</span>
          </li>
        ))}
      </ul>

      {onSelect && (
        <button
          type="button"
          disabled={disabled || !isSold || busy}
          onClick={() => onSelect(plan)}
          aria-label={`${actionLabel}: ${plan.name}`}
          className="mt-auto w-full px-4 py-2.5 rounded-md bg-primary text-surface font-sans font-semibold text-[14px] leading-[20px] hover:opacity-95 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2"
        >
          {busy ? 'Please wait…' : actionLabel}
        </button>
      )}
    </article>
  );
}
