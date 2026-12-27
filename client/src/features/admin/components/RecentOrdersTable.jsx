import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { formatOrderStatusLabel } from '../../../services/adminService.js';
import { formatPaise } from '../../../utils/currency.js';
import { ORDER_TYPE_NAMES } from '../../../utils/orderDisplay.js';

export default function RecentOrdersTable({ orders = [], showViewAll = true }) {
  return (
    <motion.section
      aria-label="Recent orders"
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, delay: 0.22 }}
      className="w-full bg-surface rounded-lg overflow-hidden"
    >
      <div className="w-full p-5 flex items-start justify-between gap-4">
        <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
          Recent orders
        </h2>
        {showViewAll && (
          <Link
            to="/admin/orders"
            className="font-sans font-normal text-[12px] leading-[18px] text-primary hover:underline whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
          >
            View all
          </Link>
        )}
      </div>

      <div className="w-full overflow-x-auto">
        <div className="min-w-[600px]">
          <div className="bg-background p-3 grid grid-cols-5 gap-4">
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Order
            </span>
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Table / type
            </span>
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Items
            </span>
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Total
            </span>
            <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Status
            </span>
          </div>

          {orders.length === 0 ? (
            <div className="p-6 text-center font-sans text-[13px] text-muted">
              No orders placed in this cafe yet.
            </div>
          ) : (
            orders.map((order) => {
              const itemCount = (order.items || []).reduce(
                (sum, i) => sum + (i.quantity || 0),
                0
              );
              return (
                <div
                  key={order.id || order.orderNumber}
                  className="p-4 grid grid-cols-5 gap-4 border-b border-border last:border-b-0 font-sans font-normal text-[14px] leading-[22px] text-text hover:bg-background/40 transition-colors"
                >
                  <span>#{order.orderNumber}</span>
                  <span>{ORDER_TYPE_NAMES[order.orderType] || order.tableNumber}</span>
                  <span>
                    {itemCount} {itemCount === 1 ? 'item' : 'items'}
                  </span>
                  <span>{formatPaise(order.totalPaise)}</span>
                  <span>{formatOrderStatusLabel(order.status)}</span>
                </div>
              );
            })
          )}
        </div>
      </div>
    </motion.section>
  );
}
