import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requirePlatformRole } from '../middleware/rbac.js';
import * as platformController from '../controllers/platformController.js';

const router = Router();

// Base protection: strictly platform roles (super_admin or support_admin with cafeId === null)
router.use(protect, requirePlatformRole('super_admin', 'support_admin'));

const superAdminOnly = requirePlatformRole('super_admin');

// Overview
router.get('/overview', platformController.getOverview);

// Cafes
router.get('/cafes', platformController.getCafes);
router.get('/cafes/:cafeId', platformController.getCafeDetails);
router.patch('/cafes/:cafeId/status', superAdminOnly, platformController.patchCafeStatus);

// Subscription Plans
router.get('/subscription-plans', platformController.getSubscriptionPlans);
router.post('/subscription-plans', superAdminOnly, platformController.postSubscriptionPlan);
router.get('/subscription-plans/:planId', platformController.getSubscriptionPlan);
router.patch('/subscription-plans/:planId', superAdminOnly, platformController.patchSubscriptionPlan);
router.delete('/subscription-plans/:planId', superAdminOnly, platformController.deleteSubscriptionPlan);
router.patch(
  '/subscription-plans/:planId/status',
  superAdminOnly,
  platformController.patchSubscriptionPlanStatus
);

// Subscription overview, payments, audit and settings (before :subscriptionId!)
router.get('/subscriptions/overview', superAdminOnly, platformController.getSubscriptionOverview);
router.get('/subscriptions/payments', superAdminOnly, platformController.getSubscriptionPayments);
router.get('/subscriptions/audit-logs', superAdminOnly, platformController.getSubscriptionAuditLogs);
router.get('/subscriptions/settings', superAdminOnly, platformController.getBillingSettings);
router.patch('/subscriptions/settings', superAdminOnly, platformController.patchBillingSettings);

// Manual subscription actions
router.post('/subscriptions/:subscriptionId/extend', superAdminOnly, platformController.postExtendSubscription);
router.post('/subscriptions/:subscriptionId/activate', superAdminOnly, platformController.postActivateSubscription);
router.post('/subscriptions/:subscriptionId/change-plan', superAdminOnly, platformController.postChangeSubscriptionPlan);
router.post('/subscriptions/:subscriptionId/cancel', superAdminOnly, platformController.postCancelSubscription);
router.post('/subscriptions/:subscriptionId/suspend', superAdminOnly, platformController.postSuspendSubscription);
router.post('/subscriptions/:subscriptionId/reactivate', superAdminOnly, platformController.postReactivateSubscription);
router.post('/subscriptions/:subscriptionId/complimentary', superAdminOnly, platformController.postComplimentarySubscription);

// Cafe Subscriptions
router.get('/subscriptions', platformController.getSubscriptions);
router.get('/subscriptions/:subscriptionId', platformController.getSubscriptionDetails);
router.post(
  '/cafes/:cafeId/subscription',
  superAdminOnly,
  platformController.postAssignCafeSubscription
);
router.patch('/subscriptions/:subscriptionId', superAdminOnly, platformController.patchSubscription);
router.patch(
  '/subscriptions/:subscriptionId/status',
  superAdminOnly,
  platformController.patchSubscriptionStatus
);

// Platform & Directory Users
router.get('/users', platformController.getPlatformUsers);
router.get('/users/:userId', platformController.getPlatformUserDetails);
router.post('/users/invitations', superAdminOnly, platformController.postPlatformUserInvitation);
router.patch('/users/:userId/status', superAdminOnly, platformController.patchPlatformUserStatus);

// Platform Revenue & Central Payment Volume (strictly super_admin only)
router.get('/revenue/overview', superAdminOnly, platformController.getRevenueOverview);
router.get('/revenue/by-cafe', superAdminOnly, platformController.getRevenueByCafe);
router.get('/revenue/payments', superAdminOnly, platformController.getRevenuePayments);

// Audit Logs (immutable reads; support_admin filtered from sensitive platform mutations)
router.get('/audit-logs', platformController.getAuditLogs);
router.get('/audit-logs/:eventId', platformController.getAuditLogDetails);

export default router;
