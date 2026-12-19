import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import DeviceStatusBar from '../../../shared/components/DeviceStatusBar';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { formatPaise, formatTaxRateLabel } from '../../../utils/currency.js';
import { useCustomerCart } from '../data/CustomerCartContext';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';

function CartContent() {
  const navigate = useNavigate();
  const { table } = useCustomerSession();
  const {
    cartItems,
    totalItems,
    subtotalPaise,
    taxRateBps,
    taxPaise,
    totalPaise,
    hasUnavailableItems,
    cartReviewNotice,
    incrementLine,
    decrementLine,
    removeLine,
    clearCart,
    dismissCartReviewNotice,
  } = useCustomerCart();

  const itemWord = totalItems === 1 ? 'item' : 'items';
  const tableUpper = table?.number ? `TABLE ${table.number}` : 'TABLE';
  const tableLabel = table?.label || (table?.number ? `Table ${table.number}` : 'Your table');

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <DeviceStatusBar />

        <header className="w-full px-6 pt-3 pb-4 flex flex-col items-start gap-2 shrink-0">
          <div className="flex items-center gap-2 font-sans font-normal text-[12px] leading-[18px] text-text whitespace-pre">
            <Link
              to="/customer/menu"
              className="hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            >
              Back to menu
            </Link>
            <span className="text-muted">/</span>
            <span className="text-primary">{tableUpper}</span>
          </div>

          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            Your cart
          </h1>

          <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-normal text-[12px] leading-[18px]">
            {tableLabel} · {totalItems} {itemWord}
          </span>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col gap-3">
          {cartReviewNotice && (
            <div className="w-full rounded-md bg-warning p-3 flex items-start justify-between gap-2 font-sans text-[12px] leading-[18px] text-text">
              <span>{cartReviewNotice}</span>
              <button
                type="button"
                onClick={dismissCartReviewNotice}
                className="font-semibold text-primary shrink-0"
              >
                OK
              </button>
            </div>
          )}

          {cartItems.length === 0 ? (
            <motion.section
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              aria-label="Empty cart"
              className="w-full bg-surface rounded-lg p-6 flex flex-col items-start gap-3"
            >
              <div className="w-11 h-11 rounded-md bg-background flex items-center justify-center text-muted">
                <ShoppingBag className="w-5 h-5" />
              </div>
              <div className="flex flex-col gap-1">
                <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                  Your cart is empty
                </h2>
                <p className="font-sans font-normal text-[13px] leading-[20px] text-muted">
                  Add dishes or drinks from the menu to start your order.
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigate('/customer/menu')}
                className="bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px]"
              >
                Browse the menu
              </button>
            </motion.section>
          ) : (
            <>
              <div className="w-full flex flex-col gap-2.5">
                <AnimatePresence initial={false}>
                  {cartItems.map(
                    ({
                      lineId,
                      item,
                      quantity,
                      unitPricePaise,
                      addOnObjects,
                      specialInstructions,
                      isAvailable,
                    }) => (
                      <motion.article
                        key={lineId}
                        layout
                        initial={{ opacity: 0, y: 8 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                        transition={{ duration: 0.18 }}
                        className={`w-full bg-surface rounded-lg p-3 flex items-center gap-3 ${
                          !isAvailable ? 'ring-1 ring-danger/40' : ''
                        }`}
                      >
                        <Link
                          to={`/customer/menu/${item.id}`}
                          className="shrink-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                        >
                          <img
                            src={item.image}
                            alt={item.name}
                            className="w-[72px] h-[72px] rounded-md object-cover block"
                          />
                        </Link>

                        <div className="flex-1 min-w-0 flex flex-col gap-0.5">
                          <Link
                            to={`/customer/menu/${item.id}`}
                            className="font-heading font-semibold text-[15px] leading-[22px] text-text hover:text-primary truncate"
                          >
                            {item.name}
                          </Link>
                          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                            {formatPaise(unitPricePaise)} each
                          </p>
                          {!isAvailable && (
                            <p className="font-sans font-semibold text-[11px] leading-[16px] text-danger">
                              Sold out — remove before checkout
                            </p>
                          )}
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

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="flex items-center bg-background rounded-sm">
                            <button
                              type="button"
                              onClick={() => decrementLine(lineId)}
                              aria-label={`Decrease ${item.name} quantity`}
                              className="p-2 text-primary hover:bg-secondary/60 rounded-l-sm transition-colors"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="px-1.5 font-sans font-semibold text-[13px] leading-[18px] text-text min-w-[22px] text-center">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => incrementLine(lineId)}
                              aria-label={`Increase ${item.name} quantity`}
                              className="p-2 text-primary hover:bg-secondary/60 rounded-r-sm transition-colors"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => removeLine(lineId)}
                            aria-label={`Remove ${item.name}`}
                            className="p-1.5 text-muted hover:text-text transition-colors"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </motion.article>
                    )
                  )}
                </AnimatePresence>
              </div>

              <div className="flex items-center justify-between px-1">
                <Link
                  to="/customer/menu"
                  className="font-sans font-semibold text-[12px] leading-[18px] text-primary hover:underline"
                >
                  + Add more items
                </Link>
                <button
                  type="button"
                  onClick={clearCart}
                  className="font-sans font-normal text-[12px] leading-[18px] text-muted hover:text-text transition-colors"
                >
                  Clear cart
                </button>
              </div>

              <section
                aria-label="Order summary"
                className="w-full bg-surface rounded-lg p-4 flex flex-col gap-2"
              >
                <div className="flex items-center justify-between font-sans font-normal text-[13px] leading-[18px] text-muted">
                  <span>Subtotal</span>
                  <span className="text-text">{formatPaise(subtotalPaise)}</span>
                </div>
                <div className="flex items-center justify-between font-sans font-normal text-[13px] leading-[18px] text-muted">
                  <span>
                    {taxRateBps > 0 ? `Estimated tax (${formatTaxRateLabel(taxRateBps)})` : 'Tax (0%)'}
                  </span>
                  <span className="text-text">{formatPaise(taxPaise)}</span>
                </div>
                <div className="pt-2 border-t border-border flex items-center justify-between">
                  <span className="font-heading font-semibold text-[15px] leading-[22px] text-text">
                    Total
                  </span>
                  <span className="font-heading font-bold text-[16px] leading-[24px] text-text">
                    {formatPaise(totalPaise)}
                  </span>
                </div>
              </section>
            </>
          )}
        </main>

        <footer className="sticky bottom-0 z-20 w-full bg-surface p-6 flex flex-col gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            {totalItems} {itemWord} · {tableLabel}
          </p>

          <motion.button
            type="button"
            disabled={cartItems.length === 0 || hasUnavailableItems}
            onClick={() => navigate('/customer/checkout')}
            whileHover={{ scale: cartItems.length === 0 || hasUnavailableItems ? 1 : 1.01 }}
            whileTap={{ scale: cartItems.length === 0 || hasUnavailableItems ? 1 : 0.98 }}
            transition={{ duration: 0.14 }}
            className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] flex items-center justify-center gap-12 min-[375px]:gap-[88px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <span>Proceed to checkout</span>
            <span>{formatPaise(totalPaise)}</span>
          </motion.button>
        </footer>
      </div>
    </div>
  );
}

export default function CustomerCartPage() {
  return (
    <CustomerQrGuard>
      <CartContent />
    </CustomerQrGuard>
  );
}
