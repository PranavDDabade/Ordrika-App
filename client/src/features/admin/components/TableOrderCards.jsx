import { AnimatePresence, motion } from 'framer-motion';
import { BellRing, CheckCircle2, ChefHat, Clock3, ShoppingBag, UtensilsCrossed } from 'lucide-react';
import { formatPaise } from '../../../utils/currency.js';
import { formatOrderStatusLabel } from '../../../services/adminService.js';
import { ORDER_TYPE_NAMES, describeOrderPlace } from '../../../utils/orderDisplay.js';

// The most urgent status at a table decides how its card is highlighted
const URGENCY = ['ready', 'new', 'accepted', 'preparing', 'served'];
const STATUS_STYLE = {
  new: 'bg-warning text-text',
  accepted: 'bg-secondary text-primary',
  preparing: 'bg-secondary text-primary',
  ready: 'bg-primary text-surface',
  served: 'bg-background text-muted',
};
const CARD_RING = {
  ready: 'ring-2 ring-primary',
  new: 'ring-2 ring-warning',
};
const HEADLINE = {
  ready: { Icon: BellRing, text: 'Food ready to serve' },
  new: { Icon: Clock3, text: 'New order waiting' },
  accepted: { Icon: ChefHat, text: 'In the kitchen' },
  preparing: { Icon: ChefHat, text: 'In the kitchen' },
  served: { Icon: UtensilsCrossed, text: 'Eating' },
};

function shortTime(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

function minutesAgo(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const min = Math.max(0, Math.round((Date.now() - d.getTime()) / 60000));
  return min < 1 ? 'just now' : min < 60 ? `${min} min` : `${Math.floor(min / 60)} h ${min % 60} min`;
}

const tableSort = (a, b) =>
  String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' });

/** Groups open orders into one card per table, and one each for takeaway and counter orders. */
export function groupOrdersByTable(orders) {
  const groups = new Map();
  for (const order of orders) {
    const key = describeOrderPlace(order);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(order);
  }
  return [...groups.entries()]
    .map(([place, list]) => {
      const sorted = [...list].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
      const top = URGENCY.find((status) => sorted.some((o) => o.status === status)) || 'served';
      const unpaidPaise = sorted
        .filter((o) => o.paymentStatus !== 'Paid')
        .reduce((sum, o) => sum + (o.totalPaise || 0), 0);
      return {
        place,
        // Empty for orders without a table
        tableNumber: ORDER_TYPE_NAMES[sorted[0].orderType] ? '' : sorted[0].tableNumber || '—',
        orders: sorted,
        top,
        totalPaise: sorted.reduce((sum, o) => sum + (o.totalPaise || 0), 0),
        unpaidPaise,
        since: sorted[0]?.createdAt,
      };
    })
    .sort((a, b) => URGENCY.indexOf(a.top) - URGENCY.indexOf(b.top) || tableSort(a.place, b.place));
}

export default function TableOrderCards({ orders, busyOrderNumber, onComplete, onView, isLoading }) {
  const tables = groupOrdersByTable(orders);

  if (isLoading && orders.length === 0) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 p-5" aria-hidden="true">
        {[0, 1, 2].map((n) => (
          <div key={n} className="h-44 rounded-lg skeleton" />
        ))}
      </div>
    );
  }
  if (tables.length === 0) {
    return (
      <div className="p-10 flex flex-col items-center gap-2 text-center">
        <CheckCircle2 className="w-8 h-8 text-primary" />
        <p className="font-sans font-semibold text-[14px] text-text">No active orders right now</p>
        <p className="font-sans text-[13px] text-muted">New orders appear here as table cards.</p>
      </div>
    );
  }

  return (
    <motion.div layout className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 items-start p-5" aria-label="Active orders by table">
      <AnimatePresence initial={false}>
        {tables.map((table) => {
          const { Icon, text } = HEADLINE[table.top];
          return (
            <motion.article
              key={table.place}
              layout
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.2 }}
              aria-label={`${table.place}, ${table.orders.length} active orders`}
              className={`bg-background rounded-lg p-4 flex flex-col gap-3 ${CARD_RING[table.top] || ''}`}
            >
              <header className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-3">
                  <span className="w-11 h-11 rounded-md bg-primary text-surface flex items-center justify-center font-heading font-bold text-[16px] tabular">
                    {table.tableNumber || <ShoppingBag className="w-5 h-5" aria-hidden="true" />}
                  </span>
                  <div className="flex flex-col">
                    <span className="font-heading font-semibold text-[15px] text-text">
                      {table.place}
                    </span>
                    <span className="font-sans text-[12px] text-muted flex items-center gap-1">
                      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
                      {table.tableNumber
                        ? `${text} · seated ${minutesAgo(table.since)}`
                        : `${table.top === 'ready' ? 'Ready to hand over' : table.top === 'served' ? 'Served' : text} · oldest ${minutesAgo(table.since)}`}
                    </span>
                  </div>
                </div>
                <div className="text-right">
                  <p className="font-heading font-semibold text-[15px] text-text tabular">
                    {formatPaise(table.totalPaise)}
                  </p>
                  <p className={`font-sans text-[11px] ${table.unpaidPaise > 0 ? 'text-danger' : 'text-success'}`}>
                    {table.unpaidPaise > 0 ? `${formatPaise(table.unpaidPaise)} unpaid` : 'All paid'}
                  </p>
                </div>
              </header>

              <ul className="flex flex-col gap-2">
                {table.orders.map((order) => {
                  const busy = busyOrderNumber === order.orderNumber;
                  const items = (order.items || [])
                    .map((it) => `${it.quantity}× ${it.name}`)
                    .join(', ');
                  return (
                    <li key={order.id} className="bg-surface rounded-md p-3 flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-sans font-semibold text-[13px] text-text tabular">
                          #{order.orderNumber}
                          <span className="font-normal text-muted"> · {shortTime(order.createdAt)}</span>
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full font-sans font-semibold text-[11px] ${STATUS_STYLE[order.status] || 'bg-background text-muted'}`}
                        >
                          {formatOrderStatusLabel(order.status)}
                        </span>
                      </div>
                      <p className="font-sans text-[12px] leading-[17px] text-text line-clamp-2">{items}</p>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-sans text-[11px] text-muted">
                          {formatPaise(order.totalPaise)} ·{' '}
                          {order.paymentMethod === 'razorpay' ? 'Online' : 'Counter'} · {order.paymentStatus}
                        </span>
                        <span className="flex items-center gap-3">
                          {order.status === 'served' && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => onComplete(order)}
                              className="font-sans font-semibold text-[12px] text-primary hover:underline disabled:opacity-50"
                            >
                              {busy ? 'Saving…' : 'Complete'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onView(order)}
                            className="font-sans text-[12px] text-text hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
                          >
                            View
                          </button>
                        </span>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </motion.article>
          );
        })}
      </AnimatePresence>
    </motion.div>
  );
}
