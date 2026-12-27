import { prisma, withTransaction } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { isUniqueViolation } from '../utils/prismaErrors.js';
import { emitTableSessionUpdated, emitTableStatusUpdated, emitUpiPaymentClaimed, emitUpiPaymentDecided } from '../socket/socketEvents.js';
import { markCounterRefundDue, recordCounterPayment } from './counterPaymentService.js';
import { findOpenSession, lockBillingParties, syncBillingPartyPaymentState } from './tableSessionService.js';
import { formatUpiPayment } from '../utils/formatUpiPayment.js';
import { getPaymentOptions } from '../utils/paymentOptions.js';
import { findOpenBillOrders, formatPublicOrderSummary, releaseTableForPaidOrders } from './orderService.js';
import { resolveAuthorizedCustomerOrder } from './paymentService.js';
import { getWaiterTableIds } from './waiterService.js';

const REFERENCE_PATTERN = /^\d{12}$/;
const STATUSES = ['claimed', 'confirmed', 'rejected'];

function upiError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function normalizeReference(raw) {
  const reference = String(raw ?? '').replace(/[\s-]+/g, '');
  if (reference === '') return '';
  if (!REFERENCE_PATTERN.test(reference)) {
    throw upiError('Enter all 12 digits of the UPI reference number (UTR), or leave it empty.', 400);
  }
  return reference;
}

async function createClaim({ cafe, table, orders, scope, billingPartyId = null, rawReference }) {
  const upi = getPaymentOptions(cafe).upi;
  if (!upi) throw upiError('This cafe does not take UPI payments right now.', 409);
  const reference = normalizeReference(rawReference);
  if (orders.length === 0) throw upiError('There is nothing left to pay.', 409);
  if (orders.some((order) => order.upi?.status === 'claimed')) {
    throw upiError('Your UPI payment is already waiting for the staff to confirm it.', 409);
  }

  const amountPaise = orders.reduce((total, order) => total + (order.totalPaise || 0), 0);
  if (amountPaise < 1) throw upiError('There is nothing left to pay.', 409);

  const cafeId = String(cafe.id || cafe._id);
  const tableId = String(table.id || table._id);
  const resolvedPartyId = billingPartyId || orders[0]?.billingPartyId || null;
  const orderIds = orders.map((order) => String(order.id || order._id));

  let payment;
  try {
    payment = await withTransaction(async (tx) => {
      await lockBillingParties(orders.map((order) => order.billingPartyId), tx);
      const created = await tx.upiPayment.create({
        data: {
          cafeId,
          tableId,
          tableNumber: table.number,
          tableSessionId: orders[0]?.tableSessionId || null,
          billingPartyId: resolvedPartyId ? String(resolvedPartyId) : null,
          scope,
          orderIds,
          orderNumbers: orders.map((order) => order.orderNumber),
          amountPaise,
          vpa: upi.vpa,
          reference,
          activeReference: reference || null,
        },
      });

      const freshOrders = await tx.order.findMany({
        where: {
          id: { in: orderIds },
          cafeId,
          paymentMethod: 'pay_at_counter',
          paymentStatus: 'Pending',
          status: { notIn: ['cancelled', 'rejected'] },
        },
      });

      const eligible = freshOrders.filter((o) => o.upi?.status !== 'claimed');
      if (eligible.length !== orderIds.length) {
        throw upiError('Your bill just changed. Please check the amount and try again.', 409);
      }

      for (const ord of eligible) {
        await tx.order.update({
          where: { id: ord.id },
          data: {
            upi: {
              chosen: Boolean(ord.upi?.chosen),
              status: 'claimed',
              paymentId: created.id,
              reference,
              rejectReason: '',
            },
          },
        });
      }

      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw upiError(
        'This UPI reference number was already used. Check the number in your UPI app and try again.',
        409
      );
    }
    throw err;
  }

  emitUpiPaymentClaimed({ cafeId, payment });
  return payment;
}

export async function claimOrderUpiPayment({ payload = {}, ...auth }) {
  const { cafe, order } = await resolveAuthorizedCustomerOrder(auth);
  if (order.paymentStatus === 'Paid') throw upiError('This order is already paid.', 409);
  if (order.paymentMethod !== 'pay_at_counter' || ['cancelled', 'rejected'].includes(order.status)) {
    throw upiError('This order cannot be paid by UPI.', 409);
  }
  const table = await prisma.table.findFirst({
    where: { id: order.tableId, cafeId: cafe.id },
  });
  if (!table) throw upiError('Table not found.', 404);

  const payment = await createClaim({
    cafe,
    table,
    orders: [order],
    scope: 'order',
    billingPartyId: order.billingPartyId || null,
    rawReference: payload.reference,
  });
  const fresh = await prisma.order.findUnique({ where: { id: order.id } });
  return { upiPayment: formatUpiPayment(payment), order: formatPublicOrderSummary(fresh, cafe) };
}

export async function claimTableBillUpiPayment({ cafe, table, billingParty = null, payload = {} }) {
  const orders = await findOpenBillOrders({
    cafe,
    table,
    billingPartyId: billingParty?.id || null,
  });
  const payment = await createClaim({
    cafe,
    table,
    orders,
    scope: 'bill',
    billingPartyId: billingParty?.id || null,
    rawReference: payload.reference,
  });
  return formatUpiPayment(payment);
}

async function staffScope({ cafeId, user }) {
  const tableIds = await getWaiterTableIds({ cafeId, user });
  return tableIds ? { tableId: { in: tableIds.map(String) } } : {};
}

export { formatUpiPayment };

export async function listUpiPayments({ cafeId, user, query = {} }) {
  const status = STATUSES.includes(query.status) ? query.status : 'claimed';
  const limit = Math.min(Math.max(Number.parseInt(query.limit, 10) || 50, 1), 100);
  const payments = await prisma.upiPayment.findMany({
    where: {
      cafeId: String(cafeId),
      status,
      ...(await staffScope({ cafeId, user })),
    },
    orderBy: { createdAt: status === 'claimed' ? 'asc' : 'desc' },
    take: limit,
  });
  return { upiPayments: payments.map(formatUpiPayment) };
}

async function decide({ cafeId, user, paymentId, decision, reason = '' }) {
  if (!isValidId(String(paymentId || ''))) throw upiError('Invalid payment.', 400);
  const cid = String(cafeId);
  const pid = String(paymentId).trim();
  const scope = await staffScope({ cafeId: cid, user });

  let payment;
  let orders = [];
  let releasedTable = null;
  await withTransaction(async (tx) => {
    const existing = await tx.upiPayment.findFirst({
      where: { id: pid, cafeId: cid, ...scope },
    });
    if (!existing) throw upiError('UPI payment not found.', 404);
    if (existing.status !== 'claimed') {
      throw upiError(`This payment was already ${existing.status}. Please refresh.`, 409);
    }

    payment = await tx.upiPayment.update({
      where: { id: existing.id },
      data: {
        status: decision,
        decidedAt: new Date(),
        decidedBy: { userId: String(user.id || user._id), name: user.name || '' },
        ...(decision === 'rejected' ? { rejectReason: reason, activeReference: null } : {}),
      },
    });

    const targetIds = Array.isArray(payment.orderIds) ? payment.orderIds.map(String) : [];
    const candidateOrders = targetIds.length
      ? await tx.order.findMany({ where: { id: { in: targetIds }, cafeId: cid } })
      : [];

    const partyIds = [
      ...new Set(
        [payment.billingPartyId, ...candidateOrders.map((o) => o.billingPartyId)].filter(Boolean)
      ),
    ];
    await lockBillingParties(partyIds, tx);

    const matchingOrders = candidateOrders.filter(
      (o) => String(o.upi?.paymentId || '') === payment.id
    );

    const now = new Date();
    for (const ord of matchingOrders) {
      let updated = await tx.order.update({
        where: { id: ord.id },
        data:
          decision === 'confirmed'
            ? {
                ...(ord.paymentStatus === 'Pending' ? { paymentStatus: 'Paid', paidAt: now } : {}),
                upi: { ...(ord.upi || {}), status: 'confirmed' },
              }
            : {
                upi: { ...(ord.upi || {}), status: 'rejected', rejectReason: reason },
              },
      });
      if (decision === 'confirmed' && ord.paymentStatus === 'Pending') {
        await recordCounterPayment(tx, {
          order: updated,
          method: 'upi',
          user: { id: user.id || user._id, name: user.name },
          upiPaymentId: payment.id,
        });
        // The order may have been cancelled while the payment waited to be checked
        updated = await markCounterRefundDue(tx, updated);
      }
      orders.push(updated);
    }

    if (decision === 'confirmed') {
      for (const partyId of partyIds) {
        await syncBillingPartyPaymentState(partyId, tx, {
          settledAsBill: payment.scope === 'bill' && partyId === payment.billingPartyId,
        });
      }
      releasedTable = await releaseTableForPaidOrders(orders, tx);
    }
  });

  emitUpiPaymentDecided({ cafeId: cid, payment, orders });
  if (releasedTable) emitTableStatusUpdated({ cafeId: cid, table: releasedTable });
  if (decision === 'confirmed' && payment?.tableId) {
    const session = await findOpenSession({ cafeId: cid, tableId: payment.tableId });
    if (session) emitTableSessionUpdated({ cafeId: cid, tableId: payment.tableId, session });
  }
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
