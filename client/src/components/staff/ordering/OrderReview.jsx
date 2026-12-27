import { formatPaise, formatTaxRateLabel } from '../../../utils/currency.js';
import QuantityStepper from '../../../features/customer/components/QuantityStepper.jsx';

const INPUT =
  'w-full rounded-md bg-background px-3 py-3 font-sans text-[14px] text-text placeholder:text-muted disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const CARD = 'w-full bg-surface rounded-lg p-4 flex flex-col gap-3';
const HEADING = 'font-heading font-semibold text-[15px] leading-[22px] text-text';

function BillOption({ value, checked, disabled, onPick, title, detail }) {
  return (
    <label
      className={`flex items-center gap-3 rounded-md border px-3 py-3 cursor-pointer ${
        checked ? 'border-primary bg-secondary' : 'border-border bg-background'
      }`}
    >
      <input
        type="radio"
        name="order-bill"
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={() => onPick(value)}
        className="w-5 h-5 accent-primary shrink-0"
      />
      <span className="min-w-0 flex flex-col">
        <span className="font-sans font-semibold text-[14px] leading-[20px] text-text">{title}</span>
        {detail && <span className="font-sans text-[12px] leading-[17px] text-muted">{detail}</span>}
      </span>
    </label>
  );
}

/** Everything about the order before it goes to the kitchen: dishes, notes, bill and total. */
export default function OrderReview({
  cart,
  taxRateBps,
  bills = [],
  billChoice,
  onPickBill,
  locked,
  couponHint = 'The coupon is checked and taken off when you send the order.',
}) {
  return (
    <div className="w-full flex flex-col gap-4">
      <section aria-label="Dishes" className={CARD}>
        <ul className="flex flex-col divide-y divide-border">
          {cart.lines.map((line) => (
            <li key={line.lineId} className="py-3 first:pt-0 last:pb-0 flex items-start gap-3">
              <div className="flex-1 min-w-0 font-sans">
                <p className="font-semibold text-[14px] leading-[20px] text-text">{line.item.name}</p>
                {line.addOnObjects.length > 0 && (
                  <p className="text-[12px] leading-[17px] text-muted">
                    + {line.addOnObjects.map((a) => a.label).join(', ')}
                  </p>
                )}
                {line.specialInstructions && (
                  <p className="text-[12px] leading-[17px] text-muted break-words">“{line.specialInstructions}”</p>
                )}
                {/* An order on its way may itself have taken the last ones */}
                {line.isAvailable || locked ? (
                  <p className="text-[13px] leading-[18px] text-text tabular">{formatPaise(line.lineTotalPaise)}</p>
                ) : (
                  <p className="text-[12px] leading-[17px] font-semibold text-danger">Sold out. Please remove it.</p>
                )}
              </div>
              {locked ? (
                <span className="font-sans font-semibold text-[14px] text-text">× {line.quantity}</span>
              ) : (
                <QuantityStepper
                  tone="soft"
                  size="sm"
                  value={line.quantity}
                  max={
                    !line.isAvailable
                      ? line.quantity
                      : Number.isInteger(line.item.lowStock)
                        ? line.quantity + Math.max(0, line.item.lowStock - cart.quantityByItemId[line.itemId])
                        : 50
                  }
                  label={line.item.name}
                  onIncrement={() => cart.increment(line.lineId)}
                  onDecrement={() => cart.decrement(line.lineId)}
                />
              )}
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Notes" className={CARD}>
        <label
          className={`flex items-center gap-3 rounded-md px-3 py-3 cursor-pointer ${
            cart.hasAllergy ? 'bg-warning ring-1 ring-danger/30' : 'bg-background'
          }`}
        >
          <input
            type="checkbox"
            checked={cart.hasAllergy}
            disabled={locked}
            onChange={(e) => cart.update({ hasAllergy: e.target.checked })}
            className="w-5 h-5 accent-primary shrink-0"
          />
          <span className="font-sans font-semibold text-[14px] text-text">Someone has an allergy</span>
        </label>
        <input
          type="text"
          maxLength={250}
          value={cart.noteText}
          disabled={locked}
          onChange={(e) => cart.update({ noteText: e.target.value })}
          aria-label={cart.hasAllergy ? 'Which allergy' : 'Note for the kitchen'}
          placeholder={cart.hasAllergy ? 'Which allergy? For example: peanuts' : 'Note for the kitchen (optional)'}
          className={INPUT}
        />
        <div className="grid grid-cols-2 gap-2">
          <input
            type="text"
            maxLength={40}
            value={cart.customerName}
            disabled={locked}
            onChange={(e) => cart.update({ customerName: e.target.value })}
            aria-label="Guest name"
            placeholder="Guest name"
            className={INPUT}
          />
          <input
            type="text"
            maxLength={40}
            value={cart.couponCode}
            disabled={locked}
            onChange={(e) => cart.update({ couponCode: e.target.value.toUpperCase() })}
            aria-label="Coupon code"
            placeholder="Coupon code"
            className={INPUT}
          />
        </div>
      </section>

      {bills.length > 0 && (
        <fieldset className={CARD}>
          <legend className="sr-only">Which bill is this order for?</legend>
          <p className={HEADING} aria-hidden="true">Which bill is this order for?</p>
          {bills.map((bill) => (
            <BillOption
              key={bill.id}
              value={bill.id}
              checked={billChoice === bill.id}
              disabled={locked}
              onPick={onPickBill}
              title={bill.name}
              detail={[
                bill.participants.map((p) => p.label).join(', '),
                bill.totals.outstandingPaise > 0 ? `${formatPaise(bill.totals.outstandingPaise)} due` : 'Nothing due yet',
              ]
                .filter(Boolean)
                .join(' · ')}
            />
          ))}
          <BillOption
            value="new"
            checked={billChoice === 'new'}
            disabled={locked}
            onPick={onPickBill}
            title="New bill"
            detail="These guests pay separately"
          />
        </fieldset>
      )}

      <dl className={`${CARD} !gap-1 font-sans text-[13px] leading-[20px] text-muted tabular`}>
        <div className="flex justify-between">
          <dt>Subtotal</dt>
          <dd>{formatPaise(cart.totals.subtotalPaise)}</dd>
        </div>
        <div className="flex justify-between">
          <dt>Tax ({formatTaxRateLabel(taxRateBps)})</dt>
          <dd>{formatPaise(cart.totals.taxPaise)}</dd>
        </div>
        <div className="flex justify-between font-semibold text-[16px] leading-[24px] text-text">
          <dt>Total</dt>
          <dd>{formatPaise(cart.totals.totalPaise)}</dd>
        </div>
        {cart.couponCode.trim() && (
          <p className="text-[12px]">{couponHint}</p>
        )}
      </dl>
    </div>
  );
}
