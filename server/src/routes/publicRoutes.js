import { Router } from 'express';
import {
  getWelcome,
  getPublicMenu,
  getPublicMenuItem,
  placePublicOrder,
  trackPublicOrder,
  requestAssistance,
  submitOrderFeedback,
  createRazorpayOrderHandler,
  verifyRazorpayPaymentHandler,
} from '../controllers/publicController.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

export function createPublicRoutes(
  rateLimitOverrides = {},
  { razorpayGateway = null, razorpayConfig = {} } = {}
) {
  const router = Router({ mergeParams: true });

  const orderLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 30,
    message: 'Too many order attempts. Please wait a moment before submitting again.',
    ...(rateLimitOverrides.orders || {}),
  });

  const trackingLimiter = createRateLimiter({
    windowMs: 60 * 1000,
    max: 60,
    message: 'Too many order tracking requests. Please slow down.',
    ...(rateLimitOverrides.tracking || {}),
  });

  const assistanceLimiter = createRateLimiter({
    windowMs: 10 * 60 * 1000,
    max: 15,
    message: 'Too many waiter assistance requests. Please wait before trying again.',
    ...(rateLimitOverrides.assistance || {}),
  });

  const paymentLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 40,
    message: 'Too many payment requests. Please wait a moment before trying again.',
    ...(rateLimitOverrides.payments || {}),
  });

  router.get('/welcome', getWelcome);
  router.get('/menu', getPublicMenu);
  router.get('/menu/:itemId', getPublicMenuItem);
  router.post('/orders', orderLimiter, placePublicOrder);
  router.get('/orders/:orderNumber', trackingLimiter, trackPublicOrder);
  router.post('/assistance', assistanceLimiter, requestAssistance);
  router.post('/orders/:orderNumber/feedback', trackingLimiter, submitOrderFeedback);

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

  return router;
}

export default createPublicRoutes();
