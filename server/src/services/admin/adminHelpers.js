import { toOrderNumber } from '../../utils/orderNumber.js';
import { prisma } from '../../config/db.js';
import { normalizeId } from '../../utils/id.js';
import { getDayBoundsInTimezone } from '../../utils/timezone.js';
import { formatRejection } from '../../utils/formatRejection.js';
import { formatRefund, refundablePaise, refundMethods } from '../orderRefundService.js';

export const ADMIN_ROLES = Object.freeze(['owner', 'manager']);
export const ACTIVE_ORDER_STATUSES = Object.freeze(['new', 'accepted', 'preparing', 'ready', 'served']);

/**
 * Only money the cafe has received counts as sales. A completed order can still be unpaid. A
 * refunded order stays a sale: its refund is subtracted, so the report shows both.
 */
const SOLD_PAYMENT_STATUSES = ['Paid', 'Partially refunded', 'Refunded'];
export const ELIGIBLE_REVENUE_WHERE = Object.freeze({
  status: { notIn: ['cancelled', 'rejected'] },
  paymentStatus: { in: SOLD_PAYMENT_STATUSES },
});

export function isEligibleOrderRevenue(order) {
  if (!order || order.status === 'cancelled' || order.status === 'rejected') return false;
  return SOLD_PAYMENT_STATUSES.includes(order.paymentStatus);
}

export function createAdminError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function toObjectId(id, label = 'ID') {
  return normalizeId(id, label, 400);
}

export function parseOrderNumber(rawOrderNumber) {
  const num = toOrderNumber(rawOrderNumber);
  if (!num) {
    throw createAdminError('Invalid order number.', 400);
  }
  return num;
}

export function parsePagination(query = {}, defaultLimit = 20, maxLimit = 100) {
  const rawPage = query.page === undefined ? '1' : String(query.page).trim();
  const rawLimit = query.limit === undefined ? String(defaultLimit) : String(query.limit).trim();
  const page = Number(rawPage);
  const limit = Number(rawLimit);

  if (!Number.isInteger(page) || page < 1) {
    throw createAdminError('Invalid page parameter. Must be an integer >= 1.', 400);
  }
  if (!Number.isInteger(limit) || limit < 1 || limit > maxLimit) {
    throw createAdminError(
      `Invalid limit parameter. Must be an integer between 1 and ${maxLimit}.`,
      400
    );
  }

  return { page, limit, skip: (page - 1) * limit };
}

export function parseDateRangeInTimezone(query = {}, timezone = 'UTC', defaultDays = 30, maxDays = 90) {
  const { start: todayStart, end: todayEnd, timeZone } = getDayBoundsInTimezone(timezone);

  const parseDateStr = (raw, label) => {
    const str = String(raw || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      throw createAdminError(`Invalid ${label} format. Expected YYYY-MM-DD.`, 400);
    }
    const probe = new Date(`${str}T12:00:00.000Z`);
    if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== str) {
      throw createAdminError(`Invalid calendar ${label}.`, 400);
    }
    return getDayBoundsInTimezone(timeZone, probe);
  };

  let rangeStart;
  let rangeEnd;

  if (query.startDate) {
    rangeStart = parseDateStr(query.startDate, 'startDate').start;
  } else {
    const defaultStartRef = new Date(todayStart.getTime() - (defaultDays - 1) * 24 * 60 * 60 * 1000);
    rangeStart = getDayBoundsInTimezone(timeZone, defaultStartRef).start;
  }

  if (query.endDate) {
    rangeEnd = parseDateStr(query.endDate, 'endDate').end;
  } else {
    rangeEnd = todayEnd;
  }

  if (rangeStart.getTime() > rangeEnd.getTime()) {
    throw createAdminError('startDate cannot be after endDate.', 400);
  }

  const diffDays = (rangeEnd.getTime() - rangeStart.getTime()) / (24 * 60 * 60 * 1000);
  if (diffDays > maxDays) {
    throw createAdminError(`Date range cannot exceed ${maxDays} days.`, 400);
  }

  return { timeZone, start: rangeStart, end: rangeEnd };
}

export function slugify(text) {
  return String(text || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function formatAdminOrder(order) {
  const id = String(order.id || order._id);
  const customerDetails = order.customerDetails || {};
  const timestamps = order.timestampsByStatus || {};
  return {
    id,
    orderNumber: order.orderNumber,
    orderType: order.orderType || 'dine_in',
    tableNumber: order.tableNumber,
    customerDetails: {
      name: customerDetails.name || 'Guest',
    },
    source: order.source || 'guest',
    placedByName: order.placedByName || '',
    // The group that pays for this order; empty for takeaway and counter orders
    billingPartyId: order.billingPartyId ? String(order.billingPartyId) : null,
    billingPartyLabel: order.billingPartyLabel || '',
    items: (order.items || []).map((item) => ({
      menuItemId: item.menuItemId ? String(item.menuItemId) : null,
      name: item.nameSnapshot,
      unitPricePaise: item.unitPricePaise,
      quantity: item.quantity,
      selectedAddOns: (item.selectedAddOns || []).map((a) => ({
        id: a.id,
        label: a.label,
        pricePaise: a.pricePaise,
      })),
      specialInstructions: item.specialInstructions || '',
      lineTotalPaise: item.lineTotalPaise,
    })),
    subtotalPaise: order.subtotalPaise,
    couponCode: order.couponCode || '',
    discountPaise: order.discountPaise || 0,
    loyaltyPointsRedeemed: order.loyaltyPointsRedeemed || 0,
    loyaltyDiscountPaise: order.loyaltyDiscountPaise || 0,
    loyaltyPointsEarned: order.loyaltyPointsEarned ?? null,
    customerPhoneLast4: customerDetails.phone ? customerDetails.phone.slice(-4) : '',
    rejection: formatRejection(order),
    taxPaise: order.taxPaise,
    totalPaise: order.totalPaise,
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    paidAt: order.paidAt || null,
    refundStatus: order.refundStatus || 'none',
    // Paid online as part of a whole bill, so its refund is made from the Razorpay dashboard
    paidOnGroupBill: Boolean(order.billPaymentId),
    // Only filled in where the caller loaded them (order details)
    counterPayments: (order.counterPayments || []).map((entry) => ({
      kind: entry.kind,
      method: entry.method,
      amountPaise: entry.amountPaise,
      note: entry.note,
      recordedByName: entry.recordedByName,
      createdAt: entry.createdAt,
    })),
    // Also only filled in with the order details
    ...(order.refunds
      ? {
          refunds: order.refunds.map(formatRefund),
          refundablePaise: refundablePaise(order),
          refundMethods: refundMethods(order),
        }
      : {}),
    invoiceNumber: order.invoiceNumber || '',
    status: order.status,
    statusReason: order.statusReason || '',
    noteTag: order.noteTag || null,
    noteText: order.noteText || '',
    timestampsByStatus: {
      receivedAt: timestamps.receivedAt || order.receivedAt || order.createdAt || null,
      acceptedAt: timestamps.acceptedAt || null,
      preparingAt: timestamps.preparingAt || null,
      readyAt: timestamps.readyAt || order.readyAt || null,
      servedAt: timestamps.servedAt || order.servedAt || null,
      completedAt: timestamps.completedAt || order.completedAt || null,
      cancelledAt: timestamps.cancelledAt || null,
      rejectedAt: timestamps.rejectedAt || null,
    },
    createdAt: order.createdAt,
    updatedAt: order.updatedAt,
  };
}

export async function recordAdminAudit(
  {
    cafeId,
    workspaceName,
    user,
    action,
    event,
    orderId = null,
    orderNumber = null,
    tableNumber = '',
    previousStatus = '',
    newStatus = '',
  },
  tx = null
) {
  const client = tx || prisma;
  await client.securityEvent.create({
    data: {
      event,
      action,
      userId: user?.id || user?._id || null,
      userName: user?.name || 'Staff',
      cafeId: String(cafeId),
      workspaceName: workspaceName || 'Cafe workspace',
      orderId: orderId ? String(orderId) : null,
      orderNumber,
      tableNumber,
      previousStatus,
      newStatus,
      occurredAt: new Date(),
    },
  });
}
