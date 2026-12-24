import { AnimatePresence } from 'framer-motion';
import OrderTicketCard from './OrderTicketCard';

const VARIANT_CLASSES = {
  warning: 'bg-warning',
  secondary: 'bg-secondary',
  plain: 'bg-background',
};

export default function OrderColumn({
  column,
  orders,
  transitioningOrderId,
  onAdvanceOrder,
  onRejectOrder,
  onPrintOrder,
}) {
  const bgClass = VARIANT_CLASSES[column.variant] || VARIANT_CLASSES.plain;
  const isPlainColumn = column.variant === 'plain';

  return (
    <section
      aria-label={`${column.title} orders (${orders.length})`}
      className={`${bgClass} rounded-lg p-4 flex flex-col gap-3 min-w-0`}
    >
      <header className="w-full flex items-center justify-between gap-2 px-1">
        <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
          {column.title}
        </h2>

        {isPlainColumn ? (
          <span className="px-2.5 py-0.5 rounded-sm bg-secondary text-text font-sans font-normal text-[12px] leading-[18px]">
            {orders.length}
          </span>
        ) : (
          <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            {orders.length}
          </span>
        )}
      </header>

      <div className="w-full flex flex-col gap-3">
        <AnimatePresence mode="popLayout" initial={false}>
          {orders.map((order) => (
            <OrderTicketCard
              key={order.id}
              order={order}
              actionLabel={column.actionLabel}
              isReadyColumn={column.nextStatus === null}
              isDisabled={transitioningOrderId === order.id}
              onAction={() => {
                if (column.nextStatus) {
                  onAdvanceOrder(order.id, column.nextStatus);
                }
              }}
              onReject={column.nextStatus && onRejectOrder ? () => onRejectOrder(order) : undefined}
              onPrint={onPrintOrder ? () => onPrintOrder(order) : undefined}
            />
          ))}
        </AnimatePresence>

        {orders.length === 0 && (
          <div className="rounded-lg bg-surface/60 px-4 py-6 text-center">
            <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              No orders in {column.title.toLowerCase()}
            </p>
          </div>
        )}
      </div>
    </section>
  );
}
