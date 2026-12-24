import { Router } from 'express';
import { protect } from '../middleware/auth.js';
import { requireCafeAccess, requireRole } from '../middleware/rbac.js';
import { requireFeature, requireSubscription } from '../middleware/subscription.js';
import {
  getKitchenOrders,
  getKitchenHistory,
  getKitchenOrder,
  patchKitchenOrderStatus,
  getKitchenDashboardStats,
  patchKitchenOrderReject,
  getKitchenMenu,
  patchKitchenMenuStock,
} from '../controllers/kitchenController.js';

const router = Router();

// Strictly protect all Kitchen routes: authenticated + cafe tenant + kitchen role only
router.use(
  protect,
  requireCafeAccess,
  requireRole('kitchen'),
  requireSubscription,
  requireFeature('kitchen_dashboard')
);

router.get('/stats', getKitchenDashboardStats);
router.get('/orders/history', getKitchenHistory);
router.get('/orders', getKitchenOrders);
router.get('/orders/:orderNumber', getKitchenOrder);
router.patch('/orders/:orderNumber/status', patchKitchenOrderStatus);
router.patch('/orders/:orderNumber/reject', patchKitchenOrderReject);
router.get('/menu', getKitchenMenu);
router.patch('/menu/:itemId/stock', patchKitchenMenuStock);

export default router;
