import { forwardRef } from 'react';
import { motion } from 'framer-motion';
import OrderNote from '../../../shared/components/OrderNote.jsx';
import { Ban, Printer } from 'lucide-react';

// forwardRef: the column's AnimatePresence (popLayout) measures exiting cards through a ref
const OrderTicketCard = forwardRef(function OrderTicketCard(
  { order, actionLabel, isReadyColumn, isDisabled, onAction, onReject, onPrint },
  ref
) {
  const readyText = order.orderType === 'dine_in' ? 'Waiter notified' : 'Ready for pickup';
  const orderedBy = order.participantLabel || order.customerName;
  const buttonText = isReadyColumn
    ? readyText
    : isDisabled
      ? 'Updating…'
      : actionLabel;

  const isButtonDisabled = isDisabled || isReadyColumn;

  return (
    <motion.article
      ref={ref}
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      aria-label={`Order ${order.orderNumber} for ${order.place}`}
      className="w-full min-w-0 bg-surface rounded-lg p-3 xl:p-4 flex flex-col gap-3"
    >
      {/* The columns are narrow on a tablet: the number gets a line of its own, the rest wraps */}
      <div className="flex flex-col gap-1.5">
        <div className="flex items-start justify-between gap-2">
          <h3 className="min-w-0 font-heading font-semibold text-[18px] leading-[24px] text-primary [overflow-wrap:anywhere]">
            <span className="whitespace-nowrap">#{order.orderNumber}</span> · {order.place}
          </h3>
          {onPrint && (
            <button
              type="button"
              onClick={onPrint}
              aria-label={`Print kitchen ticket for order ${order.orderNumber}`}
              title="Print ticket"
              className="-mt-1.5 -mr-1.5 shrink-0 w-9 h-9 flex items-center justify-center rounded-sm text-muted hover:text-primary hover:bg-background focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <Printer className="w-4 h-4" />
            </button>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
          <p className="min-w-0 font-sans font-normal text-[12px] leading-[18px] text-muted [overflow-wrap:anywhere]">
            {orderedBy ? (
              <span className="font-medium text-text">{orderedBy} · </span>
            ) : null}
            {order.timeLabel}
          </p>
          {order.paymentMethod && (
            <span className="px-2 py-0.5 rounded-sm bg-background font-sans text-[11px] leading-[16px] text-muted">
              {order.paymentMethod === 'razorpay'
                ? 'Paid · Online'
                : order.paymentStatus === 'Paid'
                  ? 'Paid'
                  : 'Pay at counter'}
            </span>
          )}
        </div>
      </div>

      {/* Before the dishes, so the cook reads it first */}
      <OrderNote tag={order.noteTag} text={order.noteText} prominent />

      <ul className="flex flex-col gap-1.5">
        {order.items.map((item) => (
          <li key={item.id} className="flex flex-col min-w-0 [overflow-wrap:anywhere]">
            <span className="font-sans font-normal text-[15px] leading-[22px] text-text">
              <span className="font-semibold whitespace-nowrap">{item.quantity} ×</span> {item.name}
            </span>
            {item.selectedAddOns?.length > 0 && (
              <span className="font-sans text-[12px] leading-[17px] text-muted pl-3">
                + {item.selectedAddOns.map((a) => a.label).join(', ')}
              </span>
            )}
            {item.specialInstructions && (
              <span className="mt-1 rounded-sm bg-warning px-2.5 py-1.5 font-sans font-semibold text-[15px] leading-[21px] text-text">
                Note: {item.specialInstructions}
              </span>
            )}
          </li>
        ))}
      </ul>

      <motion.button
        type="button"
        onClick={onAction}
        disabled={isButtonDisabled}
        whileHover={isButtonDisabled ? undefined : { scale: 1.01 }}
        whileTap={isButtonDisabled ? undefined : { scale: 0.98 }}
        transition={{ duration: 0.14 }}
        aria-label={
          isReadyColumn
            ? `${readyText}: order ${order.orderNumber}, ${order.place}`
            : `${actionLabel} for order ${order.orderNumber}, ${order.place}`
        }
        className={`w-full rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
          isReadyColumn
            ? 'bg-secondary text-primary cursor-default'
            : 'bg-primary text-surface disabled:opacity-65'
        }`}
      >
        {buttonText}
      </motion.button>
      {onReject && (
        <button
          type="button"
          onClick={onReject}
          disabled={isDisabled}
          className="-mt-1 self-center inline-flex items-center gap-1.5 px-2 py-1 rounded-sm font-sans text-[12px] font-semibold text-danger hover:bg-danger/10 disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-danger"
        >
          <Ban className="w-3.5 h-3.5" />
          Can’t make it · Reject
        </button>
      )}
    </motion.article>
  );
});

export default OrderTicketCard;
