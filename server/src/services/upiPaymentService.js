import mongoose from 'mongoose';
import { Order } from '../models/Order.js';
import { Table } from '../models/Table.js';
import { UpiPayment } from '../models/UpiPayment.js';
import { emitUpiPaymentClaimed, emitUpiPaymentDecided } from '../socket/socketEvents.js';
import { formatUpiPayment } from '../utils/formatUpiPayment.js';
import { getPaymentOptions } from '../utils/paymentOptions.js';
import { findOpenBillOrders, formatPublicOrderSummary } from './orderService.js';
import { resolveAuthorizedCustomerOrder } from './paymentService.js';
import { getWaiterTableIds } from './waiterService.js';

// UPI reference numbers (also called UTR or RRN) are 12 digits
const REFERENCE_PATTERN = /^\d{12}$/;
const STATUSES = ['claimed', 'confirmed', 'rejected'];

function upiError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

// Optional: guests who cannot find it just say they paid, and staff match the payment by amount,
// time and the table/order note instead. When given, it must be a whole 12-digit reference.
function normalizeReference(raw) {
  const reference = String(raw ?? '').replace(/[\s-]+/g, '');
  if (reference === '') return '';
  if (!REFERENCE_PATTERN.test(reference)) {
    throw upiError('Enter all 12 digits of the UPI reference number (UTR), or leave it empty.', 400);
  }
  return reference;
}

/** Records the guest's UPI payment for the given orders, for staff to check. */
async function createClaim({ cafe, table, orders, scope, rawReference }) {
  const upi = getPaymentOptions(cafe).upi;
  if (!upi) throw upiError('This cafe does not take UPI payments right now.', 409);
  const reference = normalizeReference(rawReference);
  if (orders.length === 0) throw upiError('There is nothing left to pay.', 409);
  if (orders.some((order) => order.upi?.status === 'claimed')) {
    throw upiError('Your UPI payment is already waiting for the staff to confirm it.', 409);
  }

  const amountPaise = orders.reduce((total, order) => total + (order.totalPaise || 0), 0);
  if (amountPaise < 1) throw upiError('There is nothing left to pay.', 409);

  const session = await mongoose.startSession();
  let payment;
  try {
    await session.withTransaction(async () => {
      [payment] = await UpiPayment.create(
        [
          {
            cafeId: cafe._id,
            tableId: table._id,
            tableNumber: table.number,
            tableSessionId: orders[0]?.tableSessionId || null,
            scope,
            orderIds: orders.map((order) => order._id),
            orderNumbers: orders.map((order) => order.orderNumber),
            amountPaise,
            vpa: upi.vpa,
            reference,
            // Only real references are checked for reuse (the unique index skips null)
            activeReference: reference || null,
          },
        ],
        { session }
      );
      // Only orders that are still unpaid and have no other open claim
      const result = await Order.updateMany(
        {
          _id: { $in: orders.map((order) => order._id) },
          cafeId: cafe._id,
          paymentMethod: 'pay_at_counter',
          paymentStatus: 'Pending',
          status: { $nin: ['cancelled', 'rejected'] },
          'upi.status': { $ne: 'claimed' },
        },
        {
          $set: {
            'upi.status': 'claimed',
            'upi.paymentId': payment._id,
            'upi.reference': reference,
            'upi.rejectReason': '',
          },
        },
        { session }
      );
      if (result.modifiedCount !== orders.length) {
        throw upiError('Your bill just changed. Please check the amount and try again.', 409);
      }
    });
  } catch (err) {
    if (err?.code === 11000) {
      throw upiError(
        'This UPI reference number was already used. Check the number in your UPI app and try again.',
        409
      );
    }
    throw err;
  } finally {
    await session.endSession();
  }

  emitUpiPaymentClaimed({ cafeId: cafe._id, payment });
  return payment;
}

/** POST /api/public/:cafeSlug/orders/:orderNumber/upi: pay one order (pay in advance). */
export async function claimOrderUpiPayment({ payload = {}, ...auth }) {
  const { cafe, order } = await resolveAuthorizedCustomerOrder(auth);
  if (order.paymentStatus === 'Paid') throw upiError('This order is already paid.', 409);
  if (order.paymentMethod !== 'pay_at_counter' || ['cancelled', 'rejected'].includes(order.status)) {
    throw upiError('This order cannot be paid by UPI.', 409);
  }
  const table = await Table.findOne({ _id: order.tableId, cafeId: cafe._id });
  if (!table) throw upiError('Table not found.', 404);

  const payment = await createClaim({ cafe, table, orders: [order], scope: 'order', rawReference: payload.reference });
  const fresh = await Order.findById(order._id);
  return { upiPayment: formatUpiPayment(payment), order: formatPublicOrderSummary(fresh, cafe) };
}

/** POST /api/public/:cafeSlug/bill/upi: pay the whole table bill (pay at the end). */
export async function claimTableBillUpiPayment({ cafe, table, payload = {} }) {
  const orders = await findOpenBillOrders({ cafe, table });
  const payment = await createClaim({ cafe, table, orders, scope: 'bill', rawReference: payload.reference });
  return formatUpiPayment(payment);
}

// ---------------------------------------------------------------------------
// Staff: list, confirm, reject
// ---------------------------------------------------------------------------

async function staffScope({ cafeId, user }) {
  // Waiters see their own tables and unassigned ones; owners and managers see every table
  const tableIds = await getWaiterTableIds({ cafeId, user });
  return tableIds ? { tableId: { $in: tableIds } } : {};
}

export { formatUpiPayment };

export async function listUpiPayments({ cafeId, user, query = {} }) {
  const status = STATUSES.includes(query.status) ? query.status : 'claimed';
  const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 50, 1), 100);
  const payments = await UpiPayment.find({
    cafeId: new mongoose.Types.ObjectId(String(cafeId)),
    status,
    ...(await staffScope({ cafeId, user })),
  })
    .sort({ createdAt: status === 'claimed' ? 1 : -1 })
    .limit(limit)
    .lean();
  return { upiPayments: payments.map(formatUpiPayment) };
}

async function decide({ cafeId, user, paymentId, decision, reason = '' }) {
  if (!mongoose.Types.ObjectId.isValid(String(paymentId))) throw upiError('Invalid payment.', 400);
  const scope = await staffScope({ cafeId, user });
  const session = await mongoose.startSession();
  let payment;
  let orders = [];
  try {
    await session.withTransaction(async () => {
      payment = await UpiPayment.findOne({ _id: paymentId, cafeId, ...scope }).session(session);
      if (!payment) throw upiError('UPI payment not found.', 404);
      if (payment.status !== 'claimed') {
        throw upiError(`This payment was already ${payment.status}. Please refresh.`, 409);
      }
      payment.status = decision;
      payment.decidedAt = new Date();
      payment.decidedBy = { userId: user._id, name: user.name || '' };
      if (decision === 'rejected') {
        payment.rejectReason = reason;
        payment.activeReference = null;
      }
      await payment.save({ session });

      const match = { _id: { $in: payment.orderIds }, cafeId, 'upi.paymentId': payment._id };
      if (decision === 'confirmed') {
        const now = new Date();
        await Order.updateMany(
          { ...match, paymentStatus: 'Pending' },
          { $set: { paymentStatus: 'Paid', paidAt: now } },
          { session }
        );
        await Order.updateMany(match, { $set: { 'upi.status': 'confirmed' } }, { session });
      } else {
        await Order.updateMany(
          match,
          { $set: { 'upi.status': 'rejected', 'upi.rejectReason': reason } },
          { session }
        );
      }
      orders = await Order.find(match).session(session);
    });
  } finally {
    await session.endSession();
  }

  emitUpiPaymentDecided({ cafeId, payment, orders });
  return { upiPayment: formatUpiPayment(payment) };
}

export function confirmUpiPayment({ cafeId, user, paymentId }) {
  return decide({ cafeId, user, paymentId, decision: 'confirmed' });
}

export function rejectUpiPayment({ cafeId, user, paymentId, body = {} }) {
  const reason =
    typeof body.reason === 'string' && body.reason.trim()
      ? body.reason.trim().slice(0, 200)
      : 'The cafe could not find this payment.';
  return decide({ cafeId, user, paymentId, decision: 'rejected', reason });
}
