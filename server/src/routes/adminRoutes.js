import express, { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requireCafeAccess, requireRole } from '../middleware/rbac.js';
import {
  enforcePlanLimit,
  limitBasicReportRange,
  requireFeature,
  requireSubscription,
} from '../middleware/subscription.js';
import * as adminController from '../controllers/adminController.js';
import {
  getBillingPartyBill,
  getGroupBill,
  getTableSession,
  postCloseTableSession,
  postMarkPartyPaid,
  postTableSessionClosing,
} from '../controllers/tableSessionController.js';

const router = Router();

// Base protection: authenticated cafe owner or manager with a running trial or subscription.
// Billing pages use /api/subscriptions, which stays open after a subscription ends.
router.use(protect, requireCafeAccess, requireRole('owner', 'manager'), requireSubscription);

// Areas that depend on the plan
router.use(['/orders', '/counter', '/tables/:tableId/orders'], requireFeature('order_management'));
router.use(['/menu', '/categories'], requireFeature('menu_management'));
router.use(['/qr-codes', '/tables/:tableId/qr-code'], requireFeature('qr_ordering'));
router.use('/reports', requireFeature('sales_reports'), limitBasicReportRange);

// Dashboard
router.get('/dashboard', adminController.getDashboard);

// Orders (stats before :orderNumber!)
router.get('/orders/stats', adminController.getOrderStats);
router.get('/orders', adminController.getOrders);
router.get('/orders/:orderNumber', adminController.getOrder);
router.patch('/orders/:orderNumber/status', adminController.patchOrderStatus);
router.post('/orders/:orderNumber/refund', adminController.postOrderRefund);
router.post('/orders/:orderNumber/counter-refund', adminController.postCounterRefund);
router.post('/orders/:orderNumber/refunds', requireRole('owner'), adminController.postOrderRefunds);
router.get('/bills/:partyId', requireFeature('order_management'), getGroupBill);
router.get('/upi-payments', requireFeature('order_management'), adminController.getUpiPayments);
router.post('/upi-payments/:paymentId/confirm', requireFeature('order_management'), adminController.postConfirmUpiPayment);
router.post('/upi-payments/:paymentId/reject', requireFeature('order_management'), adminController.postRejectUpiPayment);

// Takeaway and counter orders, which have no table. Cancelling and refunds use the routes above.
router.get('/counter/menu', adminController.getCounterMenu);
router.post('/counter/total', adminController.postCounterOrderTotal);
router.post('/counter/orders', adminController.postCounterOrder);
router.post('/counter/orders/:orderNumber/pay', adminController.postCounterOrderPayment);
router.post('/counter/orders/:orderNumber/hand-over', adminController.postCounterOrderHandOver);

// Customer feedback
router.get('/feedback', adminController.getFeedback);

// Menu
router.get('/menu', adminController.getMenu);
router.post('/menu', adminController.postMenu);
router.get('/menu/:itemId', adminController.getMenuItem);
router.patch('/menu/:itemId', adminController.patchMenuItem);
router.delete('/menu/:itemId', adminController.deleteMenuItem);
router.patch('/menu/:itemId/availability', adminController.patchMenuAvailability);

// Categories (reorder before :categoryId!)
router.patch('/categories/reorder', adminController.patchReorderCategories);
router.get('/categories', adminController.getCategories);
router.post('/categories', adminController.postCategory);
router.patch('/categories/:categoryId', adminController.patchCategory);
router.delete('/categories/:categoryId', adminController.deleteCategory);

// Tables & Assignments
router.get('/tables', adminController.getTables);
router.post('/tables', enforcePlanLimit('maxTables'), adminController.postTable);
router.get('/tables/:tableId', adminController.getTable);
router.patch('/tables/:tableId', adminController.patchTable);
router.delete('/tables/:tableId', adminController.deleteTable);
router.patch('/tables/:tableId/assignment', adminController.patchTableAssignment);
// Table sessions: owners and managers may also close a table that still has open items (audited)
router.post('/tables/:tableId/orders', adminController.postTableOrder);
router.get('/tables/:tableId/session', getTableSession);
router.get('/tables/:tableId/parties/:partyId/bill', getBillingPartyBill);
router.post('/tables/:tableId/parties/:partyId/pay', postMarkPartyPaid);
router.post('/tables/:tableId/session/close', postCloseTableSession);
router.post('/tables/:tableId/session/closing', postTableSessionClosing);

// QR Codes
router.get('/qr-codes', adminController.getQrCodes);
router.get('/tables/:tableId/qr-code', adminController.getTableQrCode);
router.post('/tables/:tableId/qr-code/regenerate', adminController.postRegenerateQrCode);
router.post('/tables/:tableId/qr-code/revoke', adminController.postRevokeQrCode);

// Staff
router.get('/staff', adminController.getStaff);
router.post(
  '/staff/invitations',
  enforcePlanLimit('maxStaff'),
  adminController.postStaffInvitation
);
router.post('/staff/:userId/invitation/resend', adminController.postResendStaffInvitation);
router.patch('/staff/:userId', adminController.patchStaffMember);
router.patch('/staff/:userId/status', adminController.patchStaffStatus);

// Reports
router.get('/reports/overview', adminController.getReportsOverview);
router.get('/reports/revenue', adminController.getRevenueReport);
router.get('/reports/orders', adminController.getOrdersReport);
router.get(
  '/reports/popular-items',
  requireFeature('analytics', 'advanced'),
  adminController.getPopularItemsReport
);

// Settings (profile & tax are strictly owner-only)
router.get('/settings', adminController.getSettings);
router.patch('/settings/profile', requireRole('owner'), adminController.patchProfileSettings);
router.patch('/settings/business-hours', adminController.patchBusinessHours);
router.patch('/settings/preferences', adminController.patchPreferences);
router.patch('/settings/tax', requireRole('owner'), adminController.patchTaxSettings);
router.patch('/settings/invoices', requireRole('owner'), adminController.patchInvoiceSettings);
// Records a cafe has to keep, so not tied to the paid reports
router.get('/invoices', adminController.getTaxInvoices);
router.patch('/settings/branding', requireRole('owner'), adminController.patchBrandingSettings);
router.patch('/settings/loyalty', requireRole('owner'), adminController.patchLoyaltySettings);
router.patch('/settings/notifications', requireRole('owner'), adminController.patchNotificationSettings);
router.get('/settings/whatsapp', adminController.getWhatsapp);
router.post('/settings/whatsapp', requireRole('owner'), adminController.postWhatsapp);
router.post('/settings/whatsapp/check', requireRole('owner'), adminController.postWhatsappCheck);
router.delete('/settings/whatsapp', requireRole('owner'), adminController.deleteWhatsapp);

// Image uploads (menu photos, logo): raw image bytes, resized in the browser first
router.post(
  '/assets',
  express.raw({ type: ['image/webp', 'image/jpeg', 'image/png'], limit: '1100kb' }),
  adminController.postAsset
);

// Coupons
router.get('/coupons', adminController.getCoupons);
router.post('/coupons', adminController.postCoupon);
router.patch('/coupons/:couponId', adminController.patchCoupon);
router.delete('/coupons/:couponId', adminController.deleteCoupon);

// Loyalty members
router.get('/loyalty/members', adminController.getLoyaltyMembers);

// Guest privacy: finding and deleting one guest's details
router.post('/privacy/guests/find', requireRole('owner'), adminController.postFindGuest);
router.post('/privacy/guests/stop-offers', requireRole('owner'), adminController.postStopGuestOffers);
router.post('/privacy/guests/delete', requireRole('owner'), adminController.postDeleteGuest);
router.delete('/privacy/orders/:orderNumber', requireRole('owner'), adminController.deleteOrderGuest);

export default router;
