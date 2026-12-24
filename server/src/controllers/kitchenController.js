import {
  listActiveKitchenOrders,
  listKitchenOrderHistory,
  getKitchenOrderDetails,
  updateKitchenOrderStatus,
  getKitchenStats,
  rejectKitchenOrder,
  listKitchenMenu,
  updateKitchenMenuStock,
} from '../services/kitchenService.js';

export async function getKitchenOrders(req, res, next) {
  try {
    const data = await listActiveKitchenOrders({
      cafeId: req.cafeId,
      query: req.query,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getKitchenHistory(req, res, next) {
  try {
    const data = await listKitchenOrderHistory({
      cafeId: req.cafeId,
      query: req.query,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getKitchenOrder(req, res, next) {
  try {
    const data = await getKitchenOrderDetails({
      cafeId: req.cafeId,
      orderNumber: req.params.orderNumber,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function patchKitchenOrderStatus(req, res, next) {
  try {
    const data = await updateKitchenOrderStatus({
      cafeId: req.cafeId,
      cafeName: req.cafe?.name,
      user: req.user,
      orderNumber: req.params.orderNumber,
      nextStatus: req.body?.status,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getKitchenDashboardStats(req, res, next) {
  try {
    const data = await getKitchenStats({
      cafeId: req.cafeId,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function patchKitchenOrderReject(req, res, next) {
  try {
    const data = await rejectKitchenOrder({
      ...req.app.locals.gatewayOptions,
      cafeId: req.cafeId,
      cafeName: req.cafe?.name,
      user: req.user,
      orderNumber: req.params.orderNumber,
      body: req.body || {},
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getKitchenMenu(req, res, next) {
  try {
    const data = await listKitchenMenu({ cafeId: req.cafeId });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function patchKitchenMenuStock(req, res, next) {
  try {
    const data = await updateKitchenMenuStock({
      cafeId: req.cafeId,
      cafeName: req.cafe?.name,
      user: req.user,
      itemId: req.params.itemId,
      body: req.body || {},
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}
