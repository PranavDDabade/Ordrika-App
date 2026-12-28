import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Plus } from 'lucide-react';
import { formatPaise } from '../../../utils/currency.js';
import PaymentMethodButtons from '../../../components/staff/PaymentMethodButtons.jsx';
import TableSessionSheet from './TableSessionSheet.jsx';

/** Everything about one table (render inside <AnimatePresence>): guests, orders, money, actions. */
export default function TableDetailsPopup({
  table,
  currentUserId,
  isClearing = false,
  onClear,
  onChanged,
  onClose,
}) {
  const [isConfirming, setIsConfirming] = useState(false);
  const [clearError, setClearError] = useState('');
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
  const canClear = !isAvailable && toServe.length === 0;

  const handleClear = async (paymentMethod) => {
    setClearError('');
    const res = await onClear(
      table.id,
      paymentMethod ? { paymentCollected: true, paymentMethod } : {}
    );
    setIsConfirming(false);
    if (res?.ok) onClose();
    else setClearError(res?.error || 'Could not clear this table.');
  };

  const place = [
    table.seats && `${table.seats} seats`,
    table.area,
    !table.assignedWaiter
      ? 'Unassigned · any waiter can serve'
      : String(table.assignedWaiter.id) === String(currentUserId)
        ? 'Your table'
        : table.assignedWaiter.name,
  ].filter(Boolean);

  const intro = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2 font-sans text-[12px] leading-[18px] text-muted">
        <span
          className={`px-3 py-1 rounded-sm ${
            isAvailable ? 'bg-secondary text-primary' : 'bg-warning text-text'
          }`}
        >
          {table.status}
        </span>
        <span>{place.join(' · ')}</span>
      </div>
      {session?.status !== 'closing' && (
        <Link
          to={`/waiter/tables/${table.id}/order`}
          aria-label={`Take an order at table ${table.number}`}
          className="w-full border border-primary text-primary rounded-md px-3 py-2.5 inline-flex items-center justify-center gap-1.5 font-sans font-semibold text-[13px] leading-[18px] hover:bg-secondary/50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <Plus className="w-4 h-4" aria-hidden="true" />
          Take order
        </Link>
      )}
    </div>
  );

  const actions = (canClear || clearError) && (
    <div className="flex flex-col gap-2">
      {clearError && (
        <p role="alert" className="rounded-md bg-warning px-3 py-2 font-sans text-[13px] leading-[19px] text-danger">
          {clearError}
        </p>
      )}
      {canClear &&
        (isConfirming && toCollectPaise > 0 ? (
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
              <p className="font-sans text-[13px] leading-[18px] text-text">Have the guests left?</p>
            )}
            <button
              type="button"
              disabled={isClearing}
              onClick={isConfirming ? () => handleClear() : () => setIsConfirming(true)}
              className="w-full bg-primary text-surface rounded-md px-3 py-2.5 font-sans font-semibold text-[13px] leading-[18px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {isClearing ? 'Clearing…' : isConfirming ? 'Yes, clear table' : 'Clear table'}
            </button>
          </>
        ))}
      {canClear && isConfirming && !isClearing && (
        <button
          type="button"
          onClick={() => setIsConfirming(false)}
          className="py-1 font-sans text-[13px] leading-[18px] text-muted underline"
        >
          Not yet
        </button>
      )}
    </div>
  );

  return (
    <TableSessionSheet
      table={table}
      intro={intro}
      actions={actions}
      onClose={onClose}
      onChanged={onChanged}
    />
  );
}
