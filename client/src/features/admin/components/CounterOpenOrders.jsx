import { useState } from 'react';
import { AnimatePresence } from 'framer-motion';
import { CheckCircle2 } from 'lucide-react';
import PaymentMethodButtons from '../../../components/staff/PaymentMethodButtons.jsx';
import PrintBillButton from '../../../components/staff/PrintBillButton.jsx';
import OrderNotice from '../../../components/staff/ordering/OrderNotice.jsx';
import Modal from '../../../components/ui/Modal.jsx';
import { outcomeUnknown } from '../../../hooks/useOrderSending.js';
import {
  formatOrderStatusLabel,
  handOverCounterOrder,
  payCounterOrder,
  recordAdminCounterRefund,
  updateAdminOrderStatus,
} from '../../../services/adminService.js';
import OrderNote from '../../../shared/components/OrderNote.jsx';
import { formatPaise } from '../../../utils/currency.js';
import { ORDER_TYPE_NAMES } from '../../../utils/orderDisplay.js';

const READY = ['ready', 'served'];
const CANCELLABLE = ['new', 'accepted', 'preparing'];
const isPaid = (order) => order.paymentStatus === 'Paid';

const BUTTON =
  'flex-1 min-h-[44px] rounded-md px-3 py-2 font-sans font-semibold text-[13px] whitespace-nowrap disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';
const MAIN = `${BUTTON} bg-primary text-surface`;
const OTHER = `${BUTTON} bg-secondary text-primary`;
const INPUT =
  'w-full rounded-md bg-background px-3 py-3 font-sans text-[14px] text-text border border-border placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary';

function shortTime(iso) {
  return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function orderTitle(order) {
  const name = order.customerDetails?.name;
  return `#${order.orderNumber}${name && name !== 'Guest' ? ` · ${name}` : ''}`;
}

/** Asks for a reason of at least three characters before `onConfirm(reason)`. */
function ReasonForm({ label, placeholder, confirmLabel, disabled, onConfirm }) {
  const [reason, setReason] = useState('');
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onConfirm(reason.trim());
      }}
      className="flex flex-col gap-3"
    >
      <input
        type="text"
        aria-label={label}
        maxLength={200}
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder={placeholder}
        className={INPUT}
      />
      <button type="submit" disabled={disabled || reason.trim().length < 3} className={`${BUTTON} bg-warning text-text`}>
        {confirmLabel}
      </button>
    </form>
  );
}

function HandOverForm({ order, disabled, onHandOver }) {
  const [notCollected, setNotCollected] = useState(false);
  return (
    <>
      {!notCollected && (
        <PaymentMethodButtons
          label={`Collect ${formatPaise(order.totalPaise)}, then tap how it was paid. This hands the order over.`}
          disabled={disabled}
          onPick={(paymentMethod) => onHandOver({ paymentCollected: true, paymentMethod })}
        />
      )}
      <label className="flex items-center gap-3 rounded-md bg-background px-3 py-3 font-sans text-[13px] text-text cursor-pointer">
        <input
          type="checkbox"
          checked={notCollected}
          disabled={disabled}
          onChange={(e) => setNotCollected(e.target.checked)}
          className="w-5 h-5 accent-primary shrink-0"
        />
        Not collected (does not count as sales)
      </label>
      {notCollected && (
        <ReasonForm
          label="Reason the payment was not collected"
          placeholder="Reason, e.g. nobody came for it"
          confirmLabel="Close without payment"
          disabled={disabled}
          onConfirm={(reason) => onHandOver({ notCollected: true, reason })}
        />
      )}
    </>
  );
}

function OrderCard({ order, busy, onPay, onHandOver, onCancel }) {
  const isReady = READY.includes(order.status);
  return (
    <article
      aria-label={`Order ${order.orderNumber}`}
      className={`bg-surface rounded-lg p-4 flex flex-col gap-3 ${isReady ? 'ring-2 ring-primary' : ''}`}
    >
      <header className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-heading font-semibold text-[16px] leading-[22px] text-text break-words">{orderTitle(order)}</h3>
          <p className="font-sans text-[12px] leading-[17px] text-muted">
            {ORDER_TYPE_NAMES[order.orderType]} · {shortTime(order.createdAt)}
          </p>
        </div>
        <span
          className={`shrink-0 rounded-full px-2.5 py-1 font-sans font-semibold text-[12px] ${
            isReady ? 'bg-primary text-surface' : order.status === 'new' ? 'bg-warning text-text' : 'bg-secondary text-primary'
          }`}
        >
          {formatOrderStatusLabel(order.status)}
        </span>
      </header>
      <ul className="font-sans text-[13px] leading-[20px] text-text">
        {order.items.map((item, i) => (
          <li key={i}>
            {item.quantity} × {item.name}
            {item.selectedAddOns?.length > 0 && (
              <span className="text-muted"> + {item.selectedAddOns.map((a) => a.label).join(', ')}</span>
            )}
            {item.specialInstructions && <span className="text-muted"> “{item.specialInstructions}”</span>}
          </li>
        ))}
      </ul>
      <OrderNote tag={order.noteTag} text={order.noteText} />
      <p className="mt-auto flex items-center justify-between font-sans text-[14px]">
        <span className="font-semibold text-text tabular">{formatPaise(order.totalPaise)}</span>
        <span className={`font-semibold ${isPaid(order) ? 'text-success' : 'text-danger'}`}>
          {isPaid(order) ? 'Paid' : 'Not paid'}
        </span>
      </p>
      <div className="flex flex-wrap gap-2">
        {CANCELLABLE.includes(order.status) && (
          <button type="button" disabled={busy} onClick={onCancel} className={`${BUTTON} bg-background text-text`}>
            Cancel
          </button>
        )}
        {!isPaid(order) && (
          <button type="button" disabled={busy} onClick={onPay} className={isReady ? OTHER : MAIN}>
            Take payment
          </button>
        )}
        {isReady && (
          <button type="button" disabled={busy} onClick={onHandOver} className={MAIN}>
            Hand over
          </button>
        )}
        <PrintBillButton order={order} className={`${BUTTON} bg-background text-text`} />
      </div>
    </article>
  );
}

/** Counter orders in progress, and cancelled ones whose money still has to go back. */
export default function CounterOpenOrders({ orders, refundsDue, isLoading, reload }) {
  const [dialog, setDialog] = useState(null); // { kind: 'pay' | 'handOver' | 'cancel', orderNumber }
  const [busyNumber, setBusyNumber] = useState(null);
  const [error, setError] = useState('');

  const sorted = [...orders].sort(
    (a, b) =>
      READY.includes(b.status) - READY.includes(a.status) || new Date(a.createdAt) - new Date(b.createdAt)
  );
  const dialogOrder = dialog && orders.find((order) => order.orderNumber === dialog.orderNumber);
  // Someone else may have finished it meanwhile
  const isDialogOpen =
    Boolean(dialogOrder) &&
    (dialog.kind === 'cancel' ? CANCELLABLE.includes(dialogOrder.status) : !isPaid(dialogOrder));

  const run = async (orderNumber, action) => {
    if (busyNumber) return;
    setBusyNumber(orderNumber);
    setError('');
    try {
      await action();
      setDialog(null);
    } catch (err) {
      setError(
        outcomeUnknown(err)
          ? `We don’t know whether order #${orderNumber} was updated. When you are connected, look for it below: if it says Paid or is no longer in the list, it went through. Don’t take or give the money twice.`
          : `Order #${orderNumber}: ${err.message}`
      );
      setDialog(null);
    } finally {
      // Normally the buttons wait for the new list, but a stalled connection must not lock them
      await Promise.race([reload(), new Promise((done) => setTimeout(done, 5000))]);
      setBusyNumber(null);
    }
  };

  const open = (kind, order) => {
    setError('');
    setDialog({ kind, orderNumber: order.orderNumber });
  };
  const handOver = (orderNumber, settlement) => run(orderNumber, () => handOverCounterOrder(orderNumber, settlement));

  return (
    <div className="w-full flex flex-col gap-6">
      {error && <OrderNotice tone="danger">{error}</OrderNotice>}

      {refundsDue.length > 0 && (
        <section aria-label="Money to give back" className="flex flex-col gap-3">
          <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">Money to give back</h2>
          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3 items-start">
            {refundsDue.map((order) => (
              <article
                key={order.id}
                aria-label={`Refund for order ${order.orderNumber}`}
                className="bg-surface rounded-lg p-4 flex flex-col gap-3 ring-2 ring-danger/60"
              >
                <div>
                  <h3 className="font-heading font-semibold text-[16px] leading-[22px] text-text break-words">
                    {orderTitle(order)}
                  </h3>
                  <p className="font-sans text-[12px] leading-[17px] text-muted">
                    {[`${formatOrderStatusLabel(order.status)} after payment`, order.statusReason].filter(Boolean).join(' · ')}
                  </p>
                </div>
                <PaymentMethodButtons
                  label={`Give back ${formatPaise(order.totalPaise)}, then tap how you returned it.`}
                  disabled={Boolean(busyNumber)}
                  onPick={(method) =>
                    run(order.orderNumber, () => recordAdminCounterRefund(order.orderNumber, method))
                  }
                />
              </article>
            ))}
          </div>
        </section>
      )}

      {isLoading ? (
        <div aria-label="Loading open orders" className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[1, 2, 3].map((n) => (
            <div key={n} className="h-44 rounded-lg skeleton" />
          ))}
        </div>
      ) : sorted.length === 0 ? (
        <div className="w-full bg-surface rounded-lg p-10 flex flex-col items-center gap-2 text-center">
          <CheckCircle2 className="w-8 h-8 text-primary" aria-hidden="true" />
          <p className="font-sans font-semibold text-[14px] text-text">No open takeaway or counter orders</p>
        </div>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {sorted.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              busy={Boolean(busyNumber)}
              onPay={() => open('pay', order)}
              onHandOver={() => (isPaid(order) ? handOver(order.orderNumber) : open('handOver', order))}
              onCancel={() => open('cancel', order)}
            />
          ))}
        </div>
      )}

      <AnimatePresence>
        {isDialogOpen && (
          <Modal
            title={`${{ pay: 'Take payment', handOver: 'Hand over', cancel: 'Cancel' }[dialog.kind]} · ${orderTitle(dialogOrder)}`}
            onClose={() => setDialog(null)}
          >
            {dialog.kind === 'pay' && (
              <PaymentMethodButtons
                label={`Collect ${formatPaise(dialogOrder.totalPaise)}, then tap how it was paid.`}
                disabled={Boolean(busyNumber)}
                onPick={(method) => run(dialog.orderNumber, () => payCounterOrder(dialog.orderNumber, method))}
              />
            )}
            {dialog.kind === 'handOver' && (
              <HandOverForm
                order={dialogOrder}
                disabled={Boolean(busyNumber)}
                onHandOver={(settlement) => handOver(dialog.orderNumber, settlement)}
              />
            )}
            {dialog.kind === 'cancel' && (
              <>
                <p className="font-sans text-[13px] leading-[19px] text-muted">
                  This can’t be undone.
                  {isPaid(dialogOrder) && (
                    <strong className="block pt-1 text-text">
                      It is already paid: {formatPaise(dialogOrder.totalPaise)} has to go back to the customer.
                    </strong>
                  )}
                </p>
                <ReasonForm
                  label="Reason for cancelling"
                  placeholder="Reason, e.g. customer changed their mind"
                  confirmLabel="Cancel this order"
                  disabled={Boolean(busyNumber)}
                  onConfirm={(reason) =>
                    run(dialog.orderNumber, () =>
                      updateAdminOrderStatus(dialog.orderNumber, { status: 'cancelled', reason })
                    )
                  }
                />
              </>
            )}
          </Modal>
        )}
      </AnimatePresence>
    </div>
  );
}
