import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, Plus, ShoppingBag, Trash2, X } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { formatPaise, formatTaxRateLabel } from '../../../utils/currency.js';
import MenuImage from '../../../shared/components/MenuImage.jsx';
import { useCustomerCart } from '../data/CustomerCartContext';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import CustomerShell from '../components/CustomerShell.jsx';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import QuantityStepper from '../components/QuantityStepper.jsx';
import DietMark from '../components/DietMark.jsx';
import { listItem } from '../components/motion.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

function CartContent() {
  const navigate = useNavigate();
  const { table, openOrderSessions } = useCustomerSession();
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

  const t = useT();
  const itemsText = totalItems === 1 ? t('common.item') : t('common.items', { n: totalItems });
  const tableLabel = table?.number ? t('common.table', { n: table.number }) : '';
  const isEmpty = cartItems.length === 0;
  const blocked = isEmpty || hasUnavailableItems;

  const footer = !isEmpty ? (
    <motion.button
      type="button"
      disabled={blocked}
      onClick={() => navigate('/customer/checkout')}
      whileTap={{ scale: blocked ? 1 : 0.98 }}
      className="group w-full h-14 rounded-full bg-primary text-surface shadow-lift px-6 flex items-center justify-between font-sans font-semibold text-[15px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
    >
      <span className="inline-flex items-center gap-2">
        {t('cart.checkout')}
        <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
      </span>
      <span className="tabular">{formatPaise(totalPaise)}</span>
    </motion.button>
  ) : null;

  return (
    <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel={t('common.menu')} />} footer={footer}>
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-display font-semibold text-[32px] leading-[38px] tracking-[-0.03em] text-text">{t('cart.title')}</h1>
          <p className="font-sans text-[13px] text-muted">
            {[tableLabel, itemsText].filter(Boolean).join(' · ')}
          </p>
        </div>
        {!isEmpty && (
          <button
            type="button"
            onClick={clearCart}
            className="mb-1 inline-flex items-center gap-1 px-3 py-1.5 rounded-full font-sans text-[12px] font-medium text-muted hover:bg-secondary hover:text-text transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
            {t('cart.clear')}
          </button>
        )}
      </div>

      {openOrderSessions.length > 0 && !isEmpty && (
        <p className="rounded-lg bg-secondary px-4 py-3 font-sans text-[13px] leading-[19px] text-primary">
          {t('cart.newRound')}
        </p>
      )}

      <AnimatePresence>
        {cartReviewNotice && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="overflow-hidden"
          >
            <div className="rounded-lg bg-warning px-4 py-3 flex items-start gap-2 font-sans text-[13px] leading-[19px] text-text">
              <span className="flex-1">{cartReviewNotice}</span>
              <button type="button" onClick={dismissCartReviewNotice} aria-label={t('common.dismiss')} className="text-muted hover:text-text">
                <X className="w-4 h-4" />
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {isEmpty ? (
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          aria-label={t('aria.emptyCart')}
          className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-12"
        >
          <motion.div
            initial={{ rotate: -12, scale: 0.7 }}
            animate={{ rotate: 0, scale: 1 }}
            transition={{ type: 'spring', stiffness: 260, damping: 14 }}
            className="w-20 h-20 rounded-full bg-secondary text-primary flex items-center justify-center"
          >
            <ShoppingBag className="w-9 h-9" strokeWidth={1.6} />
          </motion.div>
          <h2 className="font-display font-semibold text-[22px] text-text">{t('cart.empty')}</h2>
          <p className="font-sans text-[14px] text-muted max-w-[260px]">
            {t('cart.emptyHint')}
          </p>
          <button
            type="button"
            onClick={() => navigate('/customer/menu')}
            className="mt-2 h-12 px-6 rounded-full bg-primary text-surface font-sans font-semibold text-[14px]"
          >
            {t('common.browseMenu')}
          </button>
        </motion.section>
      ) : (
        <>
          <motion.ul layout className="w-full flex flex-col gap-3">
            <AnimatePresence initial={false}>
              {cartItems.map(({ lineId, item, quantity, unitPricePaise, lineTotalPaise, addOnObjects, specialInstructions, isAvailable }) => (
                <motion.li
                  key={lineId}
                  layout
                  variants={listItem}
                  initial="initial"
                  animate="animate"
                  exit={{ opacity: 0, x: -40, transition: { duration: 0.2 } }}
                  className={`w-full bg-surface rounded-[24px] p-3.5 flex gap-3.5 shadow-card ${!isAvailable ? 'ring-1 ring-danger/40' : ''}`}
                >
                  <Link to={`/customer/menu/${item.id}`} className="shrink-0 w-[80px] h-[80px] p-1.5 rounded-full bg-surface ring-1 ring-border shadow-card">
                    <MenuImage src={item.image} alt="" className={`w-full h-full rounded-full object-cover ${!isAvailable ? 'grayscale' : ''}`} />
                  </Link>
                  <div className="flex-1 min-w-0 flex flex-col gap-1">
                    <div className="flex items-start gap-1.5">
                      <DietMark type={item.dietType} size={12} className="mt-[4px]" />
                      <Link to={`/customer/menu/${item.id}`} className="font-sans font-semibold text-[14px] leading-[20px] text-text hover:text-primary line-clamp-2">
                        {item.name}
                      </Link>
                    </div>
                    {(addOnObjects?.length > 0 || specialInstructions) && (
                      <p className="font-sans text-[12px] leading-[17px] text-muted line-clamp-2">
                        {[...(addOnObjects || []).map((a) => `+ ${a.label}`), specialInstructions ? `“${specialInstructions}”` : '']
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {!isAvailable && (
                      <p className="font-sans font-semibold text-[12px] text-danger">{t('cart.soldOutRemove')}</p>
                    )}
                    <div className="mt-auto flex items-center justify-between gap-2 pt-1">
                      <div className="flex flex-col">
                        <span className="font-sans font-semibold text-[14px] text-text tabular">{formatPaise(lineTotalPaise)}</span>
                        {quantity > 1 && (
                          <span className="font-sans text-[11px] text-muted tabular">{t('common.each', { price: formatPaise(unitPricePaise) })}</span>
                        )}
                      </div>
                      {isAvailable ? (
                        <QuantityStepper
                          tone="soft"
                          value={quantity}
                          label={item.name}
                          onIncrement={() => incrementLine(lineId)}
                          onDecrement={() => decrementLine(lineId)}
                        />
                      ) : (
                        <button
                          type="button"
                          onClick={() => removeLine(lineId)}
                          className="h-8 px-3 rounded-full bg-warning text-danger font-sans font-semibold text-[12px] inline-flex items-center gap-1"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {t('common.remove')}
                        </button>
                      )}
                    </div>
                  </div>
                </motion.li>
              ))}
            </AnimatePresence>
          </motion.ul>

          <Link
            to="/customer/menu"
            className="self-start inline-flex items-center gap-1.5 px-4 py-2 rounded-full border border-dashed border-mocha/60 font-sans font-semibold text-[13px] text-mocha-deep hover:bg-secondary transition-colors"
          >
            <Plus className="w-4 h-4" />
            {t('cart.addMore')}
          </Link>

          <motion.section layout aria-label={t('aria.billSummary')} className="w-full bg-surface rounded-[24px] p-5 flex flex-col gap-2 shadow-card">
            <div className="flex items-center justify-between font-sans text-[13px] text-muted">
              <span>{t('bill.itemTotal')}</span>
              <span className="text-text tabular">{formatPaise(subtotalPaise)}</span>
            </div>
            <div className="flex items-center justify-between font-sans text-[13px] text-muted">
              <span>{taxRateBps > 0 ? t('bill.taxesRate', { rate: formatTaxRateLabel(taxRateBps) }) : t('bill.taxes')}</span>
              <span className="text-text tabular">{formatPaise(taxPaise)}</span>
            </div>
            <div className="mt-1 pt-3 border-t border-dashed border-border flex items-center justify-between">
              <span className="font-sans font-semibold text-[15px] text-text">{t('bill.toPay')}</span>
              <span className="font-display font-semibold text-[22px] tracking-[-0.02em] text-text tabular">{formatPaise(totalPaise)}</span>
            </div>
          </motion.section>
        </>
      )}
    </CustomerShell>
  );
}

export default function CustomerCartPage() {
  return (
    <CustomerQrGuard>
      <CartContent />
    </CustomerQrGuard>
  );
}
