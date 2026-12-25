import mongoose from 'mongoose';
import { BillPayment } from '../models/BillPayment.js';
import { Order } from '../models/Order.js';
import { Table } from '../models/Table.js';
import { findOpenBillOrders } from './orderService.js';
import {
  getRazorpayGateway,
  resolveRazorpayConfig,
  verifyCheckoutSignature,
} from './razorpayClient.js';
import { getPaymentOptions } from '../utils/paymentOptions.js';
import { emitPaymentCaptured, emitTableStatusUpdated } from '../socket/socketEvents.js';

// A checkout started this recently for the same orders and amount is reused, not duplicated
const REUSE_WINDOW_MS = 30 * 60 * 1000;

function billError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function checkoutPayload({ keyId, billPayment, cafe }) {
  return {
    keyId,
    billPaymentId: billPayment._id.toString(),
    razorpayOrderId: billPayment.providerOrderId,
    amount: billPayment.amountPaise,
    currency: billPayment.currency,
    cafeName: cafe.name,
    tableNumber: billPayment.tableNumber,
    orderNumbers: billPayment.orderNumbers,
  };
}

const sameIds = (a, b) =>
  a.length === b.length && a.map(String).sort().join() === b.map(String).sort().join();

/**
 * POST /api/public/:cafeSlug/bill/payment
 * Starts one Razorpay checkout for everything the table still owes.
 */
export async function startTableBillPayment({ cafe, table, razorpayGateway = null, razorpayConfig = {} }) {
  if (!getPaymentOptions(cafe).onlineAllowed) {
    throw billError('This cafe takes payment at the counter only.', 409);
  }
  if (getPaymentOptions(cafe).upi) {
    throw billError('This cafe now takes UPI payments directly. Please pay by UPI below.', 409);
  }
  const orders = await findOpenBillOrders({ cafe, table });
  const amountPaise = orders.reduce((sum, order) => sum + (order.totalPaise || 0), 0);
  if (orders.length === 0 || amountPaise <= 0) {
    throw billError('There is nothing left to pay on this table.', 409);
  }

  const config = resolveRazorpayConfig(razorpayConfig);
  if (!config.keyId) {
    throw billError('Online payment is not set up for this cafe yet.', 503);
  }
  const orderIds = orders.map((order) => order._id);

  const recent = await BillPayment.findOne({
    cafeId: cafe._id,
    tableId: table._id,
    status: 'created',
    amountPaise,
    createdAt: { $gte: new Date(Date.now() - REUSE_WINDOW_MS) },
  }).sort({ createdAt: -1 });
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
      notes: { cafeId: String(cafe._id), tableNumber: String(table.number), kind: 'table_bill' },
    });
  } catch (err) {
    console.error('[bill] Razorpay order failed:', err?.error?.description || err?.message);
    throw billError('Could not start the online payment. Please try again.', 502);
  }

  const billPayment = await BillPayment.create({
    cafeId: cafe._id,
    tableId: table._id,
    tableNumber: table.number,
    tableSessionId: orders[0]?.tableSessionId || null,
    orderIds,
    orderNumbers: orders.map((order) => order.orderNumber),
    amountPaise,
    currency: config.currency,
    providerOrderId: gatewayOrder.id,
  });
  return checkoutPayload({ keyId: config.keyId, billPayment, cafe });
}

/**
 * Marks the bill's orders paid once Razorpay has captured the money. Safe to call more than
 * once (browser, webhook and refresh can all report the same payment).
 * Orders settled another way in the meantime are refunded from this payment.
 */
export async function applyBillCapture({ billPaymentId, gatewayPayment, razorpayGateway, razorpayConfig }) {
  const session = await mongoose.startSession();
  let outcome = null;
  try {
    await session.withTransaction(async () => {
      outcome = null;
      const billPayment = await BillPayment.findById(billPaymentId).session(session);
      if (!billPayment || billPayment.status === 'captured') return;

      const now = new Date();
      billPayment.status = 'captured';
      billPayment.providerPaymentId = gatewayPayment.id;
      billPayment.method = gatewayPayment.method || '';
      billPayment.capturedAt = now;

      const orders = await Order.find({ _id: { $in: billPayment.orderIds } }).session(session);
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
        order.paymentStatus = 'Paid';
        order.paidAt = now;
        order.billPaymentId = billPayment._id;
        await order.save({ session });
        paid.push(order);
      }
      billPayment.refundedAmountPaise = Math.min(overpaidPaise, billPayment.amountPaise);
      await billPayment.save({ session });
      outcome = { billPayment, paid };
    });
  } finally {
    await session.endSession();
  }
  if (!outcome) return { alreadyApplied: true };

  const { billPayment, paid } = outcome;
  for (const order of paid) {
    emitPaymentCaptured({
      cafeId: order.cafeId,
      order,
      payment: { amountPaise: order.totalPaise, currency: billPayment.currency, capturedAt: billPayment.capturedAt },
    });
  }
  const table = await Table.findById(billPayment.tableId);
  if (table) emitTableStatusUpdated({ cafeId: table.cafeId, table });

  if (billPayment.refundedAmountPaise > 0) {
    try {
      const gateway = getRazorpayGateway(razorpayGateway, razorpayConfig);
      const refund = await gateway.refundPayment(billPayment.providerPaymentId, {
        amount: billPayment.refundedAmountPaise,
        notes: { reason: 'Part of the table bill was already paid' },
      });
      await BillPayment.updateOne({ _id: billPayment._id }, { $set: { providerRefundId: refund?.id || null } });
    } catch (err) {
      const message = err?.error?.description || err?.message || 'Refund failed';
      console.error(`[bill] Refund for bill payment ${billPayment._id} failed:`, message);
      await BillPayment.updateOne({ _id: billPayment._id }, { $set: { refundError: message } });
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

/**
 * POST /api/public/:cafeSlug/bill/payment/verify
 * Checks the browser's Razorpay result with Razorpay itself before marking anything paid.
 */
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

  const billPayment = await BillPayment.findOne({
    cafeId: cafe._id,
    tableId: table._id,
    providerOrderId: razorpayOrderId,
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
    billPaymentId: billPayment._id,
    gatewayPayment,
    razorpayGateway,
    razorpayConfig,
  });
  return { verified: true, amountPaise: billPayment.amountPaise, ...result };
}

/**
 * Picks up a bill payment the browser never reported (closed tab, lost signal).
 * Returns true when something was newly marked paid.
 */
export async function refreshTableBillPayments({ cafe, table, razorpayGateway = null, razorpayConfig = {} }) {
  const pending = await BillPayment.find({
    cafeId: cafe._id,
    tableId: table._id,
    status: 'created',
    createdAt: { $gte: new Date(Date.now() - 12 * 60 * 60 * 1000) },
  }).limit(5);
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
          billPaymentId: billPayment._id,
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

/** Webhook path: returns null when the Razorpay order is not a table bill. */
export async function handleBillWebhook({ providerOrderId, paymentEntity, razorpayGateway, razorpayConfig }) {
  const billPayment = await BillPayment.findOne({ providerOrderId });
  if (!billPayment) return null;
  if (paymentEntity?.status === 'captured' && Number(paymentEntity.amount) === billPayment.amountPaise) {
    await applyBillCapture({
      billPaymentId: billPayment._id,
      gatewayPayment: paymentEntity,
      razorpayGateway,
      razorpayConfig,
    });
  }
  return { ok: true, tableBill: true };
}
