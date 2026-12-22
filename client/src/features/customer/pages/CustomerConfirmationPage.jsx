import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import OrderActions from '../components/OrderActions.jsx';
import { downloadReceipt } from '../../../utils/receipt.js';
import { describeRefund, describeWait } from '../../../utils/orderDisplay.js';
import { formatPaise } from '../../../utils/currency.js';

export default function CustomerConfirmationPage() {
  const navigate = useNavigate();
  const { activeOrderSession, refreshActiveOrder, clearOrderSession } = useCustomerSession();
  const [refreshError, setRefreshError] = useState('');

  const order = activeOrderSession?.order || null;
  const cafeSlug = activeOrderSession?.cafeSlug;
  const refundText = describeRefund(order);
  const waitText = order ? describeWait(order) : '';
  const orderNumber = activeOrderSession?.orderNumber;
  const trackingToken = activeOrderSession?.trackingToken;

  useEffect(() => {
    let active = true;
    refreshActiveOrder().catch((err) => {
      if (active) setRefreshError(err?.message || '');
    });
    return () => {
      active = false;
    };
  }, [refreshActiveOrder]);

  if (!orderNumber || !trackingToken || !order) {
    return (
      <div className="min-h-dvh w-full bg-background flex justify-center">
        <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
          <header className="w-full px-6 pt-6 pb-4 flex flex-col items-start gap-2 shrink-0">
            <p className="font-sans text-[12px] leading-[18px] text-primary">CAFEFLOW</p>
            <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
              No active order
            </h1>
          </header>
          <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
            <div className="w-full bg-surface rounded-lg p-6 flex flex-col items-start gap-3">
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                We couldn&apos;t find a recent order on this phone.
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
  const isRejected = order.status === 'rejected';
  const isCancelled = order.status === 'cancelled';
  const isDeclined = isRejected || isCancelled;
  const paymentMethodLabel =
    order.paymentMethod === 'pay_at_counter' ? 'Pay at counter' : 'Razorpay';

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <header className="w-full px-6 pt-6 pb-4 flex flex-col items-start gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-primary whitespace-pre">
            {`${cafeUpper}  /  ${tableUpper}`}
          </p>
          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            {isRejected
              ? 'Order rejected'
              : isCancelled
                ? 'Order cancelled'
                : order.paymentMethod === 'razorpay' && !isPaid
                  ? 'Order saved!'
                  : 'You’re all set!'}
          </h1>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
          <motion.section
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.25 }}
            aria-label={isDeclined ? 'Order status alert' : 'Order confirmation'}
            className={`w-full rounded-lg p-5 flex flex-col items-start gap-2 ${
              isDeclined ? 'bg-warning border border-danger/25' : 'bg-secondary'
            }`}
          >
            <div className="flex items-center gap-2">
              {isDeclined && <AlertCircle className="w-4 h-4 text-danger shrink-0" />}
              <p
                className={`font-sans font-normal text-[12px] leading-[18px] uppercase tracking-wide ${
                  isDeclined ? 'text-danger font-semibold' : 'text-primary'
                }`}
              >
                ORDER #{order.orderNumber} · {String(order.status || 'new').toUpperCase()}
              </p>
            </div>
            <h2
              className={`font-heading font-bold text-[24px] leading-[30px] ${
                isDeclined ? 'text-text' : 'text-primary'
              }`}
            >
              {isRejected
                ? 'Unable to fulfill your order'
                : isCancelled
                  ? 'This order was cancelled'
                  : order.cafeName || 'CafeFlow'}
            </h2>
            <p
              className={`font-sans font-normal text-[14px] leading-[22px] ${
                isDeclined ? 'text-text' : 'text-primary/90'
              }`}
            >
              {isDeclined
                ? order.statusReason ||
                  'The cafe was unable to fulfill this order. Please speak with your waiter or place a new order.'
                : order.paymentMethod === 'razorpay' && !isPaid
                  ? 'Complete your online payment so the kitchen can start preparing your order.'
                  : 'Your order is confirmed. Follow live updates as it moves from kitchen to table.'}
            </p>
            {(refundText || waitText) && (
              <p className="font-sans font-semibold text-[14px] leading-[20px] text-text">
                {refundText || waitText}
              </p>
            )}
            <p
              className={`font-heading font-bold text-[32px] leading-[40px] pt-1 ${
                isDeclined ? 'text-danger' : 'text-primary'
              }`}
            >
              #{order.orderNumber}
            </p>
            <p
              className={`font-sans font-semibold text-[12px] leading-[18px] ${
                isDeclined ? 'text-muted' : 'text-primary'
              }`}
            >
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

          {order.paymentMethod === 'razorpay' && !isPaid && !isDeclined && (
            <button
              type="button"
              onClick={() => navigate('/customer/checkout?retryPayment=1')}
              className="w-full bg-accent text-text rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center"
            >
              Complete Razorpay payment
            </button>
          )}

          <OrderActions orderSession={activeOrderSession} />

          <button
            type="button"
            onClick={() => downloadReceipt(order)}
            className="font-sans font-semibold text-[13px] leading-[18px] text-primary underline w-fit"
          >
            Download order summary
          </button>

          {refreshError && (
            <p className="font-sans text-[12px] text-muted">{refreshError}</p>
          )}
        </main>

        <footer className="sticky bottom-0 z-20 w-full bg-surface p-6 flex flex-col gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            {isDeclined
              ? 'You can return to the menu to place a new order.'
              : 'Need anything? Your waiter is a tap away.'}
          </p>

          {isDeclined ? (
            <motion.button
              type="button"
              onClick={() => {
                clearOrderSession();
                navigate('/customer/menu');
              }}
              whileHover={{ scale: 1.01 }}
              whileTap={{ scale: 0.98 }}
              transition={{ duration: 0.14 }}
              className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Back to menu · Order again
            </motion.button>
          ) : (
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
          )}
        </footer>
      </div>
    </div>
  );
}
