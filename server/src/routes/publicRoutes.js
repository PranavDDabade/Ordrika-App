import crypto from 'node:crypto';
import { Router } from 'express';
import {
  getWelcome,
  getPublicMenu,
  getPublicMenuItem,
  placePublicOrder,
  trackPublicOrder,
  requestAssistance,
  getPublicTableBill,
  postTableBillPayment,
  postVerifyTableBillPayment,
  postRefreshTableBillPayment,
  postTableBillUpi,
  createRazorpayOrderHandler,
  verifyRazorpayPaymentHandler,
  cancelOrder,
  extractBearerToken,
  refreshOrderPayment,
  submitFeedback,
  switchToCounterPayment,
  claimOrderUpi,
  validateCoupon,
  requestLoyaltyCodeHandler,
  verifyLoyaltyCodeHandler,
  joinTableSessionHandler,
  manageBillingPartyHandler,
  getTableSessionHandler,
  extractParticipantToken,
} from '../controllers/publicController.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import { extractQrToken } from '../services/qrService.js';

/**
 * Everyone on the cafe Wi-Fi shares one IP address, so limits are counted per table or per order.
 * A high per-IP cap still stops floods that use random tokens.
 */
function limitPerToken({ getToken, ipMax, ...options }) {
  const { windowMs, message } = options;
  return [
    createRateLimiter({ windowMs, message, max: ipMax }),
    createRateLimiter({
      keyGenerator: (req) => {
        const token = String(getToken(req) || '');
        return token
          ? crypto.createHash('sha256').update(token).digest('hex')
          : `ip:${req.ip || 'unknown'}`;
      },
      ...options,
    }),
  ];
}

const getTrackingToken = (req) => extractBearerToken(req.headers?.authorization);

export function createPublicRoutes(
  rateLimitOverrides = {},
  { razorpayGateway = null, razorpayConfig = {} } = {}
) {
  const router = Router({ mergeParams: true });

  const orderLimiter = limitPerToken({
    getToken: extractQrToken,
    ipMax: 400,
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'Too many order attempts. Please wait a moment before submitting again.',
    ...(rateLimitOverrides.orders || {}),
  });

  const trackingLimiter = limitPerToken({
    getToken: getTrackingToken,
    ipMax: 1500,
    windowMs: 60 * 1000,
    max: 60,
    message: 'Too many order tracking requests. Please slow down.',
    ...(rateLimitOverrides.tracking || {}),
  });

  const assistanceLimiter = limitPerToken({
    getToken: extractQrToken,
    ipMax: 200,
    windowMs: 10 * 60 * 1000,
    max: 15,
    message: 'Too many waiter assistance requests. Please wait before trying again.',
    ...(rateLimitOverrides.assistance || {}),
  });

  const paymentLimiter = limitPerToken({
    getToken: getTrackingToken,
    ipMax: 600,
    windowMs: 15 * 60 * 1000,
    max: 40,
    message: 'Too many payment requests. Please wait a moment before trying again.',
    ...(rateLimitOverrides.payments || {}),
  });

  // Joining is counted per table: a big group reloading the menu stays well under it
  const sessionJoinLimiter = limitPerToken({
    getToken: extractQrToken,
    ipMax: 400,
    windowMs: 10 * 60 * 1000,
    max: 60,
    message: 'Too many attempts to join this table. Please wait a moment.',
    ...(rateLimitOverrides.sessionJoin || {}),
  });
  const sessionViewLimiter = limitPerToken({
    getToken: extractParticipantToken,
    ipMax: 1500,
    windowMs: 60 * 1000,
    max: 60,
    message: 'Too many table session requests. Please slow down.',
    ...(rateLimitOverrides.sessionView || {}),
  });

  router.get('/welcome', getWelcome);
  router.post('/table-session/join', sessionJoinLimiter, joinTableSessionHandler);
  router.post('/table-session/party', sessionJoinLimiter, manageBillingPartyHandler);
  router.get('/table-session', sessionViewLimiter, getTableSessionHandler);
  router.get('/menu', getPublicMenu);
  router.get('/menu/:itemId', getPublicMenuItem);
  router.post('/orders', orderLimiter, placePublicOrder);
  router.get('/orders/:orderNumber', trackingLimiter, trackPublicOrder);
  router.post('/assistance', assistanceLimiter, requestAssistance);
  router.get('/bill', trackingLimiter, getPublicTableBill);
  router.post('/bill/payment', paymentLimiter, postTableBillPayment);
  router.post('/bill/payment/verify', paymentLimiter, postVerifyTableBillPayment);
  router.post('/bill/payment/refresh', paymentLimiter, postRefreshTableBillPayment);
  router.post('/bill/upi', paymentLimiter, postTableBillUpi);

  const couponLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 30,
    message: 'Too many coupon attempts. Please wait a moment.',
    ...(rateLimitOverrides.coupons || {}),
  });
  const loyaltyLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 10,
    message: 'Too many loyalty code requests. Please wait before trying again.',
    ...(rateLimitOverrides.loyalty || {}),
  });
  router.post('/coupons/validate', couponLimiter, validateCoupon);
  router.post('/loyalty/request-code', loyaltyLimiter, requestLoyaltyCodeHandler);
  router.post('/loyalty/verify', loyaltyLimiter, verifyLoyaltyCodeHandler);

  router.post(
    '/orders/:orderNumber/payment/razorpay',
    paymentLimiter,
    createRazorpayOrderHandler({ razorpayGateway, razorpayConfig })
  );
  router.post(
    '/orders/:orderNumber/payment/verify',
    paymentLimiter,
    verifyRazorpayPaymentHandler({ razorpayGateway, razorpayConfig })
  );

  router.post('/orders/:orderNumber/payment/refresh', paymentLimiter, refreshOrderPayment);
  router.post('/orders/:orderNumber/payment/counter', paymentLimiter, switchToCounterPayment);
  router.post('/orders/:orderNumber/upi', paymentLimiter, claimOrderUpi);
  router.post('/orders/:orderNumber/cancel', paymentLimiter, cancelOrder);
  router.post('/orders/:orderNumber/feedback', paymentLimiter, submitFeedback);

  return router;
}

export default createPublicRoutes();
