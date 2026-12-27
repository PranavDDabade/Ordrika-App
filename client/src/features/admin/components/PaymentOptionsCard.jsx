import { motion } from 'framer-motion';
import { CreditCard, Receipt, Store, Timer, Wallet } from 'lucide-react';

const TIMING = [
  {
    id: 'advance',
    Icon: Timer,
    title: 'Pay in advance',
    hint: 'Guests pay while ordering. The kitchen starts once an online order is paid.',
  },
  {
    id: 'end',
    Icon: Receipt,
    title: 'Pay at the end',
    hint: 'Guests order freely and settle one table bill after the meal.',
  },
];

const METHODS = [
  { id: 'both', Icon: Wallet, title: 'Counter or online', hint: 'Guests choose how to pay.' },
  { id: 'counter', Icon: Store, title: 'Counter only', hint: 'Cash, card or UPI with your staff. No online payment.' },
  { id: 'online', Icon: CreditCard, title: 'Online only', hint: 'Your own UPI ID, or cards and wallets through Razorpay.' },
];

// Without the Razorpay checkout, the cafe's own UPI ID is the only way to pay from the phone
const UPI_METHODS = [
  { id: 'both', Icon: Wallet, title: 'Counter or UPI', hint: 'Guests choose the counter or your own UPI ID.' },
  METHODS[1],
  { id: 'online', Icon: CreditCard, title: 'UPI only', hint: 'Guests pay to your own UPI ID.' },
];

function summary(timing, methods, phone) {
  const how = { both: `at the counter or ${phone}`, counter: 'at the counter', online: phone }[methods];
  return timing === 'advance'
    ? `Guests pay ${how} when they place each order.`
    : `Guests add to one table bill and pay ${how} before leaving.`;
}

function OptionGroup({ label, options, value, onChange, disabled }) {
  return (
    <fieldset className="flex flex-col gap-2" disabled={disabled}>
      <legend className="font-sans font-semibold text-[13px] text-text mb-2">{label}</legend>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3" role="radiogroup" aria-label={label}>
        {options.map(({ id, Icon, title, hint }) => {
          const active = value === id;
          return (
            <motion.button
              key={id}
              type="button"
              role="radio"
              aria-checked={active}
              onClick={() => !active && onChange(id)}
              whileTap={{ scale: disabled ? 1 : 0.98 }}
              className={`text-left rounded-md p-3 flex gap-3 items-start transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60 disabled:cursor-not-allowed ${
                active ? 'bg-secondary ring-2 ring-primary' : 'bg-background hover:bg-secondary/60'
              }`}
            >
              <span
                className={`w-9 h-9 shrink-0 rounded-full flex items-center justify-center ${
                  active ? 'bg-primary text-surface' : 'bg-surface text-primary'
                }`}
              >
                <Icon className="w-4 h-4" aria-hidden="true" />
              </span>
              <span className="flex flex-col gap-0.5">
                <span className="font-sans font-semibold text-[13px] text-text">{title}</span>
                <span className="font-sans text-[12px] leading-[17px] text-muted">{hint}</span>
              </span>
            </motion.button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** Owner picks when guests pay (advance / end) and how (counter, online or both). */
export default function PaymentOptionsCard({ preferences, onlineCheckout, upiReady, onChange, disabled }) {
  const timing = preferences.payBeforeCooking ? 'advance' : 'end';
  const methods = preferences.paymentMethods || 'both';
  const needsUpi = !onlineCheckout && !upiReady && methods !== 'counter';
  return (
    <div className="bg-surface rounded-lg p-6 flex flex-col gap-5 max-w-[880px]" aria-label="Payment options">
      <div className="flex flex-col gap-1">
        <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">Payment options</h2>
        <p className="font-sans text-[13px] text-muted">{summary(timing, needsUpi ? 'counter' : methods, onlineCheckout ? 'online' : 'by UPI')}</p>
      </div>
      <OptionGroup
        label="When guests pay"
        options={TIMING}
        value={timing}
        disabled={disabled}
        onChange={(id) => onChange({ payBeforeCooking: id === 'advance' })}
      />
      <OptionGroup
        label="How guests pay"
        options={onlineCheckout ? METHODS : UPI_METHODS}
        value={methods}
        disabled={disabled}
        onChange={(id) => onChange({ paymentMethods: id })}
      />
      {needsUpi && (
        <p role="status" className="font-sans text-[13px] leading-[19px] text-text bg-secondary rounded-md px-3 py-2">
          Guests pay at the counter for now. Add your UPI ID below and switch it on to take UPI payments.
        </p>
      )}
    </div>
  );
}
