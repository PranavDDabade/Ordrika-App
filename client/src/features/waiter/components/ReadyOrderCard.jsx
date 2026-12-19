import { motion } from 'framer-motion';

export default function ReadyOrderCard({
  order,
  index,
  isServing = false,
  onMarkServed,
}) {
  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.96, y: -6 }}
      transition={{ duration: 0.2, delay: Math.min(index, 6) * 0.04 }}
      aria-label={`Ready order ${order.orderNumber} for Table ${order.table}`}
      className="w-full bg-surface rounded-lg p-5 flex flex-col gap-3"
    >
      <div className="w-full flex items-center justify-between gap-2">
        <h2 className="font-heading font-bold text-[20px] leading-[28px] text-text">
          Table {order.table}
        </h2>
        <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap">
          #{order.orderNumber}
        </span>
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

      <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
        {order.readyLabel}
      </p>

      <motion.button
        type="button"
        disabled={isServing}
        onClick={() => onMarkServed(order.orderNumber)}
        whileHover={isServing ? undefined : { scale: 1.01 }}
        whileTap={isServing ? undefined : { scale: 0.97 }}
        transition={{ duration: 0.14 }}
        aria-label={`Mark order ${order.orderNumber} for Table ${order.table} as served`}
        className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center disabled:opacity-65 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-surface"
      >
        {isServing ? 'Marking served…' : 'Mark as served'}
      </motion.button>
    </motion.article>
  );
}
