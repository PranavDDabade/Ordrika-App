import * as platformService from '../services/platformService.js';

function asyncHandler(fn, statusCode = 200) {
  return async (req, res, next) => {
    try {
      const data = await fn(req);
      return res.status(statusCode).json({ ok: true, data });
    } catch (err) {
      return next(err);
    }
  };
}

// Overview
export const getOverview = asyncHandler((req) =>
  platformService.getPlatformOverview({ actor: req.user })
);

// Cafes
export const getCafes = asyncHandler((req) =>
  platformService.listPlatformCafes({ query: req.query })
);
export const getCafeDetails = asyncHandler((req) =>
  platformService.getPlatformCafeDetails({ cafeId: req.params.cafeId })
);
export const patchCafeStatus = asyncHandler((req) =>
  platformService.updatePlatformCafeStatus({
    cafeId: req.params.cafeId,
    actor: req.user,
    body: req.body,
  })
);

// Subscription Plans
export const getSubscriptionPlans = asyncHandler((req) =>
  platformService.listSubscriptionPlans({ query: req.query })
);
export const postSubscriptionPlan = asyncHandler(
  (req) =>
    platformService.createSubscriptionPlan({
      actor: req.user,
      body: req.body,
    }),
  201
);
export const getSubscriptionPlan = asyncHandler((req) =>
  platformService.getSubscriptionPlan({ planId: req.params.planId })
);
export const patchSubscriptionPlan = asyncHandler((req) =>
  platformService.updateSubscriptionPlan({
    actor: req.user,
    planId: req.params.planId,
    body: req.body,
  })
);
export const deleteSubscriptionPlan = asyncHandler((req) =>
  platformService.deleteSubscriptionPlan({ actor: req.user, planId: req.params.planId })
);
export const patchSubscriptionPlanStatus = asyncHandler((req) =>
  platformService.updateSubscriptionPlanStatus({
    actor: req.user,
    planId: req.params.planId,
    isActive: req.body?.isActive,
  })
);

// Subscription overview, payments, audit and settings
export const getSubscriptionOverview = asyncHandler(() => platformService.getSubscriptionOverview());
export const getSubscriptionPayments = asyncHandler((req) =>
  platformService.listSubscriptionPayments({ query: req.query })
);
export const getSubscriptionAuditLogs = asyncHandler((req) =>
  platformService.listSubscriptionAuditLogs({ query: req.query })
);
export const getBillingSettings = asyncHandler(() => platformService.readBillingSettings());
export const patchBillingSettings = asyncHandler((req) =>
  platformService.updateBillingSettings({ actor: req.user, body: req.body })
);

// Manual subscription actions; each needs a reason and is written to the audit log
const subscriptionAction = (run) =>
  asyncHandler((req) =>
    run({ subscriptionId: req.params.subscriptionId, actor: req.user, body: req.body || {} })
  );
export const postExtendSubscription = subscriptionAction(platformService.extendSubscription);
export const postActivateSubscription = subscriptionAction(platformService.activateSubscription);
export const postChangeSubscriptionPlan = subscriptionAction(platformService.changeSubscriptionPlan);
export const postCancelSubscription = subscriptionAction(platformService.cancelSubscription);
export const postSuspendSubscription = subscriptionAction(platformService.suspendSubscription);
export const postReactivateSubscription = subscriptionAction(platformService.reactivateSubscription);
export const postComplimentarySubscription = subscriptionAction(platformService.grantComplimentary);

// Subscriptions
export const getSubscriptions = asyncHandler((req) =>
  platformService.listSubscriptions({ query: req.query })
);
export const getSubscriptionDetails = asyncHandler((req) =>
  platformService.getSubscriptionDetails({ subscriptionId: req.params.subscriptionId })
);
export const postAssignCafeSubscription = asyncHandler(
  (req) =>
    platformService.assignCafeSubscription({
      cafeId: req.params.cafeId,
      actor: req.user,
      body: req.body,
    }),
  201
);
export const patchSubscription = asyncHandler((req) =>
  platformService.updateSubscription({
    subscriptionId: req.params.subscriptionId,
    actor: req.user,
    body: req.body,
  })
);
export const patchSubscriptionStatus = asyncHandler((req) =>
  platformService.updateSubscriptionStatus({
    subscriptionId: req.params.subscriptionId,
    actor: req.user,
    body: req.body,
  })
);

// Platform Users
export const getPlatformUsers = asyncHandler((req) =>
  platformService.listPlatformUsers({ actor: req.user, query: req.query })
);
export const getPlatformUserDetails = asyncHandler((req) =>
  platformService.getPlatformUserDetails({ actor: req.user, userId: req.params.userId })
);
export const postPlatformUserInvitation = asyncHandler(
  (req) =>
    platformService.invitePlatformUser({
      actor: req.user,
      body: req.body,
    }),
  201
);
export const patchPlatformUserStatus = asyncHandler((req) =>
  platformService.updatePlatformUserStatus({
    actor: req.user,
    userId: req.params.userId,
    body: req.body,
  })
);

// Revenue (super_admin only)
export const getRevenueOverview = asyncHandler((req) =>
  platformService.getPlatformRevenueOverview({ query: req.query })
);
export const getRevenueByCafe = asyncHandler((req) =>
  platformService.getPlatformRevenueByCafe({ query: req.query })
);
export const getRevenuePayments = asyncHandler((req) =>
  platformService.listPlatformPayments({ query: req.query })
);

// Audit Logs
export const getAuditLogs = asyncHandler((req) =>
  platformService.listPlatformAuditLogs({ actor: req.user, query: req.query })
);
export const getAuditLogDetails = asyncHandler((req) =>
  platformService.getPlatformAuditLogDetails({ actor: req.user, eventId: req.params.eventId })
);
