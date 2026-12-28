import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, ArrowRight, Download, Plus } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import * as customerService from '../../../services/customerService.js';
import { formatPaise } from '../../../utils/currency.js';
import { describeRefund, describeWait } from '../../../utils/orderDisplay.js';
import { computeGstSplit, downloadReceipt } from '../../../utils/receipt.js';
import CustomerShell from '../components/CustomerShell.jsx';
import OrderActions from '../components/OrderActions.jsx';
import OrderUpiPayment from '../components/OrderUpiPayment.jsx';
import BillLink from '../components/BillLink.jsx';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import { EASE_OUT, listContainer, listItem } from '../components/motion.js';
import { declineMessage } from '../components/orderText.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

function SuccessMark({ declined }) {
  return (
    <motion.div
      initial={{ scale: 0.4, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', stiffness: 240, damping: 14 }}
      className={`relative w-24 h-24 rounded-full flex items-center justify-center ${
        declined ? 'bg-warning text-danger' : 'bg-primary text-surface'
      }`}
    >
      {!declined && (
        <motion.span
          aria-hidden="true"
          className="absolute inset-0 rounded-full border-2 border-primary"
          initial={{ scale: 1, opacity: 0.6 }}
          animate={{ scale: 1.6, opacity: 0 }}
          transition={{ duration: 1.2, delay: 0.5, ease: 'easeOut' }}
        />
      )}
      {declined ? (
        <AlertCircle className="w-11 h-11" strokeWidth={1.8} />
      ) : (
        <svg viewBox="0 0 48 48" width="46" height="46" aria-hidden="true">
          <motion.path
            d="M13 25.5 21 33l14-17"
            fill="none"
            stroke="currentColor"
            strokeWidth="4.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            initial={{ pathLength: 0 }}
            animate={{ pathLength: 1 }}
            transition={{ duration: 0.5, delay: 0.25, ease: EASE_OUT }}
          />
        </svg>
      )}
    </motion.div>
  );
}

export default function CustomerConfirmationPage() {
  const navigate = useNavigate();
  const { cafe, activeOrderSession, updateActiveOrderSnapshot, clearOrderSession } = useCustomerSession();
  const [refreshError, setRefreshError] = useState('');
  const t = useT();

  const order = activeOrderSession?.order || null;
  const cafeSlug = activeOrderSession?.cafeSlug;
  const orderNumber = activeOrderSession?.orderNumber;
  const trackingToken = activeOrderSession?.trackingToken;
  const participantToken = activeOrderSession?.participantToken;

  useEffect(() => {
    if (!cafeSlug || !orderNumber || !trackingToken) return undefined;
    let active = true;
    customerService
      .trackPublicOrder({ cafeSlug, orderNumber, trackingToken, participantToken })
      .then((fresh) => {
        if (active && fresh) updateActiveOrderSnapshot(fresh);
      })
      .catch((err) => {
        if (active) setRefreshError(err?.message || '');
      });
    return () => {
      active = false;
    };
  }, [cafeSlug, orderNumber, trackingToken, participantToken, updateActiveOrderSnapshot]);

  if (!orderNumber || !trackingToken || !order) {
    return (
      <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel={t('common.menu')} showActions={false} />}>
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-16">
          <h1 className="font-display font-semibold text-[26px] text-text">{t('confirm.none')}</h1>
          <p className="font-sans text-[14px] text-muted">{t('confirm.noneHint')}</p>
          <Link to="/customer/menu" className="mt-2 h-12 px-6 inline-flex items-center rounded-full bg-primary text-surface font-sans font-semibold text-[14px]">
            {t('common.browseMenu')}
          </Link>
        </div>
      </CustomerShell>
    );
  }

  const isPaid = order.paymentStatus === 'Paid';
  const isRejected = order.status === 'rejected';
  const isCancelled = order.status === 'cancelled';
  const isDeclined = isRejected || isCancelled;
  const awaitingPayment = order.paymentMethod === 'razorpay' && !isPaid && !isDeclined;
  const tableLabel = order.tableNumber ? t('common.table', { n: order.tableNumber }) : t('common.yourTable');

  const headline = isRejected
    ? t('confirm.rejected')
    : isCancelled
      ? t('confirm.cancelled')
      : awaitingPayment
        ? t('confirm.almost')
        : t('confirm.placed');

  const subline = isDeclined
    ? declineMessage(order, t)
    : awaitingPayment
      ? t('confirm.payBody')
      : t('confirm.sentBody', { table: tableLabel });

  const extraLine = describeRefund(order, t) || describeWait(order, t);

  const footer = (
    <div className="flex flex-col gap-2">
      {isDeclined ? (
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={() => {
            clearOrderSession(orderNumber);
            navigate('/customer/menu');
          }}
          className="w-full h-14 rounded-full bg-primary text-surface shadow-lift font-sans font-semibold text-[15px]"
        >
          {t('common.backToMenu')}
        </motion.button>
      ) : awaitingPayment ? (
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={() => navigate('/customer/checkout?retryPayment=1')}
          className="w-full h-14 rounded-full bg-primary text-surface shadow-lift font-sans font-semibold text-[15px]"
        >
          {t('confirm.completePay', { amount: formatPaise(order.totalPaise) })}
        </motion.button>
      ) : (
        <motion.button
          type="button"
          whileTap={{ scale: 0.98 }}
          onClick={() => navigate('/customer/order-tracking')}
          className="group w-full h-14 rounded-full bg-primary text-surface shadow-lift font-sans font-semibold text-[15px] inline-flex items-center justify-center gap-2"
        >
          {t('confirm.track')}
          <ArrowRight className="w-4 h-4 transition-transform group-hover:translate-x-1" />
        </motion.button>
      )}
      {!isDeclined && (
        <Link
          to="/customer/menu"
          className="w-full h-11 rounded-full inline-flex items-center justify-center gap-1.5 font-sans font-semibold text-[14px] text-primary hover:bg-secondary transition-colors"
        >
          <Plus className="w-4 h-4" />
          {t('confirm.orderMore')}
        </Link>
      )}
    </div>
  );

  return (
    <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel={t('common.menu')} />} footer={footer}>
      <motion.div variants={listContainer} initial="initial" animate="animate" className="flex flex-col items-center text-center gap-4 pt-6">
        <SuccessMark declined={isDeclined} />
        <motion.div variants={listItem} className="flex flex-col gap-1.5">
          <h1 className="font-display font-semibold text-[32px] leading-[38px] text-text">{headline}</h1>
          <p className="font-sans text-[14px] leading-[22px] text-muted max-w-[320px]">{subline}</p>
          {extraLine && (
            <p className="font-sans font-semibold text-[14px] leading-[20px] text-text max-w-[320px]">
              {extraLine}
            </p>
          )}
          {!isDeclined && order.notifyChannel && (
            <p className="font-sans text-[12px] text-mocha-deep">
              {t('confirm.updatesOn', { channel: order.notifyChannel === 'whatsapp' ? 'WhatsApp' : 'SMS' })}
            </p>
          )}
        </motion.div>
        <motion.div
          variants={listItem}
          className={`px-5 py-2 rounded-full font-sans font-semibold text-[14px] tabular ${
            isDeclined ? 'bg-warning text-danger' : 'bg-secondary text-primary'
          }`}
        >
          {t('common.order', { n: order.orderNumber })}
        </motion.div>
      </motion.div>

      <motion.section
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, delay: 0.35, ease: EASE_OUT }}
        aria-label={t('confirm.summary')}
        className="relative w-full bg-surface rounded-lg p-5 flex flex-col gap-3 shadow-card mt-2"
      >
        <div className="flex items-center justify-between">
          <h2 className="font-display font-semibold text-[17px] text-text">{t('confirm.summary')}</h2>
          <span className="font-sans text-[12px] text-muted">
            {order.upi?.chosen ? 'UPI' : order.paymentMethod === 'pay_at_counter' ? t('bill.payCounter') : t('bill.online')} · {t(`pay.status.${order.paymentStatus}`)}
          </span>
        </div>
        <ul className="flex flex-col gap-2.5">
          {(order.items || []).map((item, idx) => (
            <li key={`${item.name}-${idx}`} className="flex items-start justify-between gap-3 font-sans text-[13px] leading-[19px]">
              <div className="min-w-0">
                <p className="text-text">
                  <span className="font-semibold tabular">{item.quantity}×</span> {item.name}
                </p>
                {item.selectedAddOns?.length > 0 && (
                  <p className="text-muted text-[12px]">+ {item.selectedAddOns.map((a) => a.label).join(', ')}</p>
                )}
              </div>
              <span className="text-text whitespace-nowrap tabular">{formatPaise(item.lineTotalPaise)}</span>
            </li>
          ))}
        </ul>
        {(order.discountPaise > 0 || order.loyaltyPointsRedeemed > 0) && (
          <div className="pt-3 border-t border-dashed border-border flex flex-col gap-1.5 font-sans text-[13px] text-success">
            {order.discountPaise > 0 && (
              <div className="flex justify-between">
                <span>{t('bill.coupon', { code: order.couponCode })}</span>
                <span className="tabular">−{formatPaise(order.discountPaise)}</span>
              </div>
            )}
            {order.loyaltyPointsRedeemed > 0 && (
              <div className="flex justify-between">
                <span>{t('bill.points', { n: order.loyaltyPointsRedeemed })}</span>
                <span className="tabular">−{formatPaise(order.loyaltyDiscountPaise || order.loyaltyPointsRedeemed * 100)}</span>
              </div>
            )}
          </div>
        )}
        <div className="pt-3 border-t border-dashed border-border flex flex-col gap-1.5 font-sans text-[13px]">
          {(() => {
            const discountTotal =
              Number(order.discountPaise || 0) +
              Number(
                order.loyaltyPointsRedeemed > 0
                  ? order.loyaltyDiscountPaise || order.loyaltyPointsRedeemed * 100
                  : 0
              );
            const gst = computeGstSplit({
              taxPaise: order.taxPaise,
              taxRateBps: Number.isInteger(order.taxRateBps)
                ? order.taxRateBps
                : cafe?.orderingPreferences?.taxRateBps || 0,
              taxablePaise: Math.max(0, Number(order.subtotalPaise || 0) - discountTotal),
            });
            const gstin = order.cafeGstin || cafe?.gstin || '';
            return (
              <>
                {gstin && (
                  <div className="flex justify-between text-muted text-[12px]">
                    <span>GSTIN</span>
                    <span className="font-semibold text-text">{gstin}</span>
                  </div>
                )}
                <div className="flex justify-between text-muted">
                  <span>CGST ({gst.cgstRateLabel})</span>
                  <span className="tabular text-text">{formatPaise(gst.cgstPaise)}</span>
                </div>
                <div className="flex justify-between text-muted">
                  <span>SGST ({gst.sgstRateLabel})</span>
                  <span className="tabular text-text">{formatPaise(gst.sgstPaise)}</span>
                </div>
              </>
            );
          })()}
          <div className="pt-2 border-t border-dashed border-border flex items-center justify-between font-semibold text-[15px] text-text">
            <span>{t('bill.total')}</span>
            <span className="tabular">{formatPaise(order.totalPaise)}</span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => downloadReceipt(order, cafe)}
          className="self-start inline-flex items-center gap-1.5 font-sans font-semibold text-[13px] text-primary underline underline-offset-2"
        >
          <Download className="w-3.5 h-3.5" />
          {t('track.downloadReceipt')}
        </button>
      </motion.section>

      <OrderUpiPayment orderSession={activeOrderSession} />

      <OrderActions orderSession={activeOrderSession} />

      <BillLink />

      {refreshError && <p className="font-sans text-[12px] text-muted text-center">{refreshError}</p>}
    </CustomerShell>
  );
}
