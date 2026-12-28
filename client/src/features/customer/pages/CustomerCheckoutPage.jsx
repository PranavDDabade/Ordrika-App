import { guestError } from '../../../i18n/guestText.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import {
  AlertCircle,
  CheckCircle2,
  Clock3,
  CreditCard,
  Lock,
  MessageCircle,
  Receipt,
  RefreshCw,
  Smartphone,
  Store,
} from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import * as customerService from '../../../services/customerService.js';
import * as paymentService from '../../../services/paymentService.js';
import { formatPaise, formatTaxRateLabel } from '../../../utils/currency.js';
import {
  readCheckoutDraft,
  readGuestDetails,
  writeCheckoutDraft,
  writeGuestDetails,
} from '../../../utils/customerStorage.js';
import { isAwaitingOnlinePayment } from '../../../utils/orderDisplay.js';
import { outcomeUnknown } from '../../../hooks/useOrderSending.js';
import { useCustomerCart } from '../data/CustomerCartContext';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import CustomerShell from '../components/CustomerShell.jsx';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import BottomSheet from '../components/BottomSheet.jsx';
import OrderActions from '../components/OrderActions.jsx';
import { PrivacyNotice } from './CustomerPrivacyPage.jsx';
import { CouponBox, LoyaltyBox, isValidMobile } from '../components/CheckoutExtras.jsx';
import { allowedPaymentMethods, paymentMethodsSetting } from '../utils/paymentOptions.js';
import { useI18n } from '../../../i18n/I18nProvider.jsx';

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
    offers,
    refreshCafeSettings,
    ensureTableParticipant,
    tableSession,
    switchBillingParty,
  } = useCustomerSession();
  const [billLockedError, setBillLockedError] = useState(false);
  const [startingNewBill, setStartingNewBill] = useState(false);
  const { t, lang } = useI18n();
  const [privacyOpen, setPrivacyOpen] = useState(false);
  // An order that was sent without a clear answer, also after a refresh. It is only sent again
  // exactly as it was, so the server can recognise it.
  const [unsentDraft, setUnsentDraft] = useState(() => {
    const draft = readCheckoutDraft();
    return draft?.order ? draft : null;
  });
  const unsent =
    unsentDraft?.order.cafeSlug === qrCredentials?.cafeSlug &&
    unsentDraft?.order.qrToken === qrCredentials?.qrToken
      ? unsentDraft
      : null;

  const closePrivacy = useCallback(() => setPrivacyOpen(false), []);

  // Payment options come from the owner's settings, which may have changed since the QR scan
  useEffect(() => {
    refreshCafeSettings?.();
  }, [refreshCafeSettings]);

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
    decrementLine,
    revalidateCartForCheckout,
  } = useCustomerCart();

  const requireCustomerDetails =
    Boolean(cafe?.orderingPreferences?.requireCustomerDetails) ||
    cafe?.orderingPreferences?.guestCheckout === false;

  // Returning guests: reuse the details from their last order instead of asking again
  const [savedGuest] = useState(() => readGuestDetails());
  const [name, setName] = useState(savedGuest.name);
  const hasSavedDetails = Boolean(savedGuest.name);
  const [isEditingDetails, setIsEditingDetails] = useState(!hasSavedDetails);
  const [chosenPaymentMethod, setPaymentMethod] = useState(null);
  // Pay-after-meal cafes: every order goes on the table's bill, settled once at the end
  const payAfterMeal = cafe?.orderingPreferences?.payBeforeCooking !== true;
  // The owner decides which methods guests may use (Settings → Payments)
  const allowedMethods = allowedPaymentMethods(cafe);
  const paymentMethod = payAfterMeal
    ? 'pay_at_counter'
    : allowedMethods.includes(chosenPaymentMethod)
      ? chosenPaymentMethod
      : allowedMethods[0];
  const [noteText, setNoteText] = useState('');
  const [hasAllergy, setHasAllergy] = useState(false);
  const [phone, setPhone] = useState('');
  const [notifyChannel, setNotifyChannel] = useState('');
  const [wantsOffers, setWantsOffers] = useState(false);
  const [coupon, setCoupon] = useState(null);
  const [redemption, setRedemption] = useState(null);

  const messaging = cafe?.messaging || {};
  const messagingChannels = ['whatsapp', 'sms'].filter((c) => messaging[c]);
  const loyalty = cafe?.loyalty?.enabled ? cafe.loyalty : null;

  // Estimated bill: coupon first, then points (1 point = ₹1), tax on what is left — same order as the server
  const couponDiscountPaise = Math.min(coupon?.discountPaise || 0, subtotalPaise);
  const afterCouponPaise = subtotalPaise - couponDiscountPaise;
  const maxPointsNow = loyalty ? Math.floor((afterCouponPaise * (loyalty.maxRedeemPercent || 0)) / 100 / 100) : 0;
  const redeemPoints = redemption ? Math.min(redemption.points, maxPointsNow) : 0;
  const pointsDiscountPaise = redeemPoints * 100;
  const taxablePaise = afterCouponPaise - pointsDiscountPaise;
  const estTaxPaise = coupon || redeemPoints ? Math.round((taxablePaise * taxRateBps) / 10000) : taxPaise;
  const estTotalPaise = coupon || redeemPoints ? taxablePaise + estTaxPaise : totalPaise;
  const earnPoints = loyalty ? Math.floor((estTotalPaise / 100) * ((loyalty.pointsPer100Rupees || 0) / 100)) : 0;

  useEffect(() => {
    // A coupon added after points were chosen can lower the cap — drop points that no longer fit
    if (redemption && loyalty && redemption.points > maxPointsNow) {
      setRedemption(maxPointsNow >= (loyalty.minRedeemPoints || 1) ? { ...redemption, points: maxPointsNow } : null);
    }
  }, [maxPointsNow]); // eslint-disable-line react-hooks/exhaustive-deps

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

  const tableLabel =
    table?.number ? t('common.table', { n: table.number }) : table?.label || t('checkout.yourTable');

  /** Asks the server what really happened when the browser did not get a clear answer. */
  const settleUnclearPayment = async (orderCtx, fallbackMessage) => {
    setPaymentNotice(t('pay.checking'));
    const result = await customerService.refreshOrderPayment(orderCtx).catch(() => null);
    setPaymentNotice('');
    if (result?.order) updateActiveOrderSnapshot(result.order);
    if (result?.paymentState === 'paid') {
      navigate('/customer/order-confirmation', { replace: true });
    } else if (result?.paymentState === 'processing') {
      setErrorMessage(
        t('pay.stillConfirmingTap')
      );
    } else {
      setErrorMessage(fallbackMessage);
    }
  };

  const runRazorpayFlow = async (orderCtx) => {
    setErrorMessage('');
    setPaymentNotice(t('pay.starting'));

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
          t('pay.startFailed')
      );
      return;
    }

    setPaymentNotice(t('pay.complete'));

    let rzpResponse;
    try {
      rzpResponse = await paymentService.openRazorpayCheckout({
        ...checkoutPayload,
        prefill: {
          name: name.trim() || undefined,
        },
      });
    } catch (modalErr) {
      // The window can be closed after a UPI app has already taken the money
      await settleUnclearPayment(
        orderCtx,
        modalErr?.code === 'MODAL_DISMISSED'
          ? t('pay.savedNotPaid', { n: orderCtx.orderNumber })
          : modalErr?.message || t('pay.didNotGoThrough')
      );
      return;
    }

    setPaymentNotice(t('pay.verifying'));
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
          participantToken: orderCtx.participantToken,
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
          t('pay.notConfirmed')
      );
    }
  };

  /** Takes what was ordered out of the cart. Dishes added since then stay for a next order. */
  const removeOrderedFromCart = (draft) => {
    if (draft.fingerprint === cartFingerprint) {
      clearCart();
      return;
    }
    const sameLine = (a, b) =>
      a.itemId === b.menuItemId &&
      JSON.stringify(a.selectedAddOns || []) === JSON.stringify(b.selectedAddOns) &&
      (a.specialInstructions || '') === b.specialInstructions;
    for (const item of draft.order.items) {
      const line = cartItems.find((entry) => sameLine(entry, item));
      for (let i = 0; line && i < Math.min(item.quantity, line.quantity); i += 1) decrementLine(line.lineId);
    }
  };

  /** Places the order in `draft`, for the first time or again, and moves on to its next step. */
  const sendOrder = async (draft, { again = false } = {}) => {
    const { order } = draft;
    // Every order belongs to a group. Without one it would land on nobody's bill, so nothing is sent
    const joinGroup = async (options) => {
      const token = await ensureTableParticipant(options);
      if (!token) throw new Error(t('guest.joinFirst'));
      return token;
    };
    let participantToken;
    try {
      participantToken = await joinGroup();
    } catch (err) {
      // An order that may already have gone through stays on screen, to be asked about again
      if (!again) throw err;
      setErrorMessage(t('unsent.stillNoAnswer'));
      return;
    }
    // Saved first: after a refresh or a lost answer the same order is sent, not a second one
    writeCheckoutDraft(draft);

    let orderResult;
    try {
      try {
        orderResult = await customerService.createPublicOrder({ ...order, participantToken });
      } catch (err) {
        // Orders belong to this phone's guest in the table session. If staff closed the session
        // meanwhile, join the new one and send the same order again (same idempotency key).
        if (!customerService.isTableSessionEnded(err)) throw err;
        participantToken = await joinGroup({ forceNew: true });
        orderResult = await customerService.createPublicOrder({ ...order, participantToken });
      }
    } catch (err) {
      if (outcomeUnknown(err, again)) {
        setUnsentDraft(draft);
        if (again) setErrorMessage(t('unsent.stillNoAnswer'));
        return;
      }
      // The server refused it, so nothing was placed
      writeCheckoutDraft({ fingerprint: draft.fingerprint, key: draft.key });
      setUnsentDraft(null);
      throw err;
    }

    const createdSession = {
      cafeSlug: orderResult.order?.cafeSlug || order.cafeSlug,
      orderNumber: orderResult.order?.orderNumber,
      trackingToken: orderResult.trackingToken,
      participantToken,
      order: orderResult.order,
    };

    setActiveOrderSession(createdSession);
    setPendingOrderNumber(createdSession.orderNumber);
    removeOrderedFromCart(draft);
    writeCheckoutDraft(null);
    setUnsentDraft(null);
    writeGuestDetails({ name: order.customerName });

    // A retry can return an earlier order that was saved with the other payment method
    const paysLater = order.paymentMethod === 'pay_at_counter' || order.paymentMethod === 'upi';
    const needsOnlinePayment = isAwaitingOnlinePayment(createdSession.order);
    if (needsOnlinePayment && paysLater) {
      const switched = await customerService.switchOrderToCounter(createdSession);
      updateActiveOrderSnapshot(switched.order);
    }
    if (!needsOnlinePayment || paysLater) {
      navigate('/customer/order-confirmation', { replace: true });
      return;
    }

    await runRazorpayFlow(createdSession);
  };

  const showOrderError = (err) => {
    setBillLockedError(err?.data?.error?.code === 'BILLING_PARTY_PAID');
    setErrorMessage(guestError(err, t, t('checkout.submitFailed')));
    // A refused payment method usually means the owner changed the options: show the new ones
    if (err?.status === 409) refreshCafeSettings?.();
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

    if (unsent) {
      setIsSubmitting(true);
      try {
        await sendOrder(unsent, { again: true });
      } catch (err) {
        showOrderError(err);
      } finally {
        setIsSubmitting(false);
      }
      return;
    }

    if (cartItems.length === 0) {
      setErrorMessage(t('checkout.errEmpty'));
      return;
    }

    if (hasUnavailableItems) {
      setErrorMessage(t('checkout.errUnavailable'));
      return;
    }

    const trimmedName = name.trim();

    if (requireCustomerDetails && !trimmedName) {
      setIsEditingDetails(true);
      setErrorMessage(t('checkout.errName'));
      return;
    }

    const trimmedPhone = phone.trim();
    if ((trimmedPhone || notifyChannel) && !isValidMobile(trimmedPhone)) {
      setErrorMessage(t('checkout.errPhone'));
      return;
    }

    if (isOrderingClosed) {
      setErrorMessage(t('checkout.closedCartSaved'));
      return;
    }

    if (!qrCredentials?.cafeSlug || !qrCredentials?.qrToken) {
      setErrorMessage(t('checkout.errQr'));
      return;
    }

    setIsSubmitting(true);
    try {
      const check = await revalidateCartForCheckout();
      if (!check.ok) {
        setErrorMessage(check.message);
        return;
      }

      const orderPayload = {
        cafeSlug: qrCredentials.cafeSlug,
        qrToken: qrCredentials.qrToken,
        tableNumber: table?.number || qrCredentials.tableNumber,
        idempotencyKey: getIdempotencyKey(cartFingerprint),
        paymentMethod,
        customerName: trimmedName || undefined,
        hasAllergy,
        noteText: noteText.trim() || undefined,
        customerPhone: trimmedPhone || undefined,
        notifyChannel: trimmedPhone && notifyChannel ? notifyChannel : undefined,
        offerConsentLanguage: trimmedPhone && wantsOffers ? lang : undefined,
        couponCode: coupon?.code || undefined,
        loyaltyPoints: redeemPoints || undefined,
        loyaltyToken: redeemPoints ? redemption.token : undefined,
        items: cartItems.map((entry) => ({
          menuItemId: entry.itemId,
          quantity: entry.quantity,
          selectedAddOns: entry.selectedAddOns || [],
          specialInstructions: entry.specialInstructions || '',
        })),
      };

      await sendOrder({
        fingerprint: cartFingerprint,
        key: orderPayload.idempotencyKey,
        order: orderPayload,
        lines: cartItems.map((entry) => ({ quantity: entry.quantity, name: entry.item.name })),
      });
    } catch (err) {
      showOrderError(err);
    } finally {
      setIsSubmitting(false);
    }
  };

  if (!pendingOrder && !unsent && cartItems.length === 0) {
    return (
      <CustomerShell header={<CustomerTopBar backTo="/customer/menu" backLabel={t('common.menu')} />}>
        <div className="flex-1 flex flex-col items-center justify-center text-center gap-3 py-16">
          <h1 className="font-display font-semibold text-[26px] text-text">{t('checkout.nothing')}</h1>
          <p className="font-sans text-[14px] text-muted">{t('checkout.nothingHint')}</p>
          <Link
            to="/customer/menu"
            className="mt-2 h-12 px-6 inline-flex items-center rounded-full bg-primary text-surface font-sans font-semibold text-[14px]"
          >
            {t('common.browseMenu')}
          </Link>
        </div>
      </CustomerShell>
    );
  }

  const displayedTotalPaise = pendingOrder ? pendingOrder.order?.totalPaise || 0 : estTotalPaise;
  const displayedSubtotalPaise = pendingOrder ? pendingOrder.order?.subtotalPaise || 0 : subtotalPaise;
  const displayedTaxPaise = pendingOrder ? pendingOrder.order?.taxPaise || 0 : estTaxPaise;
  const displayedCoupon = pendingOrder
    ? pendingOrder.order?.couponCode
      ? { code: pendingOrder.order.couponCode, discountPaise: pendingOrder.order.discountPaise || 0 }
      : null
    : coupon && couponDiscountPaise > 0
      ? { code: coupon.code, discountPaise: couponDiscountPaise }
      : null;
  const displayedPoints = pendingOrder ? pendingOrder.order?.loyaltyPointsRedeemed || 0 : redeemPoints;

  const inputClass =
    'w-full bg-transparent font-sans text-[15px] leading-[22px] text-text placeholder:text-muted/70 focus:outline-none';
  const fieldClass =
    'w-full bg-surface rounded-lg px-4 py-3 flex flex-col gap-0.5 cursor-text shadow-card focus-within:ring-2 focus-within:ring-primary transition-shadow';

  const paymentOptions = [
    {
      id: 'razorpay',
      Icon: CreditCard,
      title: t('checkout.payOnline'),
      hint: t('checkout.payOnlineHint'),
    },
    {
      id: 'upi',
      Icon: Smartphone,
      title: t('checkout.payUpi'),
      hint: t('checkout.payUpiHint'),
    },
    {
      id: 'pay_at_counter',
      Icon: Store,
      title: t('checkout.payCounter'),
      hint: t('checkout.payCounterHint'),
    },
  ].filter((option) => allowedMethods.includes(option.id));

  const footer = (
    <div className="flex flex-col gap-2">
      <motion.button
        type="submit"
        form="checkout-form"
        disabled={isSubmitting || (!pendingOrder && !unsent && (hasUnavailableItems || isOrderingClosed))}
        whileTap={{ scale: isSubmitting ? 1 : 0.98 }}
        className="w-full h-14 rounded-full bg-primary text-surface shadow-lift px-6 flex items-center justify-center gap-2 font-sans font-semibold text-[15px] disabled:opacity-60 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
      >
        {isSubmitting ? (
          <>
            <RefreshCw className="w-4 h-4 animate-spin" />
            {t('checkout.processing')}
          </>
        ) : pendingOrder ? (
          t('checkout.retryPay', { amount: formatPaise(displayedTotalPaise) })
        ) : unsent ? (
          t('unsent.button')
        ) : isOrderingClosed ? (
          <>
            <Clock3 className="w-4 h-4" />
            {t('welcome.closed')}
          </>
        ) : payAfterMeal ? (
          t('checkout.sendToKitchen', { amount: formatPaise(displayedTotalPaise) })
        ) : paymentMethod === 'pay_at_counter' ? (
          t('checkout.placeOrder', { amount: formatPaise(displayedTotalPaise) })
        ) : paymentMethod === 'upi' ? (
          t('checkout.placeOrderUpi', { amount: formatPaise(displayedTotalPaise) })
        ) : (
          <>
            <Lock className="w-4 h-4" />
            {t('checkout.pay', { amount: formatPaise(displayedTotalPaise) })}
          </>
        )}
      </motion.button>
      <p className="text-center font-sans text-[11px] text-muted">
        {t('checkout.terms')}{' '}
        <button
          type="button"
          onClick={() => setPrivacyOpen(true)}
          className="underline underline-offset-2 text-primary rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          {t('privacy.link')}
        </button>
      </p>
    </div>
  );

  return (
    <CustomerShell
      header={
        <CustomerTopBar
          backTo={pendingOrder ? '/customer/order-tracking' : '/customer/cart'}
          backLabel={pendingOrder ? t('common.tracking') : t('common.cart')}
        />
      }
      footer={footer}
    >
      {/* Over the page, so nothing typed so far is lost */}
      <BottomSheet open={privacyOpen} onClose={closePrivacy} title={t('privacy.title')} labelId="privacy-title">
        <PrivacyNotice cafe={cafe} />
      </BottomSheet>
      <form id="checkout-form" onSubmit={handleSubmit} noValidate className="flex flex-col gap-5">
        <div className="flex flex-col gap-0.5">
          <h1 className="font-display font-semibold text-[30px] leading-[36px] text-text">
            {pendingOrder ? t('checkout.payFor', { n: pendingOrder.orderNumber }) : t('checkout.title')}
          </h1>
          <p className="font-sans text-[13px] text-muted">
            {[
              tableLabel,
              pendingOrder
                ? t('common.order', { n: pendingOrder.orderNumber })
                : totalItems === 1
                  ? t('common.item')
                  : t('common.items', { n: totalItems }),
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
        </div>

        <AnimatePresence>
          {isOrderingClosed && !pendingOrder && !unsent && (
            <motion.p
              key="closed"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="rounded-lg bg-warning px-4 py-3 font-sans text-[13px] leading-[19px] text-text"
            >
              {t('checkout.closedCartSaved')}
            </motion.p>
          )}
          {cartReviewNotice && !pendingOrder && !unsent && (
            <motion.p
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="rounded-lg bg-warning px-4 py-3 font-sans text-[13px] leading-[19px] text-text"
            >
              {cartReviewNotice}
            </motion.p>
          )}
          {(tableSession?.billingParty?.isPaidLocked || billLockedError) && !pendingOrder && !unsent && (
            <motion.div
              key="bill-paid-locked"
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className="rounded-lg bg-warning px-4 py-3 flex flex-col gap-2"
            >
              <p className="font-sans text-[13px] leading-[19px] text-text">
                Your current bill is already paid. Start a new bill before placing another order.
              </p>
              <button
                type="button"
                disabled={startingNewBill}
                onClick={async () => {
                  setStartingNewBill(true);
                  const res = await switchBillingParty({ mode: 'new_bill', kind: 'group' });
                  setStartingNewBill(false);
                  if (res?.ok) {
                    setBillLockedError(false);
                    setErrorMessage('');
                  }
                }}
                className="self-start h-9 px-4 rounded-full bg-primary text-surface font-sans font-semibold text-[12px] disabled:opacity-50"
              >
                {startingNewBill ? 'Creating new bill…' : 'Start a new bill'}
              </button>
            </motion.div>
          )}
          {errorMessage && (
            <motion.div
              key="error"
              role="alert"
              initial={{ opacity: 0, x: -6 }}
              animate={{ opacity: 1, x: [0, -6, 6, -3, 0] }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.4 }}
              className="rounded-lg bg-warning ring-1 ring-danger/25 px-4 py-3 flex items-start gap-2.5"
            >
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-danger" aria-hidden="true" />
              <div className="flex flex-col gap-1">
                <p className="font-sans text-[13px] leading-[19px] text-danger">{errorMessage}</p>
                {pendingOrder && (
                  <Link to="/customer/order-tracking" className="font-sans font-semibold text-[12px] text-primary underline w-fit">
                    {t('checkout.goTracking')}
                  </Link>
                )}
              </div>
            </motion.div>
          )}
          {paymentNotice && (
            <motion.div
              key="notice"
              initial={{ opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="rounded-lg bg-secondary px-4 py-3 flex items-center gap-2.5 text-primary"
            >
              <RefreshCw className="w-4 h-4 animate-spin shrink-0" aria-hidden="true" />
              <p className="font-sans text-[13px] leading-[19px]">{paymentNotice}</p>
            </motion.div>
          )}
        </AnimatePresence>

        {pendingOrder ? (
          <section className="rounded-lg bg-secondary p-4 flex flex-col gap-1.5">
            <div className="flex items-center gap-2 text-primary font-sans font-semibold text-[15px]">
              <CheckCircle2 className="w-4 h-4" />
              <span>{t('checkout.saved', { n: pendingOrder.orderNumber })}</span>
            </div>
            <p className="font-sans text-[13px] leading-[19px] text-primary/90">
              {t('checkout.completePayment')}
            </p>
          </section>
        ) : null}

        {unsent && !pendingOrder && (
          <section role="alert" className="rounded-lg bg-warning p-4 flex flex-col gap-2.5">
            <h2 className="font-display font-semibold text-[18px] leading-[24px] text-text">{t('unsent.title')}</h2>
            <p className="font-sans text-[14px] leading-[21px] text-text">{t('unsent.body')}</p>
            <ul className="pt-1 flex flex-col gap-1 font-sans font-semibold text-[14px] leading-[20px] text-text">
              {unsent.lines.map((line, index) => (
                <li key={index}>
                  {line.quantity} × {line.name}
                </li>
              ))}
            </ul>
          </section>
        )}

        {pendingOrder && !isSubmitting && (
          <OrderActions
            orderSession={pendingOrder}
            onChanged={() => navigate('/customer/order-confirmation', { replace: true })}
          />
        )}

        {!pendingOrder && !unsent && (
          <>
            <section className="flex flex-col gap-2.5" aria-label={t('checkout.details')}>
              <div className="flex items-baseline justify-between">
                <h2 className="font-display font-semibold text-[18px] text-text">{t('checkout.details')}</h2>
                {!requireCustomerDetails && isEditingDetails && (
                  <span className="font-sans text-[12px] text-muted">{t('common.optional')}</span>
                )}
              </div>
              {!isEditingDetails ? (
                <motion.div
                  initial={{ opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="w-full bg-surface rounded-lg px-4 py-3 flex items-center gap-3 shadow-card"
                >
                  <span
                    aria-hidden="true"
                    className="w-10 h-10 shrink-0 rounded-full bg-secondary text-primary flex items-center justify-center font-sans font-semibold text-[15px]"
                  >
                    {(name.trim() || '?').charAt(0).toUpperCase()}
                  </span>
                  <span className="flex-1 min-w-0 flex flex-col">
                    <span className="font-sans font-semibold text-[14px] leading-[20px] text-text truncate">
                      {name.trim() || t('checkout.guest')}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => setIsEditingDetails(true)}
                    disabled={isSubmitting}
                    className="shrink-0 px-3 py-1.5 rounded-full font-sans font-semibold text-[13px] text-primary hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    {t('checkout.change')}
                  </button>
                </motion.div>
              ) : (
                <>
              <label className={fieldClass}>
                <span className="font-sans text-[12px] text-muted">{t('checkout.name')}{requireCustomerDetails ? ' *' : ''}</span>
                <input
                  type="text"
                  autoComplete="name"
                  required={requireCustomerDetails}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={t('checkout.guest')}
                  disabled={isSubmitting}
                  className={inputClass}
                />
              </label>
              <p className="font-sans text-[11px] leading-[16px] text-muted px-1">
                {t('checkout.savedOnPhone')}
              </p>
                </>
              )}
              {(loyalty || messagingChannels.length > 0) && (
                <label className={fieldClass}>
                  <span className="font-sans text-[12px] text-muted">
                    {t('checkout.mobile')} · {t('checkout.mobileHint')}
                  </span>
                  <input
                    type="tel"
                    inputMode="tel"
                    autoComplete="tel"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="98765 43210"
                    disabled={isSubmitting}
                    className={inputClass}
                  />
                </label>
              )}
              {messagingChannels.length > 0 && (
                <div className="flex flex-col gap-2" role="radiogroup" aria-label={t('checkout.updates')}>
                  <span className="font-sans text-[12px] text-muted px-1">{t('checkout.updates')}</span>
                  <div className="flex flex-wrap gap-2">
                    {[
                      { id: '', label: t('checkout.updatesOff'), Icon: null },
                      ...messagingChannels.map((c) => ({
                        id: c,
                        label: c === 'whatsapp' ? 'WhatsApp' : 'SMS',
                        Icon: c === 'whatsapp' ? MessageCircle : Smartphone,
                      })),
                    ].map(({ id, label, Icon }) => {
                      const active = notifyChannel === id;
                      return (
                        <button
                          key={id || 'none'}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={isSubmitting}
                          onClick={() => setNotifyChannel(id)}
                          className={`h-10 px-4 rounded-full inline-flex items-center gap-1.5 font-sans font-semibold text-[13px] transition-colors ${
                            active ? 'bg-primary text-surface' : 'bg-surface text-text shadow-card hover:bg-secondary'
                          }`}
                        >
                          {Icon && <Icon className="w-4 h-4" />}
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              {(loyalty || messagingChannels.length > 0) && isValidMobile(phone) && (
                <label className="w-full bg-surface rounded-lg p-4 flex items-start gap-3 cursor-pointer shadow-card">
                  <input
                    type="checkbox"
                    checked={wantsOffers}
                    onChange={(e) => setWantsOffers(e.target.checked)}
                    disabled={isSubmitting}
                    className="w-5 h-5 mt-0.5 accent-primary shrink-0"
                  />
                  <span className="flex flex-col gap-0.5">
                    <span className="font-sans font-semibold text-[14px] leading-[20px] text-text">
                      {t('checkout.offers')}
                    </span>
                    <span className="font-sans text-[12px] leading-[18px] text-muted">{t('checkout.offersHint')}</span>
                  </span>
                </label>
              )}
              <motion.label
                whileTap={{ scale: 0.99 }}
                className={`w-full rounded-lg p-4 flex items-start gap-3 cursor-pointer transition-colors ${
                  hasAllergy ? 'bg-warning ring-1 ring-danger/30' : 'bg-surface shadow-card'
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
                    {t('checkout.allergyTitle')}
                  </span>
                  <span className="font-sans text-[12px] leading-[18px] text-muted">
                    {t('checkout.allergyBody')}
                  </span>
                </span>
              </motion.label>
              <label className={fieldClass}>
                <span className="font-sans text-[12px] text-muted">
                  {hasAllergy ? t('checkout.allergyDetails') : t('checkout.orderNote')}
                </span>
                <input
                  type="text"
                  maxLength={250}
                  value={noteText}
                  onChange={(e) => setNoteText(e.target.value)}
                  placeholder={
                    hasAllergy ? t('checkout.allergyPlaceholder') : t('checkout.orderNotePlaceholder')
                  }
                  disabled={isSubmitting}
                  className={inputClass}
                />
              </label>
            </section>

            <CouponBox
              cafeSlug={qrCredentials?.cafeSlug}
              subtotalPaise={subtotalPaise}
              applied={coupon}
              onApply={setCoupon}
              onRemove={() => setCoupon(null)}
              disabled={isSubmitting}
              offers={offers || []}
            />

            {loyalty && (
              <LoyaltyBox
                cafeSlug={qrCredentials?.cafeSlug}
                loyalty={loyalty}
                phone={phone}
                onPhoneChange={setPhone}
                payablePaise={afterCouponPaise}
                earnPoints={earnPoints}
                redemption={redeemPoints ? { ...redemption, points: redeemPoints } : null}
                onRedeem={setRedemption}
                onClearRedeem={() => setRedemption(null)}
                messaging={messaging}
                disabled={isSubmitting}
              />
            )}

            {payAfterMeal ? (
              <section
                aria-label={t('checkout.payment')}
                className="w-full rounded-lg bg-secondary p-4 flex items-start gap-3"
              >
                <span className="w-10 h-10 shrink-0 rounded-full bg-primary text-surface flex items-center justify-center">
                  <Receipt className="w-5 h-5" />
                </span>
                <span className="flex flex-col gap-0.5">
                  <span className="font-sans font-semibold text-[14px] leading-[20px] text-primary">
                    {t('checkout.payAfterTitle')}
                  </span>
                  <span className="font-sans text-[12px] leading-[18px] text-primary/80">
                    {t(
                      {
                        online: 'checkout.payAfterBodyOnline',
                        both: 'checkout.payAfterBodyBoth',
                      }[paymentMethodsSetting(cafe)] || 'checkout.payAfterBody'
                    )}
                  </span>
                </span>
              </section>
            ) : (
            <section className="flex flex-col gap-2.5" aria-label={t('checkout.payment')} role="radiogroup">
              <h2 className="font-display font-semibold text-[18px] text-text">{t('checkout.payment')}</h2>
              {paymentOptions.map(({ id, Icon, title, hint }) => {
                const active = paymentMethod === id;
                return (
                  <motion.button
                    key={id}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={isSubmitting}
                    onClick={() => setPaymentMethod(id)}
                    whileTap={{ scale: 0.98 }}
                    className={`relative w-full rounded-lg p-4 flex items-center gap-3 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                      active ? 'bg-secondary ring-2 ring-primary' : 'bg-surface shadow-card'
                    }`}
                  >
                    <span
                      className={`w-10 h-10 rounded-full flex items-center justify-center transition-colors ${
                        active ? 'bg-primary text-surface' : 'bg-background text-primary'
                      }`}
                    >
                      <Icon className="w-5 h-5" />
                    </span>
                    <span className="flex-1 flex flex-col">
                      <span className="font-sans font-semibold text-[14px] text-text">{title}</span>
                      <span className="font-sans text-[12px] leading-[17px] text-muted">{hint}</span>
                    </span>
                    <span
                      className={`w-5 h-5 rounded-full border-2 flex items-center justify-center ${
                        active ? 'border-primary' : 'border-border'
                      }`}
                      aria-hidden="true"
                    >
                      <AnimatePresence>
                        {active && (
                          <motion.span
                            initial={{ scale: 0 }}
                            animate={{ scale: 1 }}
                            exit={{ scale: 0 }}
                            className="w-2.5 h-2.5 rounded-full bg-primary"
                          />
                        )}
                      </AnimatePresence>
                    </span>
                  </motion.button>
                );
              })}
            </section>
            )}
          </>
        )}

        {(pendingOrder || !unsent) && (
        <section aria-label={t('bill.totalToPay')} className="w-full bg-surface rounded-lg p-4 flex flex-col gap-2 shadow-card">
          <div className="flex items-center justify-between font-sans text-[13px] text-muted">
            <span>{t('bill.itemTotal')}</span>
            <span className="text-text tabular">{formatPaise(displayedSubtotalPaise)}</span>
          </div>
          {displayedCoupon && (
            <div className="flex items-center justify-between font-sans text-[13px] text-success">
              <span>{t('bill.coupon', { code: displayedCoupon.code })}</span>
              <span className="tabular">−{formatPaise(displayedCoupon.discountPaise)}</span>
            </div>
          )}
          {displayedPoints > 0 && (
            <div className="flex items-center justify-between font-sans text-[13px] text-success">
              <span>{t('bill.points', { n: displayedPoints })}</span>
              <span className="tabular">−{formatPaise(displayedPoints * 100)}</span>
            </div>
          )}
          <div className="flex items-center justify-between font-sans text-[13px] text-muted">
            <span>{taxRateBps > 0 ? t('bill.taxesRate', { rate: formatTaxRateLabel(taxRateBps) }) : t('bill.taxes')}</span>
            <span className="text-text tabular">{formatPaise(displayedTaxPaise)}</span>
          </div>
          <div className="mt-1 pt-3 border-t border-dashed border-border flex items-center justify-between">
            <span className="font-sans font-semibold text-[15px] text-text">
              {payAfterMeal && !pendingOrder ? t('bill.addedToBill') : t('bill.totalToPay')}
            </span>
            <span className="font-display font-semibold text-[20px] text-text tabular">
              {formatPaise(displayedTotalPaise)}
            </span>
          </div>
        </section>
        )}
      </form>
    </CustomerShell>
  );
}

export default function CustomerCheckoutPage() {
  return (
    <CustomerQrGuard>
      <CheckoutContent />
    </CustomerQrGuard>
  );
}
