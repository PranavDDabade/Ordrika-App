export const PAYMENT_METHOD_NAMES = Object.freeze({
  cash: 'Cash',
  card: 'Card',
  upi: 'UPI',
  online: 'Razorpay dashboard',
  razorpay: 'Razorpay',
  correction: 'Recorded by mistake',
  unspecified: 'method not recorded',
});

const COUNTER_METHODS = ['cash', 'card', 'upi'];

/**
 * How a guest paid (or was paid back). Each button calls `onPick(method)`; pass `value` when the
 * choice is confirmed by another button, so the picked one stays marked.
 */
export default function PaymentMethodButtons({
  label = 'How was it paid?',
  methods = COUNTER_METHODS,
  value,
  onPick,
  disabled = false,
}) {
  return (
    <div role="group" aria-label={label} className="w-full flex flex-col gap-1.5">
      <span className="font-sans text-[12px] leading-[18px] text-text">{label}</span>
      <div className="flex flex-wrap gap-2">
        {methods.map((method) => (
          <button
            key={method}
            type="button"
            disabled={disabled}
            aria-pressed={value === undefined ? undefined : value === method}
            onClick={() => onPick(method)}
            className={`flex-1 min-w-[64px] rounded-md border px-3 py-2.5 font-sans font-semibold text-[13px] leading-[18px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
              value === method
                ? 'border-primary bg-primary text-surface'
                : 'border-border bg-secondary text-primary hover:bg-secondary/80'
            }`}
          >
            {PAYMENT_METHOD_NAMES[method]}
          </button>
        ))}
      </div>
    </div>
  );
}
