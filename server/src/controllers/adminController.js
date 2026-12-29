import * as adminService from '../services/adminService.js';
import {
  createCounterOrder,
  getCounterOrderTotal,
  handOverCounterOrder,
  payCounterOrder,
} from '../services/counterOrderService.js';
import { getAdminFeedback } from '../services/feedbackService.js';
import { getStaffMenu } from '../services/menuService.js';
import {
  deleteGuestDetails,
  deleteOrderGuestDetails,
  findGuestDetails,
  stopGuestOffers,
} from '../services/privacyService.js';
import {
  connectWhatsapp,
  disconnectWhatsapp,
  getWhatsappConnection,
  recheckWhatsappConnection,
} from '../services/whatsappConnectionService.js';
import { createStaffOrder } from '../services/staffOrderService.js';
import { exportTaxInvoicesCsv, listTaxInvoices } from '../services/taxInvoiceService.js';
import {
  confirmUpiPayment,
  listUpiPayments,
  rejectUpiPayment,
} from '../services/upiPaymentService.js';

function asyncHandler(fn, statusCode = 200) {
  return async (req, res, next) => {
    try {
      const data = await fn(req, res);
      if (res.headersSent) return;
      return res.status(statusCode).json({ ok: true, data });
    } catch (err) {
      return next(err);
    }
  };
}

// Dashboard
export const getDashboard = asyncHandler((req) =>
  adminService.getAdminDashboard({ cafeId: req.cafeId })
);

// Orders
export const getOrders = asyncHandler((req) =>
  adminService.listAdminOrders({ cafeId: req.cafeId, query: req.query })
);
export const getOrderStats = asyncHandler((req) =>
  adminService.getAdminOrderStats({ cafeId: req.cafeId })
);
export const getOrder = asyncHandler((req) =>
  adminService.getAdminOrderDetails({
    cafeId: req.cafeId,
    orderNumber: req.params.orderNumber,
  })
);
export const patchOrderStatus = asyncHandler((req) =>
  adminService.updateAdminOrderStatus({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    orderNumber: req.params.orderNumber,
    body: req.body,
    ...req.app.locals.gatewayOptions,
  })
);
export const postCounterRefund = asyncHandler((req) =>
  adminService.recordAdminCounterRefund({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    orderNumber: req.params.orderNumber,
    body: req.body,
  })
);

// Orders taken by an owner or manager: at the counter, or at a table like a waiter
const placeOrderHandler = (place) => async (req, res, next) => {
  try {
    const { created, order } = await place(req);
    return res
      .status(created ? 201 : 200)
      .json({ ok: true, idempotentReplay: !created, data: { order } });
  } catch (err) {
    return next(err);
  }
};
export const postCounterOrder = placeOrderHandler((req) =>
  createCounterOrder({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    body: req.body,
  })
);
export const postTableOrder = placeOrderHandler((req) =>
  createStaffOrder({
    cafeId: req.cafeId,
    cafeName: req.cafe?.name,
    user: req.user,
    tableId: req.params.tableId,
    body: req.body,
  })
);
export const getCounterMenu = asyncHandler((req) => getStaffMenu({ cafeId: req.cafeId }));

export const postCounterOrderTotal = asyncHandler((req) =>
  getCounterOrderTotal({ cafeId: req.cafeId, body: req.body })
);

const counterOrderAction = (action) =>
  asyncHandler((req) =>
    action({
      cafeId: req.cafeId,
      workspaceName: req.cafe?.name,
      user: req.user,
      orderNumber: req.params.orderNumber,
      body: req.body,
    })
  );
export const postCounterOrderPayment = counterOrderAction(payCounterOrder);
export const postCounterOrderHandOver = counterOrderAction(handOverCounterOrder);

export const postOrderRefund = asyncHandler((req) =>
  adminService.retryAdminOrderRefund({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    orderNumber: req.params.orderNumber,
    ...req.app.locals.gatewayOptions,
  })
);

export const postOrderRefunds = asyncHandler((req) =>
  adminService.refundAdminOrder({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    orderNumber: req.params.orderNumber,
    body: req.body,
    ...req.app.locals.gatewayOptions,
  })
);

// Customer feedback
export const getFeedback = asyncHandler((req) => getAdminFeedback({ cafeId: req.cafeId }));

// Menu
export const getMenu = asyncHandler((req) =>
  adminService.listAdminMenu({ cafeId: req.cafeId, query: req.query })
);
export const postMenu = asyncHandler(
  (req) =>
    adminService.createAdminMenuItem({
      cafeId: req.cafeId,
      workspaceName: req.cafe?.name,
      user: req.user,
      body: req.body,
    }),
  201
);
export const getMenuItem = asyncHandler((req) =>
  adminService.getAdminMenuItem({ cafeId: req.cafeId, itemId: req.params.itemId })
);
export const patchMenuItem = asyncHandler((req) =>
  adminService.updateAdminMenuItem({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    itemId: req.params.itemId,
    body: req.body,
  })
);
export const deleteMenuItem = asyncHandler((req) =>
  adminService.deleteAdminMenuItem({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    itemId: req.params.itemId,
  })
);
export const patchMenuAvailability = asyncHandler((req) =>
  adminService.updateAdminMenuAvailability({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    itemId: req.params.itemId,
    availability: req.body?.availability,
  })
);

// Categories
export const getCategories = asyncHandler((req) =>
  adminService.listAdminCategories({ cafeId: req.cafeId })
);
export const postCategory = asyncHandler(
  (req) =>
    adminService.createAdminCategory({
      cafeId: req.cafeId,
      workspaceName: req.cafe?.name,
      user: req.user,
      body: req.body,
    }),
  201
);
export const patchCategory = asyncHandler((req) =>
  adminService.updateAdminCategory({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    categoryId: req.params.categoryId,
    body: req.body,
  })
);
export const deleteCategory = asyncHandler((req) =>
  adminService.deleteAdminCategory({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    categoryId: req.params.categoryId,
  })
);
export const patchReorderCategories = asyncHandler((req) =>
  adminService.reorderAdminCategories({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    body: req.body,
  })
);

// Tables
export const getTables = asyncHandler((req) =>
  adminService.listAdminTables({ cafeId: req.cafeId, query: req.query })
);
export const postTable = asyncHandler(
  (req) =>
    adminService.createAdminTable({
      cafeId: req.cafeId,
      workspaceName: req.cafe?.name,
      user: req.user,
      body: req.body,
    }),
  201
);
export const getTable = asyncHandler((req) =>
  adminService.getAdminTable({ cafeId: req.cafeId, tableId: req.params.tableId })
);
export const patchTable = asyncHandler((req) =>
  adminService.updateAdminTable({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    tableId: req.params.tableId,
    body: req.body,
  })
);
export const deleteTable = asyncHandler((req) =>
  adminService.deleteAdminTable({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    tableId: req.params.tableId,
  })
);
export const patchTableAssignment = asyncHandler((req) =>
  adminService.assignWaiterToTable({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    tableId: req.params.tableId,
    waiterId: req.body?.waiterId ?? null,
  })
);

// QR Codes
export const getQrCodes = asyncHandler((req) =>
  adminService.listAdminQrCodes({ cafeId: req.cafeId })
);
export const getTableQrCode = asyncHandler((req) =>
  adminService.getTableQrCode({ cafeId: req.cafeId, tableId: req.params.tableId })
);
export const postRegenerateQrCode = asyncHandler((req) =>
  adminService.regenerateTableQrCode({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    tableId: req.params.tableId,
  })
);
export const postRevokeQrCode = asyncHandler((req) =>
  adminService.revokeTableQrCode({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    tableId: req.params.tableId,
  })
);

// Staff
export const getStaff = asyncHandler((req) =>
  adminService.listAdminStaff({ cafeId: req.cafeId })
);
export const postStaffInvitation = asyncHandler(
  (req) =>
    adminService.inviteCafeStaff({
      cafeId: req.cafeId,
      workspaceName: req.cafe?.name,
      actor: req.user,
      body: req.body,
    }),
  201
);
export const postResendStaffInvitation = asyncHandler((req) =>
  adminService.resendCafeStaffInvite({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    actor: req.user,
    userId: req.params.userId,
  })
);
export const patchStaffMember = asyncHandler((req) =>
  adminService.updateAdminStaffMember({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    actor: req.user,
    userId: req.params.userId,
    body: req.body,
  })
);
export const patchStaffStatus = asyncHandler((req) =>
  adminService.updateAdminStaffStatus({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    actor: req.user,
    userId: req.params.userId,
    status: req.body?.status,
  })
);

// Reports
export async function getReportsOverview(req, res, next) {
  try {
    const result = await adminService.getAdminReportsOverview({
      cafeId: req.cafeId,
      query: req.query,
    });
    if (req.query?.format === 'csv' && result.csv) {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="ordrika-report-${new Date().toISOString().slice(0, 10)}.csv"`
      );
      return res.status(200).send(result.csv);
    }
    if (req.query?.format === 'xlsx' && result.xlsxBuffer) {
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${result.filename || `ordrika-report-${new Date().toISOString().slice(0, 10)}.xlsx`}"`
      );
      return res.status(200).send(result.xlsxBuffer);
    }
    return res.status(200).json({ ok: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export const getRevenueReport = asyncHandler((req) =>
  adminService.getAdminRevenueReport({ cafeId: req.cafeId, query: req.query })
);
export const getOrdersReport = asyncHandler((req) =>
  adminService.getAdminOrdersReport({ cafeId: req.cafeId, query: req.query })
);
export const getPopularItemsReport = asyncHandler((req) =>
  adminService.getAdminPopularItemsReport({ cafeId: req.cafeId, query: req.query })
);

// Settings
export const getSettings = asyncHandler((req) =>
  adminService.getAdminSettings({ cafeId: req.cafeId })
);
export const patchProfileSettings = asyncHandler((req) =>
  adminService.updateAdminProfileSettings({
    cafeId: req.cafeId,
    user: req.user,
    body: req.body,
  })
);
export const patchBusinessHours = asyncHandler((req) =>
  adminService.updateAdminBusinessHours({
    cafeId: req.cafeId,
    user: req.user,
    body: req.body,
  })
);
export const getUpiPayments = asyncHandler((req) =>
  listUpiPayments({ cafeId: req.cafeId, user: req.user, query: req.query })
);
export const postConfirmUpiPayment = asyncHandler((req) =>
  confirmUpiPayment({ cafeId: req.cafeId, user: req.user, paymentId: req.params.paymentId })
);
export const postRejectUpiPayment = asyncHandler((req) =>
  rejectUpiPayment({ cafeId: req.cafeId, user: req.user, paymentId: req.params.paymentId, body: req.body })
);
export const patchPreferences = asyncHandler((req) =>
  adminService.updateAdminPreferences({
    cafeId: req.cafeId,
    user: req.user,
    body: req.body,
  })
);
export const patchInvoiceSettings = asyncHandler((req) =>
  adminService.updateAdminInvoiceSettings({ cafeId: req.cafeId, user: req.user, body: req.body })
);

export async function getTaxInvoices(req, res, next) {
  try {
    const input = { cafeId: req.cafeId, query: req.query };
    if (req.query?.format !== 'csv') {
      return res.status(200).json({ ok: true, data: await listTaxInvoices(input) });
    }
    const csv = await exportTaxInvoicesCsv(input);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="tax-invoices-${req.query.startDate}_to_${req.query.endDate}.csv"`
    );
    return res.status(200).send(csv);
  } catch (err) {
    return next(err);
  }
}

export const patchTaxSettings = asyncHandler((req) =>
  adminService.updateAdminTaxSettings({
    cafeId: req.cafeId,
    user: req.user,
    body: req.body,
  })
);

// Branding, images, coupons, loyalty, guest messages
export const postAsset = asyncHandler(
  (req) =>
    adminService.uploadCafeAsset({
      cafeId: req.cafeId,
      user: req.user,
      kind: String(req.query?.kind || ''),
      contentType: req.headers['content-type'],
      buffer: Buffer.isBuffer(req.body) ? req.body : null,
    }),
  201
);
export const patchBrandingSettings = asyncHandler((req) =>
  adminService.updateCafeBranding({ cafeId: req.cafeId, user: req.user, body: req.body })
);
export const patchLoyaltySettings = asyncHandler((req) =>
  adminService.updateAdminLoyaltySettings({ cafeId: req.cafeId, user: req.user, body: req.body })
);
export const patchNotificationSettings = asyncHandler((req) =>
  adminService.updateAdminNotificationSettings({ cafeId: req.cafeId, user: req.user, body: req.body })
);
// The cafe's own WhatsApp number
const whatsappContext = (req) => ({
  cafeId: req.cafeId,
  workspaceName: req.cafe?.name,
  user: req.user,
  body: req.body,
});
export const getWhatsapp = asyncHandler((req) => getWhatsappConnection(whatsappContext(req)));
export const postWhatsapp = asyncHandler((req) => connectWhatsapp(whatsappContext(req)));
export const postWhatsappCheck = asyncHandler((req) => recheckWhatsappConnection(whatsappContext(req)));
export const deleteWhatsapp = asyncHandler((req) => disconnectWhatsapp(whatsappContext(req)));

export const getLoyaltyMembers = asyncHandler((req) =>
  adminService.listAdminLoyaltyMembers({ cafeId: req.cafeId, query: req.query })
);

// Guest privacy (owner only). The mobile number is always in the body, never in the address.
const privacyContext = (req) => ({
  cafeId: req.cafeId,
  workspaceName: req.cafe?.name,
  user: req.user,
  body: req.body,
});
export const postFindGuest = asyncHandler((req) => findGuestDetails(privacyContext(req)));
export const postStopGuestOffers = asyncHandler((req) => stopGuestOffers(privacyContext(req)));
export const postDeleteGuest = asyncHandler((req) => deleteGuestDetails(privacyContext(req)));
export const deleteOrderGuest = asyncHandler((req) =>
  deleteOrderGuestDetails({ ...privacyContext(req), orderNumber: req.params.orderNumber })
);

export const getCoupons = asyncHandler((req) => adminService.listAdminCoupons({ cafeId: req.cafeId }));
export const postCoupon = asyncHandler(
  (req) =>
    adminService.createAdminCoupon({
      cafeId: req.cafeId,
      workspaceName: req.cafe?.name,
      user: req.user,
      body: req.body,
    }),
  201
);
export const patchCoupon = asyncHandler((req) =>
  adminService.updateAdminCoupon({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    couponId: req.params.couponId,
    body: req.body,
  })
);
export const deleteCoupon = asyncHandler((req) =>
  adminService.deleteAdminCoupon({
    cafeId: req.cafeId,
    workspaceName: req.cafe?.name,
    user: req.user,
    couponId: req.params.couponId,
  })
);
