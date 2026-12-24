import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requireCafeAccess, requireRole } from '../middleware/rbac.js';
import { createRateLimiter } from '../middleware/rateLimit.js';
import * as controller from '../controllers/subscriptionController.js';

/** Billing stays reachable after a subscription ends, so requireSubscription is not used here. */
export function createSubscriptionRoutes({ payments: paymentLimit = {} } = {}) {
  const router = Router();
  const paymentLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 40,
    keyGenerator: (req) => `subscription:${req.user._id}`,
    message: 'Too many payment requests. Please wait a few minutes and try again.',
    ...paymentLimit,
  });

  router.get('/plans', controller.getPlans);
  router.get('/plans/:planId', controller.getPlan);

  router.use(protect, requireCafeAccess);
  router.get('/access', controller.getAccess);

  router.use(requireRole('owner', 'manager'));
  router.get('/my-subscription', controller.getMine);
  router.get('/payment-history', controller.getPayments);
  router.get('/notifications', controller.getNotifications);
  router.patch('/notifications/read', controller.patchNotificationsRead);

  // Money and cancellation: owner only
  router.use(requireRole('owner'));
  router.get('/quote', controller.getQuote);
  router.post('/create-order', paymentLimiter, controller.postOrder);
  router.post('/renew', paymentLimiter, controller.postRenew);
  router.post('/verify-payment', paymentLimiter, controller.postVerify);
  router.post('/payment-outcome', paymentLimiter, controller.postOutcome);
  router.post('/cancel', paymentLimiter, controller.postCancel);

  return router;
}
