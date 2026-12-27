import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { Users } from 'lucide-react';
import { formatPaise } from '../../../utils/currency.js';
import PaymentMethodButtons from '../../../components/staff/PaymentMethodButtons.jsx';
import TableSessionSheet from './TableSessionSheet.jsx';

function describePayment(order) {
  if (order.paymentStatus === 'Paid') return 'paid';
  return order.paymentMethod === 'razorpay' ? 'online payment pending' : 'pay at counter';
}

export default function TableStatusCard({
  table,
  index,
  isClearing = false,
  onClear,
  onSessionChanged,
  currentUserId,
}) {
  const [isConfirming, setIsConfirming] = useState(false);
  const [sessionOpen, setSessionOpen] = useState(false);
  const session = table.session;
  const isAvailable = table.status === 'Available';
  const openOrders = table.openOrders || [];
  const toServe = openOrders.filter(
    (o) =>
      o.status !== 'served' && (o.paymentMethod === 'pay_at_counter' || o.paymentStatus === 'Paid')
  );
  // The session also counts orders that were completed without a payment
  const toCollectPaise =
    session?.totals?.outstandingPaise ??
    openOrders
      .filter((o) => o.paymentMethod === 'pay_at_counter' && o.paymentStatus !== 'Paid')
      .reduce((sum, o) => sum + (o.totalPaise || 0), 0);

  const handleClear = async (paymentMethod) => {
    await onClear(table.id, paymentMethod ? { paymentCollected: true, paymentMethod } : {});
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

      {session && (
        <div className="w-full flex flex-col gap-1.5" data-testid="waiter-session-summary">
          <span className="inline-flex items-center gap-1 font-sans text-[11px] leading-[16px] text-primary font-semibold">
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            {session.participantCount} {session.participantCount === 1 ? 'guest' : 'guests'} ·{' '}
            {session.orderCount} {session.orderCount === 1 ? 'order' : 'orders'}
            {session.status === 'closing' ? ' · orders paused' : ''}
          </span>
          {session.totals?.totalPaise > 0 && (
            <span className="font-sans text-[12px] leading-[18px] text-text">
              {formatPaise(session.totals.totalPaise)}
              {session.totals.outstandingPaise > 0 ? (
                <span className="text-muted"> · {formatPaise(session.totals.outstandingPaise)} due</span>
              ) : (
                <span className="text-primary"> · paid</span>
              )}
            </span>
          )}
          {session.billingParties?.length > 0 && (
            <div className="flex flex-wrap gap-1 font-sans text-[11px] leading-[16px]">
              {session.billingParties.map((bp) => (
                <span
                  key={bp.id}
                  className={`px-1.5 py-0.5 rounded-sm ${
                    bp.paymentStatus === 'paid'
                      ? 'bg-success/15 text-success font-semibold'
                      : 'bg-background text-text'
                  }`}
                >
                  {bp.name} ·{' '}
                  {bp.paymentStatus === 'paid'
                    ? 'paid'
                    : bp.totals?.outstandingPaise > 0
                      ? `${formatPaise(bp.totals.outstandingPaise)} due`
                      : 'open'}
                </span>
              ))}
            </div>
          )}
          {(session.counts?.pending > 0 || session.counts?.preparing > 0 || session.counts?.ready > 0) && (
            <div className="flex flex-wrap gap-1 font-sans text-[11px] leading-[16px]">
              {session.counts.pending > 0 && (
                <span className="px-1.5 rounded-sm bg-background text-text">{session.counts.pending} new</span>
              )}
              {session.counts.preparing > 0 && (
                <span className="px-1.5 rounded-sm bg-warning text-text">{session.counts.preparing} preparing</span>
              )}
              {session.counts.ready > 0 && (
                <span className="px-1.5 rounded-sm bg-secondary text-primary font-semibold">
                  {session.counts.ready} ready
                </span>
              )}
            </div>
          )}
        </div>
      )}

      {openOrders.length === 0 ? (
        <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
          {table.detail}
        </p>
      ) : (
        <ul className="w-full flex flex-col gap-1 font-sans text-[12px] leading-[18px] text-muted">
          {openOrders.map((order) => (
            <li key={order.orderNumber}>
              <span className="text-text font-semibold">#{order.orderNumber}</span>
              {order.participantLabel || order.source === 'staff' ? (
                <span className="text-text"> {order.participantLabel || `by ${order.placedByName}`}</span>
              ) : null}{' '}
              ·{' '}
              {order.status} ·{' '}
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

      {session?.status === 'closing' ? (
        <span className="w-full rounded-md border border-border px-3 py-2 text-center font-sans font-semibold text-[12px] leading-[18px] text-muted">
          New orders paused
        </span>
      ) : (
        <Link
          to={`/waiter/tables/${table.id}/order`}
          aria-label={`Take an order at table ${table.number}`}
          className="w-full border border-primary text-primary text-center rounded-md px-3 py-2 font-sans font-semibold text-[12px] leading-[18px] hover:bg-secondary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Take order
        </Link>
      )}

      {session && (
        <button
          type="button"
          onClick={() => setSessionOpen(true)}
          className="w-full bg-secondary text-primary rounded-md px-3 py-2 font-sans font-semibold text-[12px] leading-[18px] hover:bg-secondary/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          Table orders
        </button>
      )}

      {!isAvailable && toServe.length === 0 && (
        <div className="w-full mt-auto pt-1 flex flex-col gap-2">
          {isConfirming && toCollectPaise > 0 ? (
            <PaymentMethodButtons
              label={
                isClearing
                  ? 'Clearing…'
                  : `Collected ${formatPaise(toCollectPaise)}? Tap how it was paid to clear the table.`
              }
              disabled={isClearing}
              onPick={handleClear}
            />
          ) : (
            <>
          {isConfirming && (
            <p className="font-sans text-[12px] leading-[18px] text-text">Have the guests left?</p>
          )}
          <button
            type="button"
            disabled={isClearing}
            onClick={isConfirming ? () => handleClear() : () => setIsConfirming(true)}
            className="w-full bg-primary text-surface rounded-md px-3 py-2.5 font-sans font-semibold text-[13px] leading-[18px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {isClearing
              ? 'Clearing…'
              : isConfirming
                ? 'Yes, clear table'
                : 'Clear table'}
          </button>
            </>
          )}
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
      <AnimatePresence>
        {sessionOpen && (
          <TableSessionSheet
            table={table}
            onClose={() => setSessionOpen(false)}
            onChanged={onSessionChanged}
          />
        )}
      </AnimatePresence>
    </motion.article>
  );
}
