import { useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, CreditCard, RefreshCw } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import * as customerService from '../../../services/customerService.js';
import * as paymentService from '../../../services/paymentService.js';
import { formatPaise, formatTaxRateLabel } from '../../../utils/currency.js';
import { readCheckoutDraft, writeCheckoutDraft } from '../../../utils/customerStorage.js';
import { isAwaitingOnlinePayment } from '../../../utils/orderDisplay.js';
import { useCustomerCart } from '../data/CustomerCartContext';
import OrderActions from '../components/OrderActions.jsx';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';

function generateIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `cf-${crypto.randomUUID()}`;
  }
  return `cf-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

/** One key per cart, kept across reloads, so a retry returns the same order instead of a new one. */
function getIdempotencyKey(fingerprint) {
  const draft = readCheckoutDraft();
  if (draft?.key && draft.fingerprint === fingerprint) return draft.key;
  const key = generateIdempotencyKey();
  writeCheckoutDraft({ fingerprint, key });
  return key;
}

function CheckoutContent() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const retryPaymentRequested = searchParams.get('retryPayment') === '1';

  const {
    qrCredentials,
    cafe,
    table,
    activeOrderSession,
    orderSessions,
    setActiveOrderSession,
    updateActiveOrderSnapshot,
  } = useCustomerSession();

  const {
    cartItems,
    totalItems,
    subtotalPaise,
    taxRateBps,
    taxPaise,
    totalPaise,
    hasUnavailableItems,
    cartReviewNotice,
    clearCart,
    revalidateCartForCheckout,
  } = useCustomerCart();

  const requireCustomerDetails =
    Boolean(cafe?.orderingPreferences?.requireCustomerDetails) ||
    cafe?.orderingPreferences?.guestCheckout === false;

  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [paymentMethod, setPaymentMethod] = useState('razorpay');
  const [noteText, setNoteText] = useState('');
  const [hasAllergy, setHasAllergy] = useState(false);

  const [isSubmitting, setIsSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [paymentNotice, setPaymentNotice] = useState('');

  // Holds created unpaid Razorpay order context so modal cancel / failure retries the SAME order
  const [pendingOrderNumber, setPendingOrderNumber] = useState(() =>
    retryPaymentRequested && isAwaitingOnlinePayment(activeOrderSession?.order)
      ? activeOrderSession.orderNumber
      : null
  );
  const pendingOrder =
    orderSessions.find((s) => pendingOrderNumber && s.orderNumber === pendingOrderNumber) || null;

  // Stable idempotency key per cart draft so network retries recover the same order
  const cartFingerprint = useMemo(
    () =>
      JSON.stringify([
        qrCredentials?.cafeSlug,
        table?.number,
        cartItems.map((c) => [c.itemId, c.quantity, c.selectedAddOns, c.specialInstructions]),
      ]),
    [cartItems, qrCredentials?.cafeSlug, table?.number]
  );
  const isOrderingClosed = cafe?.openState?.canOrder === false;

  const tableUpper = table?.number ? `TABLE ${table.number}` : 'TABLE';
  const tableLabel = table?.label || (table?.number ? `Table ${table.number}` : 'Your table');

  /** Asks the server what really happened when the browser did not get a clear answer. */
  const settleUnclearPayment = async (orderCtx, fallbackMessage) => {
    setPaymentNotice('Checking your payment…');
    const result = await customerService.refreshOrderPayment(orderCtx).catch(() => null);
    setPaymentNotice('');
    if (result?.order) updateActiveOrderSnapshot(result.order);
    if (result?.paymentState === 'paid') {
      navigate('/customer/order-confirmation', { replace: true });
    } else if (result?.paymentState === 'processing') {
      setErrorMessage(
        'Your payment is still being confirmed. Please do not pay again. Tap "I have already paid" in a minute.'
      );
    } else {
      setErrorMessage(fallbackMessage);
    }
  };

  const runRazorpayFlow = async (orderCtx) => {
    setErrorMessage('');
    setPaymentNotice('Initializing secure Razorpay checkout…');

    let checkoutPayload;
    try {
      checkoutPayload = await paymentService.createRazorpayOrder({
        cafeSlug: orderCtx.cafeSlug,
        orderNumber: orderCtx.orderNumber,
        trackingToken: orderCtx.trackingToken,
      });
    } catch (err) {
      if (err?.status === 409) {
        await settleUnclearPayment(orderCtx, err.message);
        return;
      }

      setPaymentNotice('');
      setErrorMessage(
        err?.message ||
          'Unable to start Razorpay payment right now. Your order was saved — please retry payment or track your order.'
      );
      return;
    }

    setPaymentNotice('Complete your payment in the Razorpay window…');

    let rzpResponse;
    try {
      rzpResponse = await paymentService.openRazorpayCheckout({
        ...checkoutPayload,
        prefill: {
          name: name.trim() || undefined,
          email: email.trim() || undefined,
        },
      });
    } catch (modalErr) {
      // The window can be closed after a UPI app has already taken the money
      await settleUnclearPayment(
        orderCtx,
        modalErr?.code === 'MODAL_DISMISSED'
          ? `Order #${orderCtx.orderNumber} is saved but not paid. Pay now, or choose another option below.`
          : modalErr?.message || 'The payment did not go through. You can try again below.'
      );
      return;
    }

    setPaymentNotice('Verifying payment with CafeFlow…');
    try {
      await paymentService.verifyRazorpayPayment({
        cafeSlug: orderCtx.cafeSlug,
        orderNumber: orderCtx.orderNumber,
        trackingToken: orderCtx.trackingToken,
        razorpay_order_id: rzpResponse.razorpay_order_id,
        razorpay_payment_id: rzpResponse.razorpay_payment_id,
        razorpay_signature: rzpResponse.razorpay_signature,
      });

      const authoritativeOrder = await customerService
        .trackPublicOrder({
          cafeSlug: orderCtx.cafeSlug,
          orderNumber: orderCtx.orderNumber,
          trackingToken: orderCtx.trackingToken,
        })
        .catch(() => orderCtx.order);

      setActiveOrderSession({
        cafeSlug: orderCtx.cafeSlug,
        orderNumber: orderCtx.orderNumber,
        trackingToken: orderCtx.trackingToken,
        order: authoritativeOrder,
      });

      setPaymentNotice('');
      navigate('/customer/order-confirmation', { replace: true });
    } catch (verifyErr) {
      await settleUnclearPayment(
        orderCtx,
        verifyErr?.message ||
          'We could not confirm your payment yet. Please do not pay again. Check again in a minute.'
      );
    }
  };

  const handleSubmit = async (event) => {
    event.preventDefault();
    if (isSubmitting) return;

    setErrorMessage('');
    setPaymentNotice('');

    if (pendingOrder) {
      setIsSubmitting(true);
      try {
        await runRazorpayFlow(pendingOrder);
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (cartItems.length === 0) {
      setErrorMessage('Your cart is empty. Add items before checking out.');
      return;
    }

    if (hasUnavailableItems) {
      setErrorMessage('Some items in your cart are unavailable. Please review your cart first.');
      return;
    }

    const trimmedName = name.trim();
    const trimmedEmail = email.trim();

    if (requireCustomerDetails) {
      if (!trimmedName) {
        setErrorMessage('Please enter your name to place this order.');
        return;
      }
      if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
        setErrorMessage('Please enter a valid email address.');
        return;
      }
    } else if (trimmedEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setErrorMessage('Please enter a valid email address or leave it blank.');
      return;
    }

    if (isOrderingClosed) {
      setErrorMessage('The cafe is not taking orders right now.');
      return;
    }

    if (!qrCredentials?.cafeSlug || !qrCredentials?.qrToken) {
      setErrorMessage('Missing table QR session. Please scan your table QR code again.');
      return;
    }

    setIsSubmitting(true);
    try {
      const check = await revalidateCartForCheckout();
      if (!check.ok) {
        setErrorMessage(check.message);
        return;
      }

      const orderResult = await customerService.createPublicOrder({
        cafeSlug: qrCredentials.cafeSlug,
        qrToken: qrCredentials.qrToken,
        tableNumber: table?.number || qrCredentials.tableNumber,
        idempotencyKey: getIdempotencyKey(cartFingerprint),
        paymentMethod,
        customerName: trimmedName || undefined,
        customerEmail: trimmedEmail || undefined,
        hasAllergy,
        noteText: noteText.trim() || undefined,
        items: cartItems.map((entry) => ({
          menuItemId: entry.itemId,
          quantity: entry.quantity,
          selectedAddOns: entry.selectedAddOns || [],
          specialInstructions: entry.specialInstructions || '',
        })),
      });

      const createdSession = {
        cafeSlug: orderResult.order?.cafeSlug || qrCredentials.cafeSlug,
        orderNumber: orderResult.order?.orderNumber,
        trackingToken: orderResult.trackingToken,
        order: orderResult.order,
      };

      setActiveOrderSession(createdSession);
      setPendingOrderNumber(createdSession.orderNumber);
      clearCart();
      writeCheckoutDraft(null);

      // A retry can return an earlier order that was saved with the other payment method
      const needsOnlinePayment = isAwaitingOnlinePayment(createdSession.order);
      if (needsOnlinePayment && paymentMethod === 'pay_at_counter') {
        const switched = await customerService.switchOrderToCounter(createdSession);
        updateActiveOrderSnapshot(switched.order);
      }
      if (!needsOnlinePayment || paymentMethod === 'pay_at_counter') {
        navigate('/customer/order-confirmation', { replace: true });
        return;
      }

      await runRazorpayFlow(createdSession);
    } catch (err) {
      setErrorMessage(err?.message || 'Unable to submit your order right now. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!pendingOrder && cartItems.length === 0) {
    return (
      <div className="min-h-dvh w-full bg-background flex justify-center">
        <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
          <header className="w-full px-6 pt-6 pb-4 flex flex-col items-start gap-2 shrink-0">
            <p className="font-sans text-[12px] leading-[18px] text-primary">
              {(cafe?.name || 'CafeFlow').toUpperCase()} / {tableUpper}
            </p>
            <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
              Checkout
            </h1>
          </header>
          <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
            <div className="w-full bg-surface rounded-lg p-6 flex flex-col items-start gap-3">
              <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                Your cart is empty
              </h2>
              <p className="font-sans text-[13px] leading-[20px] text-muted">
                Add items from the menu before checking out.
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

  const displayedTotalPaise = pendingOrder ? pendingOrder.order?.totalPaise || 0 : totalPaise;
  const displayedSubtotalPaise = pendingOrder
    ? pendingOrder.order?.subtotalPaise || 0
    : subtotalPaise;
  const displayedTaxPaise = pendingOrder ? pendingOrder.order?.taxPaise || 0 : taxPaise;

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <form
        onSubmit={handleSubmit}
        noValidate
        className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col"
      >
        <header className="w-full px-6 pt-6 pb-4 flex flex-col items-start gap-2 shrink-0">
          <div className="flex items-center gap-2 font-sans font-normal text-[12px] leading-[18px] text-text whitespace-pre">
            <Link
              to={pendingOrder ? '/customer/order-tracking' : '/customer/cart'}
              className="hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            >
              {pendingOrder ? 'Back to tracking' : 'Back to cart'}
            </Link>
            <span className="text-muted">/</span>
            <span className="text-primary">{tableUpper}</span>
          </div>

          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            {pendingOrder ? `Pay for Order #${pendingOrder.orderNumber}` : 'Checkout'}
          </h1>

          <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-normal text-[12px] leading-[18px]">
            {pendingOrder
              ? `${tableLabel} · Order #${pendingOrder.orderNumber}`
              : `${tableLabel} · ${totalItems} ${totalItems === 1 ? 'item' : 'items'}`}
          </span>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
          {cartReviewNotice && !pendingOrder && (
            <div className="w-full rounded-md bg-warning p-3 font-sans text-[12px] leading-[18px] text-text">
              {cartReviewNotice}
            </div>
          )}

          {errorMessage && (
            <div
              role="alert"
              className="w-full rounded-md bg-warning border border-danger/25 p-3.5 flex items-start gap-2.5 text-danger"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <p className="font-sans text-[13px] leading-[19px] text-danger">
                  {errorMessage}
                </p>
                {pendingOrder && (
                  <Link
                    to="/customer/order-tracking"
                    className="font-sans font-semibold text-[12px] text-primary underline w-fit"
                  >
                    Go to live order tracking
                  </Link>
                )}
              </div>
            </div>
          )}

          {paymentNotice && (
            <div className="w-full rounded-md bg-secondary p-3.5 flex items-center gap-2.5 text-primary">
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              <p className="font-sans text-[13px] leading-[19px] text-primary">
                {paymentNotice}
              </p>
            </div>
          )}

          {isOrderingClosed && !pendingOrder && (
            <p className="w-full rounded-md bg-warning p-3 font-sans text-[13px] leading-[19px] text-text">
              The cafe is not taking orders right now. Your cart is saved.
            </p>
          )}

          {pendingOrder ? (
            <section className="w-full bg-secondary rounded-lg p-4 flex flex-col gap-1.5">
              <div className="flex items-center gap-2 text-primary font-heading font-semibold text-[15px]">
                <CheckCircle2 className="w-4 h-4" />
                <span>Order #{pendingOrder.orderNumber} saved</span>
              </div>
              <p className="font-sans text-[13px] leading-[19px] text-primary/90">
                Complete your Razorpay payment below to send this order to the kitchen.
              </p>
            </section>
          ) : (
            <>
              <section className="flex flex-col gap-2" aria-label="Your details">
                <div className="flex items-baseline justify-between">
                  <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                    Your details
                  </h2>
                  {!requireCustomerDetails && (
                    <span className="font-sans text-[12px] text-muted">Optional</span>
                  )}
                </div>

                <label className="w-full bg-surface rounded-md p-4 flex flex-col gap-0.5 cursor-text focus-within:ring-2 focus-within:ring-primary">
                  <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                    Name{requireCustomerDetails ? ' *' : ''}
                  </span>
                  <input
                    type="text"
                    required={requireCustomerDetails}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Guest"
                    disabled={isSubmitting}
                    className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text placeholder:text-muted/60 focus:outline-none"
                  />
                </label>

                <label className="w-full bg-surface rounded-md p-4 flex flex-col gap-0.5 cursor-text focus-within:ring-2 focus-within:ring-primary">
                  <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                    Email{requireCustomerDetails ? ' *' : ''}
                  </span>
                  <input
                    type="email"
                    required={requireCustomerDetails}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="Optional"
                    disabled={isSubmitting}
                    className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text placeholder:text-muted/60 focus:outline-none"
                  />
                </label>

                <label className="w-full bg-surface rounded-md p-4 flex flex-col gap-0.5 cursor-text focus-within:ring-2 focus-within:ring-primary">
                  <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                    {hasAllergy ? 'Allergy details' : 'Order note (optional)'}
                  </span>
                  <input
                    type="text"
                    maxLength={250}
                    value={noteText}
                    onChange={(e) => setNoteText(e.target.value)}
                    placeholder={hasAllergy ? 'What are you allergic to?' : 'Anything the kitchen should know'}
                    disabled={isSubmitting}
                    className="w-full bg-transparent font-sans font-normal text-[14px] leading-[22px] text-text placeholder:text-muted/60 focus:outline-none"
                  />
                </label>

                <label
                  className={`w-full rounded-md p-4 flex items-start gap-3 cursor-pointer ${
                    hasAllergy ? 'bg-warning' : 'bg-surface'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={hasAllergy}
                    onChange={(e) => setHasAllergy(e.target.checked)}
                    disabled={isSubmitting}
                    className="w-5 h-5 mt-0.5 accent-primary shrink-0"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-sans font-semibold text-[14px] leading-[20px] text-text">
                      Someone has a food allergy
                    </span>
                    <span className="font-sans text-[12px] leading-[18px] text-muted">
                      We will highlight it for the kitchen. For a severe allergy, please also tell a
                      staff member.
                    </span>
                  </span>
                </label>
              </section>

              <section className="flex flex-col gap-2" aria-label="Payment method">
                <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                  Payment method
                </h2>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setPaymentMethod('razorpay')}
                  aria-pressed={paymentMethod === 'razorpay'}
                  className={`w-full rounded-md p-4 flex flex-col items-start gap-0.5 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    paymentMethod === 'razorpay' ? 'bg-secondary' : 'bg-surface'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 font-sans font-semibold text-[14px] leading-[20px] text-text">
                    <span
                      className={`w-2 h-2 rounded-full inline-block ${
                        paymentMethod === 'razorpay' ? 'bg-primary' : 'bg-muted/40'
                      }`}
                      aria-hidden="true"
                    />
                    <CreditCard className="w-4 h-4 text-primary" aria-hidden="true" />
                    <span>Pay online · Razorpay</span>
                  </span>
                  <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                    UPI, Cards, Netbanking &amp; Wallets
                  </span>
                </button>

                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => setPaymentMethod('pay_at_counter')}
                  aria-pressed={paymentMethod === 'pay_at_counter'}
                  className={`w-full rounded-md px-5 py-3.5 font-sans font-semibold text-[14px] leading-[20px] text-left flex items-center gap-2 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    paymentMethod === 'pay_at_counter'
                      ? 'bg-secondary text-primary'
                      : 'bg-surface text-text hover:bg-surface/80'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full inline-block ${
                      paymentMethod === 'pay_at_counter' ? 'bg-primary' : 'bg-muted/40'
                    }`}
                    aria-hidden="true"
                  />
                  <span>Pay at counter</span>
                </button>
              </section>
            </>
          )}

          <section className="w-full bg-surface rounded-lg p-4 flex flex-col gap-1.5">
            <div className="flex items-center justify-between font-sans text-[12px] text-muted">
              <span>Subtotal</span>
              <span>{formatPaise(displayedSubtotalPaise)}</span>
            </div>
            <div className="flex items-center justify-between font-sans text-[12px] text-muted">
              <span>
                {taxRateBps > 0 ? `Tax (${formatTaxRateLabel(taxRateBps)})` : 'Tax (0%)'}
              </span>
              <span>{formatPaise(displayedTaxPaise)}</span>
            </div>
            <div className="w-full pt-1.5 border-t border-border flex items-center justify-between gap-3">
              <span className="font-sans font-semibold text-[14px] leading-[20px] text-text">
                Total to pay
              </span>
              <span className="font-heading font-bold text-[16px] leading-[24px] text-text">
                {formatPaise(displayedTotalPaise)}
              </span>
            </div>
            <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Final totals are verified by the server.
            </p>
          </section>

          {pendingOrder && !isSubmitting && (
            <OrderActions
              orderSession={pendingOrder}
              onChanged={() => navigate('/customer/order-confirmation', { replace: true })}
            />
          )}
        </main>

        <footer className="sticky bottom-0 z-20 w-full bg-surface p-6 flex flex-col gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            By placing your order, you agree to our terms.
          </p>

          <motion.button
            type="submit"
            disabled={isSubmitting || (!pendingOrder && (hasUnavailableItems || isOrderingClosed))}
            whileHover={{ scale: isSubmitting ? 1 : 1.01 }}
            whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
            transition={{ duration: 0.14 }}
            className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            {isSubmitting
              ? 'Processing…'
              : pendingOrder
                ? `Pay now · ${formatPaise(displayedTotalPaise)}`
                : paymentMethod === 'pay_at_counter'
                  ? `Place order · ${formatPaise(displayedTotalPaise)}`
                  : `Pay ${formatPaise(displayedTotalPaise)} & place order`}
          </motion.button>
        </footer>
      </form>
    </div>
  );
}

export default function CustomerCheckoutPage() {
  return (
    <CustomerQrGuard>
      <CheckoutContent />
    </CustomerQrGuard>
  );
}
