import { AnimatePresence } from 'framer-motion';
import OrderTicketCard from './OrderTicketCard';

const VARIANT_CLASSES = {
  warning: 'bg-warning',
  secondary: 'bg-secondary',
  plain: 'bg-background',
};

/**
 * A table's orders in this column, in the order they came in. Tables keep the position of their
 * oldest order, so the queue still reads first-come, first-served. Takeaway and counter orders
 * belong to different customers, so each one waits in the queue by itself.
 */
function groupByTable(orders) {
  const groups = [];
  const byTable = new Map();
  for (const order of orders) {
    if (order.orderType !== 'dine_in') {
      groups.push({ key: order.id, place: order.place, orders: [order] });
      continue;
    }
    const key = order.table || '—';
    if (!byTable.has(key)) {
      const group = { key: `table-${key}`, table: key, place: order.place, orders: [] };
      byTable.set(key, group);
      groups.push(group);
    }
    byTable.get(key).orders.push(order);
  }
  return groups;
}

export default function OrderColumn({
  column,
  orders,
  tableOrderCounts = {},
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
      className={`${bgClass} rounded-lg p-3 xl:p-4 flex flex-col gap-3 min-w-0`}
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

      <div className="w-full flex flex-col gap-4">
        {groupByTable(orders).map((group) => {
          const atTable = tableOrderCounts[group.table] || group.orders.length;
          return (
            <div
              key={group.key}
              role="group"
              aria-label={group.table ? `${group.place}: ${atTable} open orders` : `${group.place} order`}
              data-testid="kitchen-table-group"
              className="flex flex-col gap-2"
            >
              <div className="flex items-baseline justify-between gap-2 px-1">
                <h3 className="font-heading font-bold text-[13px] leading-[18px] tracking-[0.06em] uppercase text-text min-w-0 [overflow-wrap:anywhere]">
                  {group.place}
                </h3>
                {group.table && (
                  <span className="font-sans text-[11px] leading-[16px] text-muted">
                    {atTable === 1 ? '1 order' : `${atTable} orders`}
                    {atTable > group.orders.length ? ` · ${group.orders.length} here` : ''}
                  </span>
                )}
              </div>
              <AnimatePresence mode="popLayout" initial={false}>
                {group.orders.map((order) => (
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
            </div>
          );
        })}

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
