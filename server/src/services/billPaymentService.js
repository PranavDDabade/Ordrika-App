import { prisma, withTransaction } from '../config/db.js';
import { findOpenBillOrders, releaseTableForPaidOrders } from './orderService.js';
import {
  getRazorpayGateway,
  resolveRazorpayConfig,
  verifyCheckoutSignature,
} from './razorpayClient.js';
import { getPaymentOptions } from '../utils/paymentOptions.js';
import { emitPaymentCaptured, emitTableSessionUpdated, emitTableStatusUpdated } from '../socket/socketEvents.js';
import { findOpenSession, lockBillingParties, syncBillingPartyPaymentState } from './tableSessionService.js';

const REUSE_WINDOW_MS = 30 * 60 * 1000;

function billError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function checkoutPayload({ keyId, billPayment, cafe }) {
  return {
    keyId,
    billPaymentId: String(billPayment.id || billPayment._id),
    razorpayOrderId: billPayment.providerOrderId,
    amount: billPayment.amountPaise,
    currency: billPayment.currency,
    cafeName: cafe.name,
    tableNumber: billPayment.tableNumber,
    orderNumbers: billPayment.orderNumbers,
  };
}

const sameIds = (a, b) =>
  (a || []).length === (b || []).length &&
  (a || []).map(String).sort().join() === (b || []).map(String).sort().join();

export async function startTableBillPayment({
  cafe,
  table,
  billingParty = null,
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  if (!getPaymentOptions(cafe).onlineAllowed) {
    throw billError('This cafe takes payment at the counter only.', 409);
  }
  if (getPaymentOptions(cafe).upi) {
    throw billError('This cafe now takes UPI payments directly. Please pay by UPI below.', 409);
  }
  const orders = await findOpenBillOrders({
    cafe,
    table,
    billingPartyId: billingParty?.id || null,
  });
  const amountPaise = orders.reduce((sum, order) => sum + (order.totalPaise || 0), 0);
  if (orders.length === 0 || amountPaise <= 0) {
    throw billError('There is nothing left to pay on this bill.', 409);
  }

  const config = resolveRazorpayConfig(razorpayConfig);
  if (!config.keyId) {
    throw billError('Online payment is not set up for this cafe yet.', 503);
  }
  const cafeId = String(cafe.id || cafe._id);
  const tableId = String(table.id || table._id);
  const partyId = billingParty?.id ? String(billingParty.id) : null;
  const orderIds = orders.map((order) => String(order.id || order._id));

  const recent = await prisma.billPayment.findFirst({
    where: {
      cafeId,
      tableId,
      billingPartyId: partyId,
      status: 'created',
      amountPaise,
      createdAt: { gte: new Date(Date.now() - REUSE_WINDOW_MS) },
    },
    orderBy: { createdAt: 'desc' },
  });
  if (recent && recent.providerOrderId && sameIds(recent.orderIds, orderIds)) {
    return checkoutPayload({ keyId: config.keyId, billPayment: recent, cafe });
  }

  const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
  let gatewayOrder;
  try {
    gatewayOrder = await gateway.createOrder({
      amount: amountPaise,
      currency: config.currency,
      receipt: `bill_${String(table.number).slice(0, 10)}_${Date.now().toString(36)}`,
      notes: {
        cafeId,
        tableNumber: String(table.number),
        ...(partyId ? { billingPartyId: partyId } : {}),
        kind: 'table_bill',
      },
    });
  } catch (err) {
    console.error('[bill] Razorpay order failed:', err?.error?.description || err?.message);
    throw billError('Could not start the online payment. Please try again.', 502);
  }

  const billPayment = await prisma.billPayment.create({
    data: {
      cafeId,
      tableId,
      tableNumber: table.number,
      tableSessionId: orders[0]?.tableSessionId || null,
      billingPartyId: partyId,
      orderIds,
      orderNumbers: orders.map((order) => order.orderNumber),
      amountPaise,
      currency: config.currency,
      providerOrderId: gatewayOrder.id,
    },
  });
  return checkoutPayload({ keyId: config.keyId, billPayment, cafe });
}

export async function applyBillCapture({ billPaymentId, gatewayPayment, razorpayGateway, razorpayConfig }) {
  const id = String(billPaymentId);
  const outcome = await withTransaction(async (tx) => {
    const found = await tx.billPayment.findUnique({ where: { id } });
    if (!found || found.status === 'captured') return null;

    const orderIds = Array.isArray(found.orderIds) ? found.orderIds.map(String) : [];
    // An order can have moved to another bill after this payment was started
    const orderParties = orderIds.length
      ? await tx.order.findMany({ where: { id: { in: orderIds } }, select: { billingPartyId: true } })
      : [];
    const partyIds = [
      ...new Set([found.billingPartyId, ...orderParties.map((o) => o.billingPartyId)].filter(Boolean)),
    ];
    await lockBillingParties(partyIds, tx);
    // Checked again: the browser and the webhook can report the same payment together
    const billPayment = await tx.billPayment.findUnique({ where: { id } });
    if (!billPayment || billPayment.status === 'captured') return null;

    const now = new Date();
    const orders = orderIds.length
      ? await tx.order.findMany({ where: { id: { in: orderIds } } })
      : [];

    const paid = [];
    let overpaidPaise = 0;
    for (const order of orders) {
      const stillOwed =
        order.paymentMethod === 'pay_at_counter' &&
        order.paymentStatus === 'Pending' &&
        !['cancelled', 'rejected'].includes(order.status);
      if (!stillOwed) {
        overpaidPaise += order.totalPaise || 0;
        continue;
      }
      const updatedOrder = await tx.order.update({
        where: { id: order.id },
        data: {
          paymentStatus: 'Paid',
          paidAt: now,
          billPaymentId: billPayment.id,
        },
      });
      paid.push(updatedOrder);
    }

    const updatedBillPayment = await tx.billPayment.update({
      where: { id: billPayment.id },
      data: {
        status: 'captured',
        providerPaymentId: gatewayPayment.id,
        method: gatewayPayment.method || '',
        capturedAt: now,
        refundedAmountPaise: Math.min(overpaidPaise, billPayment.amountPaise),
      },
    });

    for (const pid of partyIds) {
      await syncBillingPartyPaymentState(pid, tx, { settledAsBill: pid === billPayment.billingPartyId });
    }
    await releaseTableForPaidOrders(paid, tx);

    return { billPayment: updatedBillPayment, paid };
  });

  if (!outcome) return { alreadyApplied: true };

  const { billPayment, paid } = outcome;
  for (const order of paid) {
    emitPaymentCaptured({
      cafeId: order.cafeId,
      order,
      payment: { amountPaise: order.totalPaise, currency: billPayment.currency, capturedAt: billPayment.capturedAt },
    });
  }
  const table = await prisma.table.findUnique({ where: { id: billPayment.tableId } });
  if (table) {
    emitTableStatusUpdated({ cafeId: table.cafeId, table });
    const session = await findOpenSession({ cafeId: table.cafeId, tableId: table.id });
    if (session) emitTableSessionUpdated({ cafeId: table.cafeId, tableId: table.id, session });
  }

  if (billPayment.refundedAmountPaise > 0) {
    try {
      const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
      const refund = await gateway.refundPayment(billPayment.providerPaymentId, {
        amount: billPayment.refundedAmountPaise,
        notes: { reason: 'Part of the table bill was already paid' },
      });
      await prisma.billPayment.update({
        where: { id: billPayment.id },
        data: { providerRefundId: refund?.id || null },
      });
    } catch (err) {
      const message = err?.error?.description || err?.message || 'Refund failed';
      console.error(`[bill] Refund for bill payment ${billPayment.id} failed:`, message);
      await prisma.billPayment.update({
        where: { id: billPayment.id },
        data: { refundError: message },
      });
    }
  }
  return { alreadyApplied: false, paidOrderNumbers: paid.map((o) => o.orderNumber) };
}

async function captureIfNeeded(gateway, gatewayPayment, billPayment) {
  if (gatewayPayment?.status !== 'authorized' || typeof gateway.capturePayment !== 'function') {
    return gatewayPayment;
  }
  try {
    const captured = await gateway.capturePayment(
      gatewayPayment.id,
      billPayment.amountPaise,
      billPayment.currency
    );
    return captured?.status === 'captured' ? { ...gatewayPayment, ...captured } : gatewayPayment;
  } catch {
    return gatewayPayment;
  }
}

export async function verifyTableBillPayment({
  cafe,
  table,
  payload = {},
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const razorpayOrderId = String(payload.razorpay_order_id || '').trim();
  const razorpayPaymentId = String(payload.razorpay_payment_id || '').trim();
  const razorpaySignature = String(payload.razorpay_signature || '').trim();
  if (!razorpayOrderId || !razorpayPaymentId || !razorpaySignature) {
    throw billError('razorpay_order_id, razorpay_payment_id and razorpay_signature are required.', 400);
  }

  const billPayment = await prisma.billPayment.findFirst({
    where: {
      cafeId: String(cafe.id || cafe._id),
      tableId: String(table.id || table._id),
      // Not limited to the guest's current bill: they may have switched while paying
      providerOrderId: razorpayOrderId,
    },
  });
  if (!billPayment) throw billError('This bill payment was not found.', 404);

  if (!verifyCheckoutSignature({ razorpayOrderId, razorpayPaymentId, razorpaySignature }, razorpayConfig)) {
    throw billError('Invalid Razorpay payment signature.', 400);
  }
  if (billPayment.status === 'captured') {
    return { verified: true, alreadyVerified: true, amountPaise: billPayment.amountPaise };
  }

  const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
  let gatewayPayment;
  try {
    gatewayPayment = await gateway.fetchPayment(razorpayPaymentId);
  } catch {
    throw billError('Unable to verify payment status with Razorpay.', 502);
  }
  if (!gatewayPayment || gatewayPayment.order_id !== razorpayOrderId) {
    throw billError('Razorpay payment does not match this bill.', 400);
  }
  if (Number(gatewayPayment.amount) !== billPayment.amountPaise) {
    throw billError('Payment amount does not match the bill.', 400);
  }
  gatewayPayment = await captureIfNeeded(gateway, gatewayPayment, billPayment);
  if (gatewayPayment.status !== 'captured') {
    throw billError('Your payment is still being confirmed. Please check again in a minute.', 409);
  }

  const result = await applyBillCapture({
    billPaymentId: billPayment.id,
    gatewayPayment,
    razorpayGateway,
    razorpayConfig,
  });
  return { verified: true, amountPaise: billPayment.amountPaise, ...result };
}

export async function refreshTableBillPayments({
  cafe,
  table,
  billingParty = null,
  razorpayGateway = null,
  razorpayConfig = {},
}) {
  const pending = await prisma.billPayment.findMany({
    where: {
      cafeId: String(cafe.id || cafe._id),
      tableId: String(table.id || table._id),
      billingPartyId: billingParty?.id ? String(billingParty.id) : null,
      status: 'created',
      createdAt: { gte: new Date(Date.now() - 12 * 60 * 60 * 1000) },
    },
    take: 5,
  });
  if (pending.length === 0) return false;

  let gateway;
  try {
    gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
  } catch {
    return false;
  }
  let changed = false;
  for (const billPayment of pending) {
    let candidates = [];
    try {
      candidates = await gateway.fetchOrderPayments(billPayment.providerOrderId);
    } catch {
      continue;
    }
    for (const candidate of candidates) {
      if (Number(candidate.amount) !== billPayment.amountPaise) continue;
      const gatewayPayment = await captureIfNeeded(gateway, candidate, billPayment);
      if (gatewayPayment.status === 'captured') {
        const result = await applyBillCapture({
          billPaymentId: billPayment.id,
          gatewayPayment,
          razorpayGateway,
          razorpayConfig,
        });
        changed = changed || !result.alreadyApplied;
        break;
      }
    }
  }
  return changed;
}

export async function handleBillWebhook({ providerOrderId, paymentEntity, razorpayGateway, razorpayConfig }) {
  const billPayment = await prisma.billPayment.findFirst({ where: { providerOrderId } });
  if (!billPayment) return null;
  if (paymentEntity?.status === 'captured' && Number(paymentEntity.amount) === billPayment.amountPaise) {
    await applyBillCapture({
      billPaymentId: billPayment.id,
      gatewayPayment: paymentEntity,
      razorpayGateway,
      razorpayConfig,
    });
  }
  return { ok: true, tableBill: true };
}
