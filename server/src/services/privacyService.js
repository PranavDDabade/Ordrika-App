import { toOrderNumber } from '../utils/orderNumber.js';
import { prisma, withTransaction } from '../config/db.js';
import { normalizePhone } from './notificationService.js';
import { createAdminError, recordAdminAudit, toObjectId } from './admin/adminHelpers.js';

/**
 * What a guest agrees to when they tick the offers box, in each language of the guest pages.
 * The words are saved with the consent, so they must match the checkout page (a test checks this).
 */
export const OFFER_CONSENT_WORDING = {
  en: 'Send me offers from this cafe',
  hi: 'मुझे इस कैफ़े के ऑफ़र भेजें',
  mr: 'मला या कॅफेच्या ऑफर पाठवा',
};

// The kitchen and waiters still need the details of these orders
const OPEN_STATUSES = ['new', 'accepted', 'preparing', 'ready'];
const NO_DETAILS = { name: 'Guest', email: '', phone: '' };

/** Saves that the guest who placed this order ticked the offers box. Never called unless they did. */
export async function recordOfferConsent(tx, { cafeId, phone, language, orderNumber }) {
  const agreed = {
    wording: OFFER_CONSENT_WORDING[language] || OFFER_CONSENT_WORDING.en,
    orderNumber,
    agreedAt: new Date(),
    withdrawnAt: null,
  };
  await tx.offerConsent.upsert({
    where: { cafeId_phone: { cafeId, phone } },
    create: { cafeId, phone, ...agreed },
    update: agreed,
  });
}

function requirePhone(raw) {
  const phone = normalizePhone(raw);
  if (!phone) {
    throw createAdminError('Enter a valid mobile number (10 digits, or with country code).', 400);
  }
  return phone;
}

function phoneOrders(cafeId, phone) {
  return { cafeId, customerDetails: { path: ['phone'], equals: phone } };
}

/** What the cafe holds about one mobile number, so the owner can check before deleting it. */
export async function findGuestDetails({ cafeId, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const phone = requirePhone(body?.phone);

  const [orders, points, consent] = await Promise.all([
    prisma.order.findMany({
      where: phoneOrders(cafeUuid, phone),
      orderBy: { orderNumber: 'desc' },
      select: { orderNumber: true, status: true, customerDetails: true, receivedAt: true },
    }),
    prisma.loyaltyAccount.findUnique({ where: { cafeId_phone: { cafeId: cafeUuid, phone } } }),
    prisma.offerConsent.findUnique({ where: { cafeId_phone: { cafeId: cafeUuid, phone } } }),
  ]);

  const names = [...orders.map((o) => o.customerDetails?.name), points?.name];
  return {
    guest: {
      found: Boolean(orders.length || points || consent),
      names: [...new Set(names.filter((name) => name && name !== 'Guest'))].slice(0, 5),
      ordersCount: orders.length,
      lastOrderAt: orders[0]?.receivedAt || null,
      openOrderNumbers: orders.filter((o) => OPEN_STATUSES.includes(o.status)).map((o) => o.orderNumber),
      loyalty: points ? { pointsBalance: points.pointsBalance, visits: points.visits } : null,
      offers: consent
        ? {
            agreed: !consent.withdrawnAt,
            wording: consent.wording,
            agreedAt: consent.agreedAt,
            withdrawnAt: consent.withdrawnAt,
          }
        : null,
    },
  };
}

/** The guest told the cafe that they no longer want offers. */
export async function stopGuestOffers({ cafeId, workspaceName, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const phone = requirePhone(body?.phone);
  const stopped = await prisma.offerConsent.updateMany({
    where: { cafeId: cafeUuid, phone, withdrawnAt: null },
    data: { withdrawnAt: new Date() },
  });
  if (stopped.count > 0) {
    await recordAdminAudit({
      cafeId: cafeUuid,
      workspaceName,
      user,
      action: 'admin.privacy.offers_stopped',
      event: 'Stopped offers for one guest',
    });
  }
  return findGuestDetails({ cafeId, body });
}

/**
 * Takes a guest's details out of these orders. Dishes, amounts, tax and payments stay as they are,
 * so reports and bills keep adding up.
 */
async function clearOrders(tx, cafeId, orders) {
  const open = orders.filter((order) => OPEN_STATUSES.includes(order.status));
  if (open.length > 0) {
    const numbers = open.map((order) => `#${order.orderNumber}`).join(', ');
    throw createAdminError(
      `Order ${numbers} is still being prepared. Finish or cancel it, then delete the details.`,
      409
    );
  }

  for (const order of orders) {
    await tx.order.update({
      where: { id: order.id },
      data: {
        customerDetails: NO_DETAILS,
        participantLabel: '',
        notifyChannel: null,
        noteTag: null,
        noteText: '',
        items: (order.items || []).map((item) => ({ ...item, specialInstructions: '' })),
      },
    });
  }
  await tx.feedback.updateMany({
    where: { cafeId, orderId: { in: orders.map((order) => order.id) } },
    data: { comment: '' },
  });

  const names = new Set(orders.map((o) => o.customerDetails?.name).filter((n) => n && n !== 'Guest'));
  await clearNicknames(tx, cafeId, orders, names);
}

/** The nickname the guest chose at the table is also on their other orders, and can name a bill. */
async function clearNicknames(tx, cafeId, orders, names) {
  const seats = new Map();
  for (const { tableSessionId, participantId } of orders) {
    if (tableSessionId && participantId) {
      seats.set(`${tableSessionId}:${participantId}`, { tableSessionId, participantId });
    }
  }

  for (const { tableSessionId, participantId } of seats.values()) {
    const participant = await tx.tableSessionParticipant.findFirst({
      where: { cafeId, sessionId: tableSessionId, participantId },
    });
    const ownNames = [...names, participant?.displayName].filter(Boolean);
    await tx.tableSessionParticipant.updateMany({
      where: { cafeId, sessionId: tableSessionId, participantId },
      data: { displayName: '' },
    });
    await tx.order.updateMany({
      where: { cafeId, tableSessionId, participantId },
      data: { participantLabel: '' },
    });
    // What this guest wrote about a friend's order at the same table
    await tx.feedback.updateMany({
      where: { cafeId, participantId, order: { tableSessionId } },
      data: { comment: '' },
    });

    const bills = await tx.billingParty.findMany({
      where: { cafeId, tableSessionId, name: { in: ownNames } },
    });
    for (const bill of bills) {
      const name = `Bill ${bill.partyNumber}`;
      await tx.billingParty.update({ where: { id: bill.id }, data: { name } });
      await tx.order.updateMany({
        where: { cafeId, billingPartyId: bill.id },
        data: { billingPartyLabel: name },
      });
    }
  }
}

/** Deletes everything held about one mobile number. This can't be undone. */
export async function deleteGuestDetails({ cafeId, workspaceName, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const phone = requirePhone(body?.phone);

  const ordersCleared = await withTransaction(async (tx) => {
    const orders = await tx.order.findMany({ where: phoneOrders(cafeUuid, phone) });
    await clearOrders(tx, cafeUuid, orders);
    const points = await tx.loyaltyAccount.deleteMany({ where: { cafeId: cafeUuid, phone } });
    const consents = await tx.offerConsent.deleteMany({ where: { cafeId: cafeUuid, phone } });
    if (orders.length + points.count + consents.count === 0) {
      throw createAdminError('Nothing is saved for this mobile number.', 404);
    }
    // The log says that it happened, never whose details they were
    await recordAdminAudit(
      {
        cafeId: cafeUuid,
        workspaceName,
        user,
        action: 'admin.privacy.guest_deleted',
        event: `Deleted one guest's details (${orders.length} ${orders.length === 1 ? 'order' : 'orders'})`,
      },
      tx
    );
    return orders.length;
  });
  return { deleted: true, ordersCleared };
}

/** Deletes the guest details of one order, for guests who gave no mobile number. */
export async function deleteOrderGuestDetails({ cafeId, workspaceName, user, orderNumber }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const number = toOrderNumber(orderNumber);
  if (!number) throw createAdminError('Invalid order number.', 400);

  await withTransaction(async (tx) => {
    const order = await tx.order.findFirst({ where: { cafeId: cafeUuid, orderNumber: number } });
    if (!order) throw createAdminError('Order not found.', 404);
    await clearOrders(tx, cafeUuid, [order]);
    await recordAdminAudit(
      {
        cafeId: cafeUuid,
        workspaceName,
        user,
        action: 'admin.privacy.order_details_deleted',
        event: `Deleted the guest's details from order #${number}`,
        orderId: order.id,
        orderNumber: number,
      },
      tx
    );
  });
  return { deleted: true, ordersCleared: 1 };
}
