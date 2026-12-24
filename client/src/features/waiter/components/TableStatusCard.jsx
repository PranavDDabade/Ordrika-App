import { useState } from 'react';
import { motion } from 'framer-motion';
import { formatPaise } from '../../../utils/currency.js';

function describePayment(order) {
  if (order.paymentStatus === 'Paid') return 'paid';
  return order.paymentMethod === 'razorpay' ? 'online payment pending' : 'pay at counter';
}

export default function TableStatusCard({ table, index, isClearing = false, onClear, currentUserId }) {
  const [isConfirming, setIsConfirming] = useState(false);
  const isAvailable = table.status === 'Available';
  const openOrders = table.openOrders || [];
  const toServe = openOrders.filter(
    (o) =>
      o.status !== 'served' && (o.paymentMethod === 'pay_at_counter' || o.paymentStatus === 'Paid')
  );
  const toCollectPaise = openOrders
    .filter((o) => o.paymentMethod === 'pay_at_counter' && o.paymentStatus !== 'Paid')
    .reduce((sum, o) => sum + (o.totalPaise || 0), 0);

  const handleClear = async () => {
    await onClear(table.id, { paymentCollected: toCollectPaise > 0 });
    setIsConfirming(false);
  };

  return (
    <motion.article
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.18, delay: Math.min(index, 8) * 0.03 }}
      aria-label={`Table ${table.number}, ${table.status}, ${table.detail}`}
      className="w-full bg-surface rounded-lg p-4 flex flex-col items-start gap-2 text-left"
    >
      <div className="w-full flex items-baseline justify-between gap-2">
        <h3 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
          Table {table.number}
        </h3>
        {table.seats ? (
          <span className="font-sans text-[11px] leading-[16px] text-muted">
            {table.seats} seats
          </span>
        ) : null}
      </div>

      <span
        className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] ${
          isAvailable
            ? 'bg-secondary text-primary'
            : 'bg-warning text-text'
        }`}
      >
        {table.status}
      </span>
      {table.assignedWaiter?.id && String(table.assignedWaiter.id) === String(currentUserId) ? (
        <span className="font-sans text-[11px] leading-[16px] text-primary font-semibold">
          Your table
        </span>
      ) : !table.assignedWaiter ? (
        <span className="font-sans text-[11px] leading-[16px] text-muted">
          Unassigned · any waiter can serve
        </span>
      ) : null}

      {openOrders.length === 0 ? (
        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
          {table.detail}
        </p>
      ) : (
        <ul className="w-full flex flex-col gap-1 font-sans text-[12px] leading-[18px] text-muted">
          {openOrders.map((order) => (
            <li key={order.orderNumber}>
              <span className="text-text font-semibold">#{order.orderNumber}</span> · {order.status} ·{' '}
              {describePayment(order)}
              {order.noteTag === 'ALLERGY' && (
                <span className="ml-1 px-1.5 rounded-sm bg-danger text-surface font-semibold">
                  ALLERGY
                </span>
              )}
            </li>
          ))}
        </ul>
      )}

      {!isAvailable && toServe.length === 0 && (
        <div className="w-full mt-auto pt-1 flex flex-col gap-2">
          {isConfirming && (
            <p className="font-sans text-[12px] leading-[18px] text-text">
              {toCollectPaise > 0
                ? `Have you collected ${formatPaise(toCollectPaise)}?`
                : 'Have the guests left?'}
            </p>
          )}
          <button
            type="button"
            disabled={isClearing}
            onClick={isConfirming ? handleClear : () => setIsConfirming(true)}
            className="w-full bg-primary text-surface rounded-md px-3 py-2.5 font-sans font-semibold text-[13px] leading-[18px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {isClearing
              ? 'Clearing…'
              : isConfirming
                ? toCollectPaise > 0
                  ? 'Yes, paid. Clear table'
                  : 'Yes, clear table'
                : 'Clear table'}
          </button>
          {isConfirming && !isClearing && (
            <button
              type="button"
              onClick={() => setIsConfirming(false)}
              className="font-sans text-[12px] leading-[18px] text-muted underline"
            >
              Not yet
            </button>
          )}
        </div>
      )}
    </motion.article>
  );
}
