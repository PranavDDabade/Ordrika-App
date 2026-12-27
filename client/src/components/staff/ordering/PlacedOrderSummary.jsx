import { formatPaise } from '../../../utils/currency.js';

/** Dishes and totals of an order the server has accepted. */
export default function PlacedOrderSummary({ order }) {
  return (
    <>
      <ul className="font-sans text-[14px] leading-[22px] text-text">
        {order.items.map((item, i) => (
          <li key={i}>
            {item.quantity} × {item.name}
            {item.selectedAddOns.length > 0 && (
              <span className="text-muted"> + {item.selectedAddOns.map((a) => a.label).join(', ')}</span>
            )}
          </li>
        ))}
      </ul>
      <OrderTotals {...order} />
    </>
  );
}

/** The server's own figures: what the guest pays. */
export function OrderTotals({ subtotalPaise, discountPaise, couponCode, taxPaise, totalPaise }) {
  return (
    <dl className="border-t border-border pt-3 font-sans text-[13px] leading-[20px] text-muted tabular">
      <div className="flex justify-between">
        <dt>Subtotal</dt>
        <dd>{formatPaise(subtotalPaise)}</dd>
      </div>
      {discountPaise > 0 && (
        <div className="flex justify-between text-success">
          <dt>Coupon {couponCode}</dt>
          <dd>−{formatPaise(discountPaise)}</dd>
        </div>
      )}
      <div className="flex justify-between">
        <dt>Tax</dt>
        <dd>{formatPaise(taxPaise)}</dd>
      </div>
      <div className="flex justify-between font-semibold text-[16px] leading-[26px] text-text">
        <dt>Total</dt>
        <dd>{formatPaise(totalPaise)}</dd>
      </div>
    </dl>
  );
}
