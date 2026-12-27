import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requireCafeAccess, requireRole } from '../middleware/rbac.js';
import { requireFeature, requireSubscription } from '../middleware/subscription.js';
import {
  getWaiterTables,
  getWaiterReadyOrders,
  getWaiterOrder,
  patchServeWaiterOrder,
  getWaiterAssistance,
  patchAcknowledgeWaiterAssistance,
  getWaiterDashboardStats,
  patchCompleteWaiterOrder,
  patchCancelWaiterOrder,
  getWaiterMenu,
  postWaiterOrder,
  patchResolveWaiterAssistance,
  postClearWaiterTable,
  getWaiterUpiPayments,
  postConfirmWaiterUpiPayment,
  postRejectWaiterUpiPayment,
} from '../controllers/waiterController.js';
import {
  getBillingPartyBill,
  getTableSession,
  postCloseTableSession,
  postMarkPartyPaid,
  postTableSessionClosing,
} from '../controllers/tableSessionController.js';

const router = Router();

// Strictly protect all Waiter routes: authenticated + cafe tenant + waiter role only
router.use(
  protect,
  requireCafeAccess,
  requireRole('waiter'),
  requireSubscription,
  requireFeature('waiter_dashboard')
);

router.get('/menu', getWaiterMenu);
router.get('/tables', getWaiterTables);
router.post('/tables/:tableId/orders', postWaiterOrder);
router.get('/ready-orders', getWaiterReadyOrders);
router.get('/orders/:orderNumber', getWaiterOrder);
router.patch('/orders/:orderNumber/serve', patchServeWaiterOrder);
router.patch('/orders/:orderNumber/complete', patchCompleteWaiterOrder);
router.patch('/orders/:orderNumber/cancel', patchCancelWaiterOrder);
router.post('/tables/:tableId/clear', postClearWaiterTable);
router.get('/tables/:tableId/session', getTableSession);
router.get('/tables/:tableId/parties/:partyId/bill', getBillingPartyBill);
router.post('/tables/:tableId/parties/:partyId/pay', postMarkPartyPaid);
router.post('/tables/:tableId/session/close', postCloseTableSession);
router.post('/tables/:tableId/session/closing', postTableSessionClosing);
router.get('/assistance', getWaiterAssistance);
router.patch('/assistance/:requestId/acknowledge', patchAcknowledgeWaiterAssistance);
router.patch('/assistance/:requestId/resolve', patchResolveWaiterAssistance);
router.get('/stats', getWaiterDashboardStats);
router.get('/upi-payments', getWaiterUpiPayments);
router.post('/upi-payments/:paymentId/confirm', postConfirmWaiterUpiPayment);
router.post('/upi-payments/:paymentId/reject', postRejectWaiterUpiPayment);

export default router;
