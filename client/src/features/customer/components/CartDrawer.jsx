import { useNavigate } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Minus, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import MenuImage from '../../../shared/components/MenuImage.jsx';
import { formatPaise } from '../../../utils/currency.js';

export default function CartDrawer({
  isOpen,
  onClose,
  cartItems,
  totalItems,
  totalPaise,
  onIncrement,
  onDecrement,
  onRemove,
  onClear,
}) {
  const navigate = useNavigate();
  const { cafe, table } = useCustomerSession();
  const cafeUpper = (cafe?.name || 'CafeFlow').toUpperCase();
  const tableUpper = table?.number ? `TABLE ${table.number}` : 'TABLE';

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cart-drawer-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            onClick={onClose}
            className="fixed inset-0 bg-text/40 backdrop-blur-[1px]"
          />

          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 28, stiffness: 320 }}
            className="relative z-10 w-full max-w-[430px] bg-surface rounded-t-lg p-6 flex flex-col gap-4 max-h-[82dvh]"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-1">
                <span className="font-sans font-normal text-[12px] leading-[18px] text-primary">
                  {cafeUpper}  /  {tableUpper}
                </span>
                <h2
                  id="cart-drawer-title"
                  className="font-heading font-bold text-[20px] leading-[28px] text-text"
                >
                  Your cart ({totalItems})
                </h2>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label="Close cart"
                className="p-2 rounded-md bg-background text-text hover:bg-secondary transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {cartItems.length === 0 ? (
              <div className="py-8 flex flex-col items-center text-center gap-3">
                <div className="w-12 h-12 rounded-md bg-background flex items-center justify-center text-muted">
                  <ShoppingBag className="w-5 h-5" />
                </div>
                <div className="flex flex-col gap-1">
                  <p className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                    Your cart is empty
                  </p>
                  <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                    Add dishes or drinks from the menu to start your order.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onClose}
                  className="mt-1 bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px]"
                >
                  Browse menu
                </button>
              </div>
            ) : (
              <>
                <div className="flex-1 overflow-y-auto flex flex-col gap-3 pr-0.5">
                  <AnimatePresence initial={false}>
                    {cartItems.map(({ lineId, item, quantity, unitPricePaise, addOnObjects, specialInstructions }) => (
                      <motion.div
                        key={lineId}
                        layout
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                        transition={{ duration: 0.18 }}
                        className="bg-background rounded-lg p-3 flex items-center gap-3"
                      >
                        <MenuImage
                          src={item.image}
                          alt={item.name}
                          className="w-14 h-14 rounded-md object-cover shrink-0"
                        />

                        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                          <h3 className="font-heading font-semibold text-[14px] leading-[20px] text-text truncate">
                            {item.name}
                          </h3>
                          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                            {formatPaise(unitPricePaise)} each
                          </p>
                          {(addOnObjects?.length > 0 || specialInstructions) && (
                            <p className="font-sans font-normal text-[11px] leading-[16px] text-primary truncate">
                              {[
                                ...(addOnObjects || []).map((a) => `+ ${a.label}`),
                                specialInstructions ? `Note: ${specialInstructions}` : '',
                              ]
                                .filter(Boolean)
                                .join(' · ')}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="flex items-center bg-surface rounded-sm border border-border">
                            <button
                              type="button"
                              onClick={() => onDecrement(lineId)}
                              aria-label={`Decrease ${item.name} quantity`}
                              className="p-2 text-primary hover:bg-secondary/50 rounded-l-sm transition-colors"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-2 font-sans font-semibold text-[13px] leading-[18px] text-text min-w-[24px] text-center">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => onIncrement(lineId)}
                              aria-label={`Increase ${item.name} quantity`}
                              className="p-2 text-primary hover:bg-secondary/50 rounded-r-sm transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => onRemove(lineId)}
                            aria-label={`Remove ${item.name}`}
                            className="p-2 text-muted hover:text-text transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>

                <div className="pt-3 border-t border-border flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <span className="font-sans font-normal text-[14px] leading-[22px] text-muted">
                      Subtotal
                    </span>
                    <span className="font-heading font-bold text-[20px] leading-[28px] text-text">
                      {formatPaise(totalPaise)}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onClear}
                      className="px-4 py-3 rounded-md bg-background font-sans font-semibold text-[14px] leading-[20px] text-primary hover:bg-secondary transition-colors"
                    >
                      Clear
                    </button>
                    <motion.button
                      type="button"
                      whileHover={{ scale: 1.01 }}
                      whileTap={{ scale: 0.98 }}
                      onClick={() => {
                        onClose();
                        navigate('/customer/checkout');
                      }}
                      className="flex-1 bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px]"
                    >
                      Proceed to checkout
                    </motion.button>
                  </div>
                </div>
              </>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
