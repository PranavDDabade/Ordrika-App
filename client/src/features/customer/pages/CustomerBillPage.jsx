import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { BellRing, Check, Receipt, RefreshCw } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { getTableBill } from '../../../services/customerService.js';
import { formatPaise } from '../../../utils/currency.js';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import CustomerShell from '../components/CustomerShell.jsx';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import { EASE_OUT, listContainer, listItem } from '../components/motion.js';
import { useT } from '../../../i18n/I18nProvider.jsx';


const BILL_BUTTON_KEYS = {
  idle: 'billPage.bring',
  submitting: 'billPage.calling',
  pending: 'billPage.bringing',
  acknowledged: 'billPage.onTheWay',
};

function BillContent() {
  const {
    qrCredentials,
    table,
    openOrderSessions,
    socketConnectionState,
    assistanceByType,
    assistanceNotice,
    requestAssistance,
  } = useCustomerSession();

  const t = useT();
  const [bill, setBill] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const loadBill = useCallback(async () => {
    if (!qrCredentials?.cafeSlug || !qrCredentials?.qrToken) return;
    setLoading(true);
    try {
      setBill(await getTableBill(qrCredentials));
      setError('');
    } catch (err) {
      setError(err?.message || t('billPage.loadError'));
    } finally {
      setLoading(false);
    }
  }, [qrCredentials]);

  // Reload when this phone's orders change status (e.g. one gets cancelled or served)
  const ordersKey = openOrderSessions
    .map((s) => `${s.orderNumber}:${s.order?.status}:${s.order?.paymentStatus}`)
    .join('|');
  useEffect(() => {
    loadBill();
  }, [loadBill, ordersKey]);

  // Other guests at the table may order too; their orders only show up on a refresh
  useEffect(() => {
    const timer = window.setInterval(loadBill, socketConnectionState === 'connected' ? 30000 : 15000);
    return () => window.clearInterval(timer);
  }, [loadBill, socketConnectionState]);

  const billState = assistanceByType?.bill || 'idle';
  const orders = bill?.orders || [];
  const tableLabel = table?.number ? t('common.table', { n: table.number }) : t('checkout.yourTable');

  const footer =
    orders.length > 0 ? (
      <div className="flex flex-col gap-2">
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          disabled={billState === 'submitting' || billState === 'pending'}
          onClick={() => requestAssistance('bill')}
          className="w-full h-14 rounded-full bg-primary text-surface shadow-lift px-6 flex items-center justify-center gap-2 font-sans font-semibold text-[15px] disabled:opacity-70 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
        >
          {billState === 'pending' || billState === 'acknowledged' ? (
            <Check className="w-4 h-4" />
          ) : (
            <BellRing className="w-4 h-4" />
          )}
          {t(BILL_BUTTON_KEYS[billState] || BILL_BUTTON_KEYS.idle)}
        </motion.button>
        <p className="text-center font-sans text-[11px] leading-[16px] text-muted">
          {t('billPage.orCounter', { table: tableLabel })}
        </p>
      </div>
    ) : null;

  return (
    <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel={t('common.menu')} />} footer={footer}>
      <div className="flex items-end justify-between gap-3">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-display font-semibold text-[30px] leading-[36px] text-text">{t('billPage.title')}</h1>
          <p className="font-sans text-[13px] text-muted">
            {t('billPage.subtitle', { table: tableLabel })}
          </p>
        </div>
        <button
          type="button"
          onClick={loadBill}
          aria-label={t('billPage.refresh')}
          className="w-10 h-10 shrink-0 rounded-full bg-surface text-primary shadow-card flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <AnimatePresence>
        {error && (
          <motion.p
            role="alert"
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
            className="rounded-lg bg-warning px-4 py-3 font-sans text-[13px] leading-[19px] text-text"
          >
            {error}
          </motion.p>
        )}
        {assistanceNotice && billState !== 'idle' && (
          <motion.p
            key={assistanceNotice}
            role="status"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            className="rounded-lg bg-secondary px-4 py-3 font-sans text-[13px] text-primary"
          >
            {assistanceNotice}
          </motion.p>
        )}
      </AnimatePresence>

      {loading && !bill ? (
        <div className="flex flex-col gap-3" aria-hidden="true">
          {[0, 1].map((n) => (
            <div key={n} className="w-full bg-surface rounded-lg p-4 flex flex-col gap-2 shadow-card">
              <div className="h-4 w-1/3 rounded-sm skeleton" />
              <div className="h-3 w-full rounded-sm skeleton" />
              <div className="h-3 w-2/3 rounded-sm skeleton" />
            </div>
          ))}
        </div>
      ) : orders.length === 0 ? (
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-12">
          <div className="w-20 h-20 rounded-full bg-secondary flex items-center justify-center">
            <Receipt className="w-8 h-8 text-primary" strokeWidth={1.6} />
          </div>
          <h2 className="font-display font-semibold text-[22px] text-text">{t('billPage.emptyTitle')}</h2>
          <p className="font-sans text-[14px] text-muted max-w-[260px]">
            {t('billPage.emptyBody')}
          </p>
          <Link
            to="/customer/menu"
            className="mt-2 h-12 px-6 inline-flex items-center rounded-full bg-primary text-surface font-sans font-semibold text-[14px]"
          >
            {t('common.browseMenu')}
          </Link>
        </div>
      ) : (
        <>
          <motion.ul
            variants={listContainer}
            initial="initial"
            animate="animate"
            className="flex flex-col gap-3"
            aria-label={t('billPage.ordersAria')}
          >
            {orders.map((order) => (
              <motion.li
                key={order.orderNumber}
                variants={listItem}
                className="w-full bg-surface rounded-lg p-4 flex flex-col gap-2.5 shadow-card"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-sans font-semibold text-[14px] text-text tabular">
                    {t('common.order', { n: order.orderNumber })}
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-secondary font-sans font-semibold text-[11px] text-primary">
                    {t(`stage.${order.status}`)}
                  </span>
                </div>
                <ul className="flex flex-col gap-1.5">
                  {order.items.map((item, idx) => (
                    <li
                      key={`${order.orderNumber}-${idx}`}
                      className="flex items-start justify-between gap-3 font-sans text-[13px] leading-[19px]"
                    >
                      <div className="min-w-0">
                        <p className="text-text">
                          <span className="font-semibold tabular">{item.quantity}×</span> {item.name}
                        </p>
                        {item.selectedAddOns?.length > 0 && (
                          <p className="text-muted text-[12px]">
                            + {item.selectedAddOns.map((a) => a.label).join(', ')}
                          </p>
                        )}
                      </div>
                      <span className="text-text whitespace-nowrap tabular">
                        {formatPaise(item.lineTotalPaise)}
                      </span>
                    </li>
                  ))}
                </ul>
              </motion.li>
            ))}
          </motion.ul>

          <motion.section
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.15, ease: EASE_OUT }}
            aria-label={t('bill.total')}
            className="w-full bg-surface rounded-lg p-4 flex flex-col gap-2 shadow-card"
          >
            <div className="flex items-center justify-between font-sans text-[13px] text-muted">
              <span>{t('bill.itemTotal')}</span>
              <span className="text-text tabular">{formatPaise(bill.subtotalPaise)}</span>
            </div>
            {bill.discountPaise > 0 && (
              <div className="flex items-center justify-between font-sans text-[13px] text-success">
                <span>{t('billPage.discounts')}</span>
                <span className="tabular">−{formatPaise(bill.discountPaise)}</span>
              </div>
            )}
            <div className="flex items-center justify-between font-sans text-[13px] text-muted">
              <span>{t('bill.taxes')}</span>
              <span className="text-text tabular">{formatPaise(bill.taxPaise)}</span>
            </div>
            <div className="mt-1 pt-3 border-t border-dashed border-border flex items-center justify-between">
              <span className="font-sans font-semibold text-[15px] text-text">
                {orders.length === 1 ? t('billPage.totalOne') : t('billPage.totalMany', { n: orders.length })}
              </span>
              <span className="font-display font-semibold text-[22px] text-text tabular">
                {formatPaise(bill.totalPaise)}
              </span>
            </div>
          </motion.section>
        </>
      )}
    </CustomerShell>
  );
}

export default function CustomerBillPage() {
  return (
    <CustomerQrGuard>
      <BillContent />
    </CustomerQrGuard>
  );
}
