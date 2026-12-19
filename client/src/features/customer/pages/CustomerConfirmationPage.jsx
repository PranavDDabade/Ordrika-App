import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import DeviceStatusBar from '../../../shared/components/DeviceStatusBar';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import * as customerService from '../../../services/customerService.js';
import { formatPaise } from '../../../utils/currency.js';

export default function CustomerConfirmationPage() {
  const navigate = useNavigate();
  const { activeOrderSession, updateActiveOrderSnapshot } = useCustomerSession();
  const [refreshError, setRefreshError] = useState('');

  const order = activeOrderSession?.order || null;
  const cafeSlug = activeOrderSession?.cafeSlug;
  const orderNumber = activeOrderSession?.orderNumber;
  const trackingToken = activeOrderSession?.trackingToken;

  useEffect(() => {
    if (!cafeSlug || !orderNumber || !trackingToken) return;
    let active = true;

    customerService
      .trackPublicOrder({ cafeSlug, orderNumber, trackingToken })
      .then((freshOrder) => {
        if (active && freshOrder) {
          updateActiveOrderSnapshot(freshOrder);
        }
      })
      .catch((err) => {
        if (active) {
          setRefreshError(err?.message || '');
        }
      });

    return () => {
      active = false;
    };
  }, [cafeSlug, orderNumber, trackingToken, updateActiveOrderSnapshot]);

  if (!orderNumber || !trackingToken || !order) {
    return (
      <div className="min-h-dvh w-full bg-background flex justify-center">
        <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
          <DeviceStatusBar />
          <header className="w-full px-6 pt-3 pb-4 flex flex-col items-start gap-2 shrink-0">
            <p className="font-sans text-[12px] leading-[18px] text-primary">CAFEFLOW</p>
            <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
              No active order
            </h1>
          </header>
          <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
            <div className="w-full bg-surface rounded-lg p-6 flex flex-col items-start gap-3">
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                We couldn&apos;t find a recent order in this browser session.
              </p>
              <Link
                to="/customer/menu"
                className="bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px]"
              >
                Browse the menu
              </Link>
            </div>
          </main>
        </div>
      </div>
    );
  }

  const cafeUpper = (order.cafeName || cafeSlug || 'CafeFlow').toUpperCase();
  const tableUpper = order.tableNumber ? `TABLE ${order.tableNumber}` : 'TABLE';
  const tableLabel = order.tableNumber ? `Table ${order.tableNumber}` : 'Table';
  const isPaid = order.paymentStatus === 'Paid';
  const paymentMethodLabel =
    order.paymentMethod === 'pay_at_counter' ? 'Pay at counter' : 'Razorpay';

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <DeviceStatusBar />

        <header className="w-full px-6 pt-3 pb-4 flex flex-col items-start gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-primary whitespace-pre">
            {`${cafeUpper}  /  ${tableUpper}`}
          </p>
          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            {order.paymentMethod === 'razorpay' && !isPaid
              ? 'Order saved!'
              : 'You’re all set!'}
          </h1>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            aria-label="Order confirmation"
            className="w-full bg-secondary rounded-lg p-5 flex flex-col items-start gap-2"
          >
            <p className="font-sans font-normal text-[12px] leading-[18px] text-primary uppercase tracking-wide">
              ORDER #{order.orderNumber} · {String(order.status || 'new').toUpperCase()}
            </p>
            <h2 className="font-heading font-bold text-[24px] leading-[30px] text-primary">
              {order.cafeName || 'CafeFlow'}
            </h2>
            <p className="font-sans font-normal text-[14px] leading-[22px] text-primary/90">
              {order.paymentMethod === 'razorpay' && !isPaid
                ? 'Complete your online payment so the kitchen can start preparing your order.'
                : 'Your order is confirmed. Follow live updates as it moves from kitchen to table.'}
            </p>
            <p className="font-heading font-bold text-[32px] leading-[40px] text-primary pt-1">
              #{order.orderNumber}
            </p>
            <p className="font-sans font-semibold text-[12px] leading-[18px] text-primary">
              {tableLabel} · {paymentMethodLabel} · {order.paymentStatus} ·{' '}
              {formatPaise(order.totalPaise)}
            </p>
          </motion.section>

          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25, delay: 0.06 }}
            aria-label="Order items"
            className="w-full bg-surface rounded-lg p-5 flex flex-col gap-2.5"
          >
            <h3 className="font-heading font-semibold text-[15px] leading-[22px] text-text">
              Order summary
            </h3>

            <div className="flex flex-col gap-2">
              {(order.items || []).map((item, idx) => (
                <div
                  key={`${item.name}-${idx}`}
                  className="flex items-start justify-between gap-3 font-sans text-[13px] leading-[19px]"
                >
                  <div className="min-w-0">
                    <p className="text-text font-semibold">
                      {item.quantity} × {item.name}
                    </p>
                    {item.selectedAddOns?.length > 0 && (
                      <p className="text-muted text-[12px]">
                        + {item.selectedAddOns.map((a) => a.label).join(', ')}
                      </p>
                    )}
                  </div>
                  <span className="text-text whitespace-nowrap">
                    {formatPaise(item.lineTotalPaise)}
                  </span>
                </div>
              ))}
            </div>

            <div className="pt-2 border-t border-border flex items-center justify-between font-sans font-semibold text-[14px] text-text">
              <span>Total</span>
              <span>{formatPaise(order.totalPaise)}</span>
            </div>
          </motion.section>

          {order.paymentMethod === 'razorpay' && !isPaid && (
            <button
              type="button"
              onClick={() => navigate('/customer/checkout?retryPayment=1')}
              className="w-full bg-accent text-text rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center"
            >
              Complete Razorpay payment
            </button>
          )}

          {refreshError && (
            <p className="font-sans text-[12px] text-muted">{refreshError}</p>
          )}
        </main>

        <footer className="sticky bottom-0 z-20 w-full bg-surface p-6 flex flex-col gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            Need anything? Your waiter is a tap away.
          </p>

          <motion.button
            type="button"
            onClick={() => navigate('/customer/order-tracking')}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Track my order
          </motion.button>
        </footer>
      </div>
    </div>
  );
}
