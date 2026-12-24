import * as billing from '../services/subscription/subscriptionBillingService.js';
import {
  listNotifications,
  markNotificationsRead,
} from '../services/subscription/subscriptionNotificationService.js';

function handler(fn, statusCode = 200) {
  return async (req, res, next) => {
    try {
      return res.status(statusCode).json({ ok: true, data: await fn(req) });
    } catch (err) {
      return next(err);
    }
  };
}

/** Owner actions always use the cafe of the signed-in user, never an id from the request. */
const ownerContext = (req) => ({
  cafe: req.cafe,
  user: req.user,
  body: req.body || {},
  gatewayOptions: req.app.locals.gatewayOptions,
});

export const getPlans = handler(() => billing.listPublicPlans());
export const getPlan = handler((req) => billing.getPublicPlan({ planId: req.params.planId }));
export const getAccess = handler((req) => billing.getAccessSummary({ cafeId: req.cafeId }));
export const getMine = handler((req) => billing.getMySubscription({ cafeId: req.cafeId }));
export const getPayments = handler((req) =>
  billing.getPaymentHistory({ cafeId: req.cafeId, query: req.query })
);
export const getNotifications = handler((req) => listNotifications({ cafeId: req.cafeId }));
export const patchNotificationsRead = handler((req) => markNotificationsRead({ cafeId: req.cafeId }));
export const getQuote = handler((req) => billing.getQuote({ cafeId: req.cafeId, query: req.query }));
export const postOrder = handler((req) => billing.createSubscriptionOrder(ownerContext(req)), 201);
export const postRenew = handler((req) => billing.createRenewalOrder(ownerContext(req)), 201);
export const postVerify = handler((req) => billing.verifySubscriptionPayment(ownerContext(req)));
export const postOutcome = handler((req) => billing.reportPaymentOutcome(ownerContext(req)));
export const postCancel = handler((req) => billing.cancelMySubscription(ownerContext(req)));
