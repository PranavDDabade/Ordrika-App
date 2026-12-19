import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requireCafeAccess, requireRole } from '../middleware/rbac.js';
import {
  getWaiterTables,
  getWaiterReadyOrders,
  getWaiterOrder,
  patchServeWaiterOrder,
  getWaiterAssistance,
  patchAcknowledgeWaiterAssistance,
  getWaiterDashboardStats,
} from '../controllers/waiterController.js';

const router = Router();

// Strictly protect all Waiter routes: authenticated + cafe tenant + waiter role only
router.use(protect, requireCafeAccess, requireRole('waiter'));

router.get('/tables', getWaiterTables);
router.get('/ready-orders', getWaiterReadyOrders);
router.get('/orders/:orderNumber', getWaiterOrder);
router.patch('/orders/:orderNumber/serve', patchServeWaiterOrder);
router.get('/assistance', getWaiterAssistance);
router.patch('/assistance/:requestId/acknowledge', patchAcknowledgeWaiterAssistance);
router.get('/stats', getWaiterDashboardStats);

export default router;
