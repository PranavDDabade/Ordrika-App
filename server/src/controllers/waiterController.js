import {
  listWaiterTables,
  listWaiterReadyOrders,
  getWaiterOrderDetails,
  serveWaiterOrder,
  listWaiterAssistance,
  acknowledgeWaiterAssistance,
  getWaiterStats,
} from '../services/waiterService.js';
import { getStaffMenu } from '../services/menuService.js';
import { createStaffOrder } from '../services/staffOrderService.js';
import {
  cancelStaffOrder,
  clearTable,
  completeServedOrder,
  resolveWaiterAssistance,
} from '../services/orderLifecycleService.js';
import {
  confirmUpiPayment,
  listUpiPayments,
  rejectUpiPayment,
} from '../services/upiPaymentService.js';

function waiterAction(run) {
  return async (req, res, next) => {
    try {
      const data = await run({
        ...req.params,
        cafeId: req.cafeId,
        cafeName: req.cafe?.name,
        user: req.user,
        body: req.body,
        gatewayOptions: req.app.locals.gatewayOptions,
      });
      return res.status(200).json({ ok: true, data });
    } catch (err) {
      return next(err);
    }
  };
}

export const patchCompleteWaiterOrder = waiterAction(completeServedOrder);
export const postClearWaiterTable = waiterAction(clearTable);
export const patchCancelWaiterOrder = waiterAction(cancelStaffOrder);
export const getWaiterMenu = waiterAction(getStaffMenu);

export async function postWaiterOrder(req, res, next) {
  try {
    const { created, order } = await createStaffOrder({
      cafeId: req.cafeId,
      cafeName: req.cafe?.name,
      user: req.user,
      tableId: req.params.tableId,
      body: req.body,
    });
    return res
      .status(created ? 201 : 200)
      .json({ ok: true, idempotentReplay: !created, data: { order } });
  } catch (err) {
    return next(err);
  }
}
export const patchResolveWaiterAssistance = waiterAction(resolveWaiterAssistance);

// Direct UPI payments waiting for staff to check
export async function getWaiterUpiPayments(req, res, next) {
  try {
    const data = await listUpiPayments({ cafeId: req.cafeId, user: req.user, query: req.query });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}
export const postConfirmWaiterUpiPayment = waiterAction(({ paymentId, ...rest }) =>
  confirmUpiPayment({ ...rest, paymentId })
);
export const postRejectWaiterUpiPayment = waiterAction(({ paymentId, ...rest }) =>
  rejectUpiPayment({ ...rest, paymentId })
);

export async function getWaiterTables(req, res, next) {
  try {
    const data = await listWaiterTables({
      cafeId: req.cafeId,
      user: req.user,
      query: req.query,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getWaiterReadyOrders(req, res, next) {
  try {
    const data = await listWaiterReadyOrders({
      cafeId: req.cafeId,
      user: req.user,
      query: req.query,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getWaiterOrder(req, res, next) {
  try {
    const data = await getWaiterOrderDetails({
      cafeId: req.cafeId,
      user: req.user,
      orderNumber: req.params.orderNumber,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function patchServeWaiterOrder(req, res, next) {
  try {
    const data = await serveWaiterOrder({
      cafeId: req.cafeId,
      cafeName: req.cafe?.name,
      user: req.user,
      orderNumber: req.params.orderNumber,
      body: req.body,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getWaiterAssistance(req, res, next) {
  try {
    const data = await listWaiterAssistance({
      cafeId: req.cafeId,
      user: req.user,
      query: req.query,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function patchAcknowledgeWaiterAssistance(req, res, next) {
  try {
    const data = await acknowledgeWaiterAssistance({
      cafeId: req.cafeId,
      cafeName: req.cafe?.name,
      user: req.user,
      requestId: req.params.requestId,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}

export async function getWaiterDashboardStats(req, res, next) {
  try {
    const data = await getWaiterStats({
      cafeId: req.cafeId,
      user: req.user,
    });
    return res.status(200).json({ ok: true, data });
  } catch (err) {
    return next(err);
  }
}
