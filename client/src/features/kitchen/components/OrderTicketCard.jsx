import { motion } from 'framer-motion';

export default function OrderTicketCard({
  order,
  actionLabel,
  isReadyColumn,
  isDisabled,
  onAction,
}) {
  const buttonText = isReadyColumn
    ? 'Waiter notified'
    : isDisabled
      ? 'Updating…'
      : actionLabel;

  const isButtonDisabled = isDisabled || isReadyColumn;

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      aria-label={`Order ${order.orderNumber} for Table ${order.table}`}
      className="w-full bg-surface rounded-lg p-4 flex flex-col gap-3"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-0.5 min-w-0">
          <h3 className="font-heading font-semibold text-[16px] leading-[24px] text-primary">
            #{order.orderNumber} · Table {order.table}
          </h3>
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            {order.timeLabel}
          </p>
        </div>

        {order.paymentMethod && (
          <span className="px-2 py-0.5 rounded-sm bg-background font-sans text-[11px] leading-[16px] text-muted shrink-0">
            {order.paymentMethod === 'razorpay'
              ? `Paid · Online`
              : 'Pay at counter'}
          </span>
        )}
      </div>

      <ul className="flex flex-col gap-1">
        {order.items.map((item) => (
          <li key={item.id} className="flex flex-col">
            <span className="font-sans font-normal text-[14px] leading-[22px] text-text">
              {item.quantity} × {item.name}
            </span>
            {item.selectedAddOns?.length > 0 && (
              <span className="font-sans text-[12px] leading-[17px] text-muted pl-3">
                + {item.selectedAddOns.map((a) => a.label).join(', ')}
              </span>
            )}
            {item.specialInstructions && (
              <span className="font-sans text-[12px] leading-[17px] text-danger pl-3">
                Note: {item.specialInstructions}
              </span>
            )}
          </li>
        ))}
      </ul>

      {order.noteText && (
        <p className="font-sans font-normal text-[12px] leading-[18px] text-danger">
          {order.noteTag && <span className="font-semibold uppercase mr-1.5">{order.noteTag}</span>}
          <span>{order.noteText}</span>
        </p>
      )}

      <motion.button
        type="button"
        onClick={onAction}
        disabled={isButtonDisabled}
        whileHover={isButtonDisabled ? undefined : { scale: 1.01 }}
        whileTap={isButtonDisabled ? undefined : { scale: 0.98 }}
        transition={{ duration: 0.14 }}
        aria-label={
          isReadyColumn
            ? `Waiter notified for order ${order.orderNumber}, table ${order.table}`
            : `${actionLabel} for order ${order.orderNumber}, table ${order.table}`
        }
        className={`w-full rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface ${
          isReadyColumn
            ? 'bg-secondary text-primary cursor-default'
            : 'bg-primary text-surface disabled:opacity-65'
        }`}
      >
        {buttonText}
      </motion.button>
    </motion.article>
  );
}
