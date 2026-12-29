import { prisma, withTransaction } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { isUniqueViolation } from '../utils/prismaErrors.js';
import { getNextSequence } from '../models/Counter.js';
import {
  decryptBillingPartyCode,
  generateBillingPartyCode,
  generateParticipantCredential,
  hashInviteToken,
  hashJoinCode,
  hashParticipantToken,
  normalizeJoinCode,
} from '../models/TableSession.js';
import {
  NOT_COLLECTED,
  assertNoUpiClaim,
  parseCounterMethod,
  recordCounterPayment,
} from './counterPaymentService.js';
import {
  emitTableParticipantJoined,
  emitTableSessionClosed,
  emitTableSessionUpdated,
  emitTableStatusUpdated,
} from '../socket/socketEvents.js';

export const TABLE_SESSION_IDLE_MS = 12 * 60 * 60 * 1000;
export const MAX_SESSION_PARTICIPANTS = 30;
const OPEN_STATUSES = ['active', 'closing'];
const TERMINAL_ORDER_STATUSES = ['completed', 'cancelled', 'rejected'];
const SETTLED_PAYMENT_STATUSES = ['Paid', 'Refunded', 'Partially refunded'];

/** Orders that belong on a bill: not cancelled, and not closed by a manager as never paid. */
const isOnBill = (o) =>
  !['cancelled', 'rejected'].includes(o.status) && o.paymentStatus !== NOT_COLLECTED;

function sessionError(message, statusCode, code, details) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  if (details) err.details = details;
  return err;
}

export function sessionEndedError() {
  return sessionError(
    'Your table session has ended. Scan the table QR code again to start a new one.',
    401,
    'TABLE_SESSION_ENDED'
  );
}

/** The same answer whether a group code is wrong, of another table, or of a group that has closed. */
function groupCodeError() {
  return sessionError(
    'This code is not valid or has expired. Check it with your group or ask a staff member.',
    404,
    'INVALID_JOIN_CODE'
  );
}

function inviteLinkError() {
  return sessionError(
    'This invitation link has expired or was replaced. Ask your friend for a new one.',
    404,
    'INVITE_INVALID'
  );
}

/** Nobody has used the table for 12 hours: its groups and their codes can no longer be reopened. */
function isSessionExpired(session, table) {
  const idleFor = Date.now() - new Date(session.lastActivityAt || session.startedAt).getTime();
  return idleFor > TABLE_SESSION_IDLE_MS && !table.activeOrderId;
}

export function participantLabel(session, participant) {
  if (!participant) return '';
  if (participant.displayName) return participant.displayName;
  const participants = session?.participants || [];
  const index = participants.findIndex((p) => p.participantId === participant.participantId);
  return `Guest ${index >= 0 ? index + 1 : participants.length + 1}`;
}

export function partyDisplayName(party) {
  if (!party) return '';
  return party.name || `Bill ${party.partyNumber}`;
}

function normalizePartyName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[^\p{L}\p{N} .'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

function normalizePartyKind(raw) {
  return raw === 'individual' ? 'individual' : 'group';
}

export function formatSessionForGuest(session, participant = null, explicitParty = null) {
  const participants = session?.participants || [];
  const party =
    explicitParty ||
    participant?.billingParty ||
    (participant?.billingPartyId && Array.isArray(session?.billingParties)
      ? session.billingParties.find((bp) => String(bp.id) === String(participant.billingPartyId))
      : null);
  const partyParticipants = party
    ? participants.filter((p) => String(p.billingPartyId) === String(party.id))
    : [];
  return {
    number: session.number,
    status: session.status,
    tableNumber: session.tableNumber,
    startedAt: session.startedAt,
    participantCount: participants.length,
    ...(participant
      ? {
          participant: {
            participantId: participant.participantId,
            label: participantLabel(session, participant),
            displayName: participant.displayName || '',
            billingPartyId: party ? String(party.id) : participant.billingPartyId || null,
            joinedAt: participant.joinedAt,
          },
        }
      : {}),
    ...(party
      ? {
          billingParty: {
            id: String(party.id),
            partyNumber: party.partyNumber,
            name: partyDisplayName(party),
            kind: party.kind || 'group',
            joinCode: decryptBillingPartyCode(party),
            paymentStatus: party.paymentStatus || 'unpaid',
            isPaidLocked: Boolean(party.isPaidLocked),
            paidAt: party.paidAt || null,
            participantCount: partyParticipants.length,
            participants: partyParticipants.map((p) => ({
              label: participantLabel(session, p),
            })),
          },
        }
      : {}),
  };
}

export function formatSessionForStaff(session) {
  if (!session) return null;
  const participants = session.participants || [];
  const parties = session.billingParties || [];
  return {
    sessionId: String(session.id || session._id),
    number: session.number,
    status: session.status,
    tableNumber: session.tableNumber,
    startedAt: session.startedAt,
    closeRequestedAt: session.closeRequestedAt || null,
    participantCount: participants.length,
    billingPartyCount: parties.length,
    participants: participants.map((p) => ({
      participantId: p.participantId,
      billingPartyId: p.billingPartyId ? String(p.billingPartyId) : null,
      label: participantLabel(session, p),
      joinedAt: p.joinedAt,
    })),
    orderCount: session.orderCount || 0,
  };
}

function normalizeDisplayName(raw) {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[^\p{L}\p{N} .'-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 40);
}

export function findOpenSession({ cafeId, tableId }, tx = null) {
  const client = tx || prisma;
  return client.tableSession.findFirst({
    where: { cafeId: String(cafeId), tableId: String(tableId), isOpen: true },
    include: {
      participants: { orderBy: { joinedAt: 'asc' } },
      billingParties: { orderBy: { partyNumber: 'asc' } },
    },
  });
}

export async function createBillingPartyRecord(
  { cafeId, tableId, sessionId, kind = 'group', name = '' },
  tx = null
) {
  const client = tx || prisma;
  const cleanKind = normalizePartyKind(kind);
  const cleanName = normalizePartyName(name);
  const partyNumber = await getNextSequence(
    String(cafeId),
    `billingParty:${String(sessionId)}`,
    client,
    0
  );
  const { codeHash, codeEncrypted } = generateBillingPartyCode({
    cafeId,
    tableId,
    sessionId,
  });
  return client.billingParty.create({
    data: {
      cafeId: String(cafeId),
      tableId: String(tableId),
      tableSessionId: String(sessionId),
      partyNumber,
      name: cleanName || (cleanKind === 'individual' ? `Guest Bill ${partyNumber}` : `Bill ${partyNumber}`),
      kind: cleanKind,
      joinCodeHash: codeHash,
      joinCodeEncrypted: codeEncrypted,
    },
  });
}

/**
 * Makes payments, new orders and group switches on the same bill wait for each other. Call inside
 * a transaction, before changing the bill's orders. Ids are sorted so two callers cannot deadlock.
 */
export async function lockBillingParties(billingPartyIds, tx) {
  const ids = [...new Set((billingPartyIds || []).filter(Boolean).map(String))].sort();
  for (const id of ids) {
    await tx.$queryRaw`SELECT id FROM billing_parties WHERE id = ${id}::uuid FOR NO KEY UPDATE`;
  }
}

/**
 * Recalculates a bill's payment status from its orders. `settledAsBill` is set when the whole bill
 * was paid (not one order): only that locks the bill, and never while an order is still unpaid.
 */
export async function syncBillingPartyPaymentState(
  billingPartyId,
  tx = null,
  { settledAsBill = false } = {}
) {
  if (!billingPartyId) return null;
  const client = tx || prisma;
  const partyId = String(billingPartyId);
  const party = await client.billingParty.findUnique({ where: { id: partyId } });
  if (!party) return null;

  const orders = await client.order.findMany({
    where: {
      billingPartyId: partyId,
      status: { notIn: ['cancelled', 'rejected'] },
    },
    select: {
      id: true,
      totalPaise: true,
      paymentStatus: true,
      paymentMethod: true,
      status: true,
    },
  });

  const billable = orders.filter(
    (o) =>
      isOnBill(o) &&
      (o.paymentMethod === 'pay_at_counter' || SETTLED_PAYMENT_STATUSES.includes(o.paymentStatus))
  );
  const totalPaise = billable.reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const paidPaise = billable
    .filter((o) => SETTLED_PAYMENT_STATUSES.includes(o.paymentStatus))
    .reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const allOrdersSettled =
    billable.length > 0 &&
    billable.every((o) => SETTLED_PAYMENT_STATUSES.includes(o.paymentStatus)) &&
    paidPaise >= totalPaise;

  const shouldLockPaid = allOrdersSettled && (settledAsBill || party.isPaidLocked);
  const nextStatus = allOrdersSettled
    ? 'paid'
    : paidPaise > 0
      ? 'partial'
      : 'unpaid';

  return client.billingParty.update({
    where: { id: partyId },
    data: {
      paymentStatus: nextStatus,
      isPaidLocked: shouldLockPaid,
      paidAt: allOrdersSettled ? party.paidAt || new Date() : null,
    },
  });
}

async function nextSessionNumber(cafeId, tx = null) {
  return getNextSequence(cafeId, 'tableSession', tx, 0);
}

export async function getOrOpenSession({ cafe, table }) {
  const cafeId = String(cafe.id || cafe._id);
  const tableId = String(table.id || table._id);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const existing = await findOpenSession({ cafeId, tableId });
    if (existing) {
      if (isSessionExpired(existing, table)) {
        await closeSessionRecord(existing, { reason: 'expired' });
        continue;
      }
      return { session: existing, created: false };
    }

    const number = await nextSessionNumber(cafeId);
    try {
      const now = new Date();
      const created = await prisma.tableSession.create({
        data: {
          cafeId,
          tableId,
          tableNumber: table.number,
          number,
          status: 'active',
          isOpen: true,
          startedAt: now,
          lastActivityAt: now,
        },
        include: {
          participants: { orderBy: { joinedAt: 'asc' } },
          billingParties: { orderBy: { partyNumber: 'asc' } },
        },
      });
      emitTableSessionUpdated({ cafeId, tableId, session: created });
      return { session: created, created: true };
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
  throw sessionError('Could not open the table session. Please try again.', 503);
}

export async function resolveParticipant({ cafe, table, rawParticipantToken }) {
  const raw = typeof rawParticipantToken === 'string' ? rawParticipantToken.trim() : '';
  if (!/^[a-f0-9]{64}$/.test(raw)) return { session: null, participant: null };
  const tokenHash = hashParticipantToken(raw);
  const cafeId = String(cafe.id || cafe._id);
  const tableId = String(table.id || table._id);

  const participantRow = await prisma.tableSessionParticipant.findFirst({
    where: {
      cafeId,
      tokenHash,
      session: {
        cafeId,
        tableId,
        isOpen: true,
      },
    },
    include: {
      billingParty: true,
      session: {
        include: {
          participants: { orderBy: { joinedAt: 'asc' } },
          billingParties: { orderBy: { partyNumber: 'asc' } },
        },
      },
    },
  });

  if (!participantRow?.session || isSessionExpired(participantRow.session, table)) return { session: null, participant: null };
  const session = participantRow.session;
  const participant =
    session.participants.find((p) => p.participantId === participantRow.participantId) || null;
  if (participant) {
    participant.billingParty = participantRow.billingParty || null;
  }
  return { session, participant };
}

async function cleanupUnusedParty(partyId, tx) {
  if (!partyId) return;
  const [remainingMembers, remainingOrders] = await Promise.all([
    tx.tableSessionParticipant.count({ where: { billingPartyId: String(partyId) } }),
    tx.order.count({ where: { billingPartyId: String(partyId) } }),
  ]);
  if (remainingMembers === 0 && remainingOrders === 0) {
    await tx.billingParty.deleteMany({ where: { id: String(partyId) } });
  }
}

/** Takes a guest's own unpaid orders along when they switch bills, so nobody else is left with them. */
async function moveUnpaidOrders({ sessionId, participantId, fromPartyId, toParty }, tx) {
  const unpaid = await tx.order.findMany({
    where: {
      tableSessionId: String(sessionId),
      participantId,
      billingPartyId: String(fromPartyId),
      paymentStatus: { notIn: [...SETTLED_PAYMENT_STATUSES, NOT_COLLECTED] },
      status: { notIn: ['cancelled', 'rejected'] },
    },
    select: { id: true, upi: true },
  });
  if (unpaid.some((o) => o.upi?.status === 'claimed')) {
    throw sessionError(
      'Staff are still checking your UPI payment. You can switch bills once it is confirmed.',
      409,
      'UPI_CHECK_PENDING'
    );
  }
  if (unpaid.length === 0) return;
  await tx.order.updateMany({
    where: { id: { in: unpaid.map((o) => o.id) } },
    data: { billingPartyId: String(toParty.id), billingPartyLabel: partyDisplayName(toParty) },
  });
}

function assertPartyOpen(party) {
  if (party.isPaidLocked) {
    throw sessionError(
      'This group bill has already been paid. Start a new bill instead.',
      409,
      'BILLING_PARTY_PAID'
    );
  }
}

async function findPartyByCode({ cafeId, sessionId, joinCode }, tx) {
  const normalized = normalizeJoinCode(joinCode);
  const party = normalized
    ? await tx.billingParty.findFirst({
        where: {
          tableSessionId: String(sessionId),
          joinCodeHash: hashJoinCode({ cafeId, sessionId, joinCode: normalized }),
        },
      })
    : null;
  if (!party) throw groupCodeError();
  return party;
}

async function findPartyByInvite({ sessionId, inviteToken }, tx) {
  const invite = await tx.billingPartyInvite.findFirst({
    where: {
      tokenHash: hashInviteToken(inviteToken),
      revokedAt: null,
      expiresAt: { gt: new Date() },
      billingParty: { tableSessionId: String(sessionId), isPaidLocked: false },
    },
    include: { billingParty: true },
  });
  if (!invite) throw inviteLinkError();
  return invite.billingParty;
}

/** The existing group a guest asks to join, by its code or an invitation. A paid one takes nobody. */
async function findPartyToJoin({ cafeId, sessionId, joinCode, inviteToken }, tx) {
  if (inviteToken) return findPartyByInvite({ sessionId, inviteToken }, tx);
  const party = await findPartyByCode({ cafeId, sessionId, joinCode }, tx);
  if (party.isPaidLocked) throw groupCodeError();
  return party;
}

/**
 * Someone follows an invitation on a phone that is in another group. That group keeps its orders and
 * its bill, because the phone may have changed hands; only a group nobody used is tidied away.
 */
async function leaveUnusedGroup(participant, tx) {
  const partyId = participant?.billingPartyId;
  if (!partyId) return;
  const [members, orders] = await Promise.all([
    tx.tableSessionParticipant.count({ where: { billingPartyId: String(partyId) } }),
    tx.order.count({ where: { billingPartyId: String(partyId) } }),
  ]);
  if (members !== 1 || orders !== 0) return;
  await tx.tableSessionParticipant.deleteMany({ where: { id: participant.id } });
  await cleanupUnusedParty(partyId, tx);
}

/** Gives a phone a fresh credential in one group. Returns null when the table is full. */
async function addParticipant({ session, party, displayName = '' }, tx) {
  const count = await tx.tableSessionParticipant.count({ where: { sessionId: session.id } });
  if (count >= MAX_SESSION_PARTICIPANTS) return null;
  const credential = generateParticipantCredential();
  const now = new Date();
  await tx.tableSessionParticipant.create({
    data: {
      sessionId: session.id,
      cafeId: session.cafeId,
      billingPartyId: party.id,
      participantId: credential.participantId,
      tokenHash: credential.tokenHash,
      displayName,
      joinedAt: now,
      lastSeenAt: now,
    },
  });
  const updated = await tx.tableSession.update({
    where: { id: session.id },
    data: { lastActivityAt: now },
    include: {
      participants: { orderBy: { joinedAt: 'asc' } },
      billingParties: { orderBy: { partyNumber: 'asc' } },
    },
  });
  return { session: updated, party, credential };
}

function announceNewParticipant({ cafeId, tableId, added }) {
  if (!added) {
    throw sessionError(
      'This table already has the most phones that can join. Please ask a staff member.',
      409,
      'TABLE_SESSION_FULL'
    );
  }
  const { session, party, credential } = added;
  const participant = session.participants.find(
    (p) => p.participantId === credential.participantId
  );
  emitTableParticipantJoined({ cafeId, tableId, session, participant });
  emitTableSessionUpdated({ cafeId, tableId, session });
  return {
    session,
    participant,
    billingParty: party,
    participantToken: credential.rawToken,
    rejoined: false,
  };
}

/**
 * Opens an earlier group again with its access code, on any phone at the table. The phone gets a
 * fresh credential. Works until the table is closed, also when the bill was paid (to look at it).
 */
export async function recoverGroup({ cafe, table, accessCode }) {
  const cafeId = String(cafe.id || cafe._id);
  const tableId = String(table.id || table._id);
  const open = await findOpenSession({ cafeId, tableId });
  if (!open || isSessionExpired(open, table)) throw groupCodeError();

  const added = await withTransaction(async (tx) => {
    const session = await tx.tableSession.findFirst({ where: { id: open.id, isOpen: true } });
    if (!session) throw groupCodeError();
    const party = await findPartyByCode({ cafeId, sessionId: session.id, joinCode: accessCode }, tx);
    return addParticipant({ session, party }, tx);
  });
  return announceNewParticipant({ cafeId, tableId, added });
}

export async function joinTableSession({
  cafe,
  table,
  rawParticipantToken,
  displayName,
  mode = '',
  joinCode = '',
  inviteToken = '',
  partyName = '',
  kind = 'group',
}) {
  const name = normalizeDisplayName(displayName);
  const cleanJoinCode = typeof joinCode === 'string' ? joinCode.trim() : '';
  const cleanInvite = typeof inviteToken === 'string' ? inviteToken.trim() : '';
  const joinsExisting = Boolean(cleanJoinCode || cleanInvite);
  const wantNewBill = mode === 'new_bill' && !joinsExisting;
  const cafeId = String(cafe.id || cafe._id);
  const tableId = String(table.id || table._id);

  let known = await resolveParticipant({ cafe, table, rawParticipantToken });
  let leaving = null;
  if (cleanInvite && known.participant) {
    const party = await findPartyByInvite({ sessionId: known.session.id, inviteToken: cleanInvite }, prisma);
    if (String(party.id) !== String(known.participant.billingPartyId)) {
      leaving = known.participant;
      known = { session: null, participant: null };
    }
  }
  if (known.session && known.participant) {
    const now = new Date();
    const switchingParty = Boolean(joinsExisting || wantNewBill);
    if (switchingParty && known.session.status !== 'active') {
      throw sessionError(
        'Staff are closing this table. Please ask them if you would like to order.',
        409,
        'TABLE_SESSION_CLOSING'
      );
    }

    const updated = await withTransaction(async (tx) => {
      const open = await tx.tableSession.findFirst({
        where: { id: known.session.id, isOpen: true },
        select: { id: true, status: true },
      });
      if (!open) return null;

      let targetPartyId = known.participant.billingPartyId || null;
      const previousPartyId = targetPartyId;
      let targetParty = null;

      if (joinsExisting) {
        const found = await findPartyToJoin(
          { cafeId, sessionId: open.id, joinCode: cleanJoinCode, inviteToken: cleanInvite },
          tx
        );
        targetParty = found;
        targetPartyId = found.id;
      } else if (wantNewBill || !targetPartyId) {
        const createdParty = await createBillingPartyRecord(
          {
            cafeId,
            tableId,
            sessionId: open.id,
            kind,
            name: partyName || name,
          },
          tx
        );
        targetParty = createdParty;
        targetPartyId = createdParty.id;
      }

      const movingBill =
        previousPartyId && targetParty && String(previousPartyId) !== String(targetPartyId);
      if (movingBill) {
        await lockBillingParties([previousPartyId, targetPartyId], tx);
        // The other bill may have been paid while this phone waited for the lock
        const current = await tx.billingParty.findUnique({ where: { id: String(targetPartyId) } });
        if (!current) throw sessionError('That bill is no longer open. Please try again.', 409);
        assertPartyOpen(current);
        await moveUnpaidOrders(
          {
            sessionId: open.id,
            participantId: known.participant.participantId,
            fromPartyId: previousPartyId,
            toParty: current,
          },
          tx
        );
      }

      await tx.tableSessionParticipant.update({
        where: {
          sessionId_participantId: {
            sessionId: known.session.id,
            participantId: known.participant.participantId,
          },
        },
        data: {
          lastSeenAt: now,
          ...(name ? { displayName: name } : {}),
          ...(targetPartyId ? { billingPartyId: targetPartyId } : {}),
        },
      });

      if (movingBill) {
        await syncBillingPartyPaymentState(previousPartyId, tx);
        await syncBillingPartyPaymentState(targetPartyId, tx);
        await cleanupUnusedParty(previousPartyId, tx);
      }

      return tx.tableSession.update({
        where: { id: known.session.id },
        data: { lastActivityAt: now },
        include: {
          participants: { orderBy: { joinedAt: 'asc' } },
          billingParties: { orderBy: { partyNumber: 'asc' } },
        },
      });
    });

    if (updated) {
      const participant = updated.participants.find(
        (p) => p.participantId === known.participant.participantId
      );
      const billingParty = updated.billingParties.find(
        (bp) => String(bp.id) === String(participant?.billingPartyId)
      );
      if (switchingParty) {
        emitTableSessionUpdated({ cafeId, tableId, session: updated });
      }
      return {
        session: updated,
        participant,
        billingParty,
        participantToken: null,
        rejoined: true,
      };
    }
  }

  if (joinsExisting) {
    // A wrong code or an old link never opens a table session
    const open = await findOpenSession({ cafeId, tableId });
    if (!open || isSessionExpired(open, table)) {
      throw cleanInvite ? inviteLinkError() : groupCodeError();
    }
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const { session } = await getOrOpenSession({ cafe, table });
    if (session.status !== 'active') {
      throw sessionError(
        'Staff are closing this table. Please ask them if you would like to order.',
        409,
        'TABLE_SESSION_CLOSING'
      );
    }

    const outcome = await withTransaction(async (tx) => {
      const current = await tx.tableSession.findFirst({
        where: { id: session.id, isOpen: true, status: 'active' },
      });
      if (!current) return { retry: true };

      const party = joinsExisting
        ? await findPartyToJoin(
            { cafeId, sessionId: current.id, joinCode: cleanJoinCode, inviteToken: cleanInvite },
            tx
          )
        : await createBillingPartyRecord(
            { cafeId, tableId, sessionId: current.id, kind, name: partyName || name },
            tx
          );
      if (leaving) await leaveUnusedGroup(leaving, tx);
      const added = await addParticipant({ session: current, party, displayName: name }, tx);
      if (!added && !joinsExisting) await tx.billingParty.delete({ where: { id: party.id } });
      return { added };
    });

    if (!outcome.retry) return announceNewParticipant({ cafeId, tableId, added: outcome.added });
  }
  throw sessionError('Could not join the table session. Please try again.', 503);
}

export async function resolveOrderSession({ cafe, table, rawParticipantToken }) {
  const hasToken = typeof rawParticipantToken === 'string' && rawParticipantToken.trim() !== '';
  if (hasToken) {
    const { session, participant } = await resolveParticipant({ cafe, table, rawParticipantToken });
    if (!session || !participant) throw sessionEndedError();
    if (session.status !== 'active') {
      throw sessionError(
        'Staff are closing this table, so it is not taking new orders.',
        409,
        'TABLE_SESSION_CLOSING'
      );
    }
    let party = participant.billingParty;
    if (!party) {
      party = await createBillingPartyRecord({
        cafeId: cafe.id || cafe._id,
        tableId: table.id || table._id,
        sessionId: session.id,
        kind: 'group',
        name: participantLabel(session, participant),
      });
      await prisma.tableSessionParticipant.update({
        where: { id: participant.id },
        data: { billingPartyId: party.id },
      });
    }
    if (party.isPaidLocked) {
      throw sessionError(
        'This bill has already been paid. Start a new bill to place another order.',
        409,
        'BILLING_PARTY_PAID'
      );
    }
    return {
      session,
      participantId: participant.participantId,
      participantLabel: participantLabel(session, participant),
      billingPartyId: String(party.id),
      billingPartyLabel: partyDisplayName(party),
    };
  }

  const { session } = await getOrOpenSession({ cafe, table });
  if (session.status !== 'active') {
    throw sessionError(
      'Staff are closing this table, so it is not taking new orders.',
      409,
      'TABLE_SESSION_CLOSING'
    );
  }
  return {
    session,
    participantId: null,
    participantLabel: '',
    billingPartyId: null,
    billingPartyLabel: '',
  };
}

/** Which bill a staff order goes on: `billingPartyId`, or `newBill` (true or { name, kind }). */
export function parseStaffBillChoice(body = {}) {
  const rawId = body.billingPartyId;
  const hasId = rawId !== undefined && rawId !== null && rawId !== '';
  const newBill = body.newBill || null;
  if (hasId && newBill) throw sessionError('Choose an open bill or a new one, not both.', 400);
  if (hasId && !isValidId(String(rawId))) throw sessionError('Invalid billing party ID.', 400);
  return {
    billingPartyId: hasId ? String(rawId).trim() : null,
    newBill: newBill ? { name: newBill.name, kind: newBill.kind } : null,
  };
}

export async function findStaffOrderSession({ cafe, table }) {
  const { session } = await getOrOpenSession({ cafe, table });
  if (session.status !== 'active') {
    throw sessionError(
      'This table is being closed, so it is not taking new orders.',
      409,
      'TABLE_SESSION_CLOSING'
    );
  }
  return { session };
}

/**
 * Puts a staff order on a bill, inside the order's transaction. Without a choice the table gets
 * its first bill, but when it already has open ones staff must say which: never a guess.
 */
export async function claimStaffBill(tx, { session }, { table, choice }) {
  let party;
  if (choice.billingPartyId) {
    // A payment of this bill waits for the order, or the order sees that it was paid
    await lockBillingParties([choice.billingPartyId], tx);
    party = await tx.billingParty.findFirst({
      where: { id: choice.billingPartyId, tableSessionId: session.id },
    });
    if (!party) throw sessionError('That bill is not open at this table.', 404, 'BILL_NOT_FOUND');
    if (party.isPaidLocked) {
      throw sessionError(
        'This bill has already been paid. Start a new bill for this order.',
        409,
        'BILLING_PARTY_PAID'
      );
    }
  } else {
    // Numbering the bill also makes another new bill at this table wait until this one is saved
    party = await createBillingPartyRecord(
      { cafeId: table.cafeId, tableId: table.id, sessionId: session.id, ...(choice.newBill || {}) },
      tx
    );
    if (!choice.newBill) {
      const open = await tx.billingParty.findMany({
        where: { tableSessionId: session.id, isPaidLocked: false, id: { not: party.id } },
        orderBy: { partyNumber: 'asc' },
      });
      if (open.length > 0) {
        throw sessionError(
          'This table already has an open bill. Choose a bill or start a new one.',
          409,
          'BILL_CHOICE_REQUIRED',
          { bills: open.map((p) => ({ id: String(p.id), name: partyDisplayName(p) })) }
        );
      }
    }
  }
  await recordSessionOrder(
    session.id,
    tx,
    'This table was just closed. Refresh and send the order again.'
  );
  return { billingPartyId: String(party.id), billingPartyLabel: partyDisplayName(party) };
}

export async function recordSessionOrder(
  sessionId,
  tx,
  closedMessage = 'This table session just closed. Scan the table QR code again to order.'
) {
  const client = tx || prisma;
  const result = await client.tableSession.updateMany({
    where: { id: String(sessionId), isOpen: true, status: 'active' },
    data: { orderCount: { increment: 1 }, lastActivityAt: new Date() },
  });
  if (result.count === 0) {
    throw sessionError(closedMessage, 409, 'TABLE_SESSION_ENDED');
  }
}

async function closeSessionRecord(session, { reason, user = null, overrideReason = '' }, tx = null) {
  const sid = String(session.id || session._id);
  const closed = await withTransaction(async (innerTx) => {
    const claimed = await innerTx.tableSession.updateMany({
      where: { id: sid, isOpen: true },
      data: {
        status: 'closed',
        isOpen: null,
        closedAt: new Date(),
        closeReason: reason,
        overrideReason: overrideReason || '',
        closedBy: {
          userId: user?.id || user?._id ? String(user.id || user._id) : null,
          name: user?.name || '',
          role: user?.role || '',
        },
      },
    });
    if (claimed.count !== 1) return null;
    await innerTx.billingPartyInvite.deleteMany({
      where: { billingParty: { tableSessionId: sid } },
    });
    return innerTx.tableSession.findUnique({
      where: { id: sid },
      include: {
        participants: { orderBy: { joinedAt: 'asc' } },
        billingParties: { orderBy: { partyNumber: 'asc' } },
      },
    });
  }, tx);

  if (closed) {
    emitTableSessionClosed({ cafeId: closed.cafeId, tableId: closed.tableId, session: closed });
  }
  return closed;
}

export async function closeOpenSessionForTable({ cafeId, tableId, reason, user = null }, tx = null) {
  const session = await findOpenSession({ cafeId, tableId }, tx);
  if (!session) return null;
  return closeSessionRecord(session, { reason, user }, tx);
}

/** Finished counter orders in this session that nobody has paid for yet. */
export function findUnpaidSessionOrders(session, tx = null) {
  return (tx || prisma).order.findMany({
    where: {
      cafeId: session.cafeId,
      tableSessionId: String(session.id),
      paymentMethod: 'pay_at_counter',
      paymentStatus: 'Pending',
      status: { in: ['served', 'completed'] },
    },
    orderBy: { createdAt: 'asc' },
  });
}

export async function findCloseBlockers(session) {
  const sessionId = String(session.id || session._id);
  const [orders, parties] = await Promise.all([
    prisma.order.findMany({
      where: { cafeId: session.cafeId, tableSessionId: sessionId },
      select: {
        id: true,
        orderNumber: true,
        status: true,
        paymentMethod: true,
        paymentStatus: true,
        totalPaise: true,
        participantLabel: true,
        billingPartyId: true,
        billingPartyLabel: true,
        upi: true,
      },
    }),
    prisma.billingParty.findMany({
      where: { tableSessionId: sessionId },
      select: { id: true, partyNumber: true, name: true },
    }),
  ]);
  const partyMap = new Map(parties.map((p) => [String(p.id), partyDisplayName(p)]));

  const blockers = [];
  for (const order of orders) {
    const unpaidOnline =
      order.paymentMethod === 'razorpay' && order.paymentStatus !== 'Paid' && order.status === 'new';
    if (unpaidOnline) continue;

    const pId = order.billingPartyId ? String(order.billingPartyId) : null;
    const pLabel = (pId && partyMap.get(pId)) || order.billingPartyLabel || '';

    if (!TERMINAL_ORDER_STATUSES.includes(order.status)) {
      blockers.push({
        type: 'order_open',
        orderNumber: order.orderNumber,
        status: order.status,
        participantLabel: order.participantLabel || '',
        billingPartyId: pId,
        billingPartyLabel: pLabel,
        message: `Order #${order.orderNumber}${pLabel ? ` (${pLabel})` : ''} is still ${order.status}.`,
      });
      continue;
    }
    if (isOnBill(order) && !SETTLED_PAYMENT_STATUSES.includes(order.paymentStatus)) {
      blockers.push({
        type: 'payment_pending',
        orderNumber: order.orderNumber,
        participantLabel: order.participantLabel || '',
        billingPartyId: pId,
        billingPartyLabel: pLabel,
        amountPaise: order.totalPaise,
        message: `Order #${order.orderNumber}${pLabel ? ` (${pLabel})` : ''} is not paid yet.`,
      });
    }
  }

  const orderIdSet = new Set(orders.map((o) => String(o.id)));
  const [claimedUpiList, openRequests] = await Promise.all([
    orderIdSet.size > 0
      ? prisma.upiPayment.findMany({
          where: { cafeId: session.cafeId, status: 'claimed' },
          select: { id: true, orderIds: true },
        })
      : Promise.resolve([]),
    prisma.assistanceRequest.count({
      where: {
        cafeId: session.cafeId,
        tableId: session.tableId,
        status: { in: ['pending', 'acknowledged'] },
        createdAt: { gte: session.startedAt },
      },
    }),
  ]);

  const openUpiClaims = claimedUpiList.filter(
    (u) => Array.isArray(u.orderIds) && u.orderIds.some((oid) => orderIdSet.has(String(oid)))
  ).length;

  if (openUpiClaims > 0) {
    blockers.push({
      type: 'upi_unchecked',
      count: openUpiClaims,
      message: 'A UPI payment is waiting for staff to check it.',
    });
  }
  if (openRequests > 0) {
    blockers.push({
      type: 'assistance_open',
      count: openRequests,
      message: 'A waiter call from this table is still open.',
    });
  }
  return blockers;
}

/** An active table of this cafe that the staff member may work with. */
export async function loadStaffTable({ cafeId, user, tableId }) {
  if (!isValidId(String(tableId || ''))) {
    throw sessionError('Invalid table ID.', 400);
  }
  const table = await prisma.table.findFirst({
    where: { id: String(tableId).trim(), cafeId: String(cafeId), retiredAt: null },
  });
  if (!table) throw sessionError('Table not found.', 404);
  const { assertTableInScope, getWaiterTableIds } = await import('./waiterService.js');
  assertTableInScope(await getWaiterTableIds({ cafeId, user }), table.id);
  return table;
}

async function auditSession({ cafeId, cafeName, user, table, action, reason = '', newStatus = '' }) {
  await prisma.securityEvent.create({
    data: {
      event: 'table_session',
      userId: user?.id || user?._id || null,
      userName: user?.name || 'Staff',
      cafeId: String(cafeId),
      workspaceName: cafeName || 'Cafe workspace',
      occurredAt: new Date(),
      action,
      tableNumber: table.number,
      newStatus,
      reason: String(reason || '').slice(0, 300),
    },
  });
}

function formatStaffOrderItem(o) {
  return {
    orderNumber: o.orderNumber,
    status: o.status,
    paymentMethod: o.paymentMethod,
    paymentStatus: o.paymentStatus,
    upiStatus: o.upi?.status || 'none',
    invoiceNumber: o.invoiceNumber || '',
    subtotalPaise: o.subtotalPaise || 0,
    discountPaise: (o.discountPaise || 0) + (o.loyaltyDiscountPaise || 0),
    taxPaise: o.taxPaise || 0,
    totalPaise: o.totalPaise,
    participantId: o.participantId || null,
    participantLabel: o.participantLabel || '',
    source: o.source || 'guest',
    placedByName: o.placedByName || '',
    billingPartyId: o.billingPartyId ? String(o.billingPartyId) : null,
    billingPartyLabel: o.billingPartyLabel || '',
    customerName: o.customerDetails?.name || o.participantLabel || 'Guest',
    noteTag: o.noteTag || null,
    noteText: o.noteText || '',
    createdAt: o.createdAt,
    items: (o.items || []).map((i) => {
      const qty = Math.max(1, Number(i.quantity || 1));
      const unitPricePaise = Number.isInteger(i.unitPricePaise)
        ? i.unitPricePaise
        : Math.round((i.lineTotalPaise || 0) / qty);
      return {
        name: i.nameSnapshot,
        quantity: i.quantity,
        unitPricePaise,
        lineTotalPaise: i.lineTotalPaise || 0,
        selectedAddOns: (i.selectedAddOns || []).map((a) => ({ label: a.label })),
        specialInstructions: i.specialInstructions || '',
      };
    }),
  };
}

/** What staff see: a bill with money still due is never shown as paid. */
export function partyPaymentStatus(party, summary) {
  return party.isPaidLocked && summary.totals.outstandingPaise === 0 ? 'paid' : summary.paymentStatus;
}

function buildStaffBillingParties(session, visibleOrders) {
  const parties = session.billingParties || [];
  const participants = session.participants || [];
  const result = parties.map((party) => {
    const pid = String(party.id);
    const partyParticipants = participants
      .filter((p) => String(p.billingPartyId) === pid)
      .map((p) => ({
        participantId: p.participantId,
        label: participantLabel(session, p),
        joinedAt: p.joinedAt,
      }));
    const partyOrders = visibleOrders.filter((o) => String(o.billingPartyId) === pid);
    const summary = summarizeSessionOrders(partyOrders);
    const activeCounted = partyOrders.filter(isOnBill);
    const sumField = (f) => activeCounted.reduce((sum, o) => sum + (o[f] || 0), 0);

    return {
      id: pid,
      partyNumber: party.partyNumber,
      name: partyDisplayName(party),
      kind: party.kind || 'group',
      joinCode: decryptBillingPartyCode(party),
      paymentStatus: partyPaymentStatus(party, summary),
      isPaidLocked: Boolean(party.isPaidLocked),
      paidAt: party.paidAt || null,
      participantCount: partyParticipants.length,
      participants: partyParticipants,
      orderCount: partyOrders.length,
      orders: partyOrders.map(formatStaffOrderItem),
      totals: {
        subtotalPaise: sumField('subtotalPaise'),
        discountPaise: sumField('discountPaise') + sumField('loyaltyDiscountPaise'),
        taxPaise: sumField('taxPaise'),
        ...summary.totals,
      },
      counts: summary.counts,
    };
  });

  // Include any legacy/unassigned orders (if placed without a participant token)
  const unassigned = visibleOrders.filter((o) => !o.billingPartyId);
  if (unassigned.length > 0) {
    const summary = summarizeSessionOrders(unassigned);
    result.push({
      id: 'unassigned',
      partyNumber: 0,
      name: 'Table orders',
      kind: 'group',
      joinCode: '',
      paymentStatus: summary.paymentStatus,
      isPaidLocked: false,
      paidAt: null,
      participantCount: 0,
      participants: [],
      orderCount: unassigned.length,
      orders: unassigned.map(formatStaffOrderItem),
      totals: {
        subtotalPaise: unassigned.reduce((s, o) => s + (o.subtotalPaise || 0), 0),
        discountPaise: unassigned.reduce(
          (s, o) => s + (o.discountPaise || 0) + (o.loyaltyDiscountPaise || 0),
          0
        ),
        taxPaise: unassigned.reduce((s, o) => s + (o.taxPaise || 0), 0),
        ...summary.totals,
      },
      counts: summary.counts,
    });
  }
  return result;
}

export async function getStaffTableSession({ cafeId, user, tableId }) {
  const table = await loadStaffTable({ cafeId, user, tableId });
  const session = await findOpenSession({ cafeId, tableId: table.id });
  if (!session) return { table: { tableId: String(table.id), number: table.number }, session: null };

  const orders = await prisma.order.findMany({
    where: { cafeId: String(cafeId), tableSessionId: session.id },
    orderBy: { createdAt: 'asc' },
    select: {
      id: true,
      orderNumber: true,
      status: true,
      paymentMethod: true,
      paymentStatus: true,
      subtotalPaise: true,
      discountPaise: true,
      loyaltyDiscountPaise: true,
      taxPaise: true,
      totalPaise: true,
      customerDetails: true,
      participantId: true,
      participantLabel: true,
      source: true,
      placedByName: true,
      billingPartyId: true,
      billingPartyLabel: true,
      items: true,
      noteTag: true,
      noteText: true,
      createdAt: true,
      upi: true,
    },
  });

  const visible = orders.filter(
    (o) => o.paymentMethod === 'pay_at_counter' || SETTLED_PAYMENT_STATUSES.includes(o.paymentStatus)
  );
  const blockers = await findCloseBlockers(session);
  const billingParties = buildStaffBillingParties(session, visible);
  return {
    table: { tableId: String(table.id), number: table.number },
    session: {
      ...formatSessionForStaff(session),
      ...summarizeSessionOrders(visible),
      billingParties,
      orders: visible.map(formatStaffOrderItem),
      canClose: blockers.length === 0,
      blockers,
    },
  };
}

export async function getStaffBillingPartyBill({ cafeId, user, tableId, partyId }) {
  const table = await loadStaffTable({ cafeId, user, tableId });
  const session = await findOpenSession({ cafeId, tableId: table.id });
  if (!session) throw sessionError('This table has no open session.', 404, 'NO_OPEN_SESSION');
  if (!isValidId(String(partyId || ''))) {
    throw sessionError('Invalid billing party ID.', 400);
  }
  const party = (session.billingParties || []).find((bp) => String(bp.id) === String(partyId).trim());
  if (!party) throw sessionError('Billing group not found in this table session.', 404);

  const bill = await loadPartyBill({ cafeId, party, tableNumber: table.number });
  return { bill: { ...bill, joinCode: decryptBillingPartyCode(party) } };
}

/** The orders one group pays for together. */
const partyBillOrdersWhere = (cafeId, billingPartyId) => ({
  cafeId: String(cafeId),
  billingPartyId,
  status: { notIn: ['cancelled', 'rejected'] },
  paymentStatus: { not: NOT_COLLECTED },
  OR: [{ paymentMethod: 'pay_at_counter' }, { paymentStatus: { in: SETTLED_PAYMENT_STATUSES } }],
});

async function loadPartyBill({ cafeId, party, tableNumber }) {
  const [cafe, orders] = await Promise.all([
    prisma.cafe.findUnique({
      where: { id: String(cafeId) },
      select: { name: true, address: true, location: true, phone: true, gstin: true, taxRateBps: true },
    }),
    prisma.order.findMany({
      where: { ...partyBillOrdersWhere(cafeId, party.id), tableSessionId: party.tableSessionId },
      orderBy: [{ createdAt: 'asc' }, { orderNumber: 'asc' }],
      include: { counterPayments: { where: { kind: 'payment' }, select: { method: true } } },
    }),
  ]);
  const summary = summarizeSessionOrders(orders);
  const sum = (field) => orders.reduce((t, o) => t + (o[field] || 0), 0);
  const paidWith = orders
    .filter((o) => SETTLED_PAYMENT_STATUSES.includes(o.paymentStatus))
    .map((o) =>
      o.paymentMethod === 'razorpay' || o.billPaymentId
        ? 'online'
        : o.counterPayments[0]?.method || 'unspecified'
    );

  return {
    tableNumber,
    billingPartyId: String(party.id),
    billingPartyName: partyDisplayName(party),
    paymentStatus: partyPaymentStatus(party, summary),
    isPaidLocked: Boolean(party.isPaidLocked),
    cafeName: cafe?.name || '',
    cafeAddress: cafe?.address || cafe?.location || '',
    cafePhone: cafe?.phone || '',
    cafeGstin: cafe?.gstin || '',
    taxRateBps: Number.isInteger(cafe?.taxRateBps) ? cafe.taxRateBps : 0,
    orders: orders.map(formatStaffOrderItem),
    paidWith: [...new Set(paidWith)],
    subtotalPaise: sum('subtotalPaise'),
    discountPaise: sum('discountPaise') + sum('loyaltyDiscountPaise'),
    taxPaise: sum('taxPaise'),
    totalPaise: sum('totalPaise'),
    paidPaise: summary.totals.paidPaise,
    outstandingPaise: summary.totals.outstandingPaise,
  };
}

/** A group's combined bill for owners and managers, also after its table was closed. */
export async function getAdminGroupBill({ cafeId, partyId }) {
  if (!isValidId(String(partyId || ''))) throw sessionError('Invalid billing party ID.', 400);
  const party = await prisma.billingParty.findFirst({
    where: { id: String(partyId).trim(), cafeId: String(cafeId) },
    include: { table: { select: { number: true } }, tableSession: { select: { isOpen: true } } },
  });
  if (!party) throw sessionError('This bill was not found.', 404);

  const bill = await loadPartyBill({ cafeId, party, tableNumber: party.table.number });
  // The cafe's tax rate may have changed since. Then the bill works it out from the amounts.
  const isSameTaxRate = bill.orders.every(
    (o) => Math.round(((o.subtotalPaise - o.discountPaise) * bill.taxRateBps) / 10000) === o.taxPaise
  );
  return {
    bill: {
      ...bill,
      taxRateBps: isSameTaxRate ? bill.taxRateBps : 0,
      tableId: String(party.tableId),
      isOpen: Boolean(party.tableSession.isOpen),
    },
  };
}

/** The combined totals of several groups' bills, by billing party id. */
export async function getPartyBillTotals({ cafeId, partyIds }) {
  const ids = [...new Set(partyIds.filter(Boolean).map(String))];
  if (ids.length === 0) return new Map();
  const orders = await prisma.order.findMany({
    where: partyBillOrdersWhere(cafeId, { in: ids }),
    select: { billingPartyId: true, status: true, paymentStatus: true, totalPaise: true },
  });
  return new Map(
    ids.map((id) => {
      const own = orders.filter((o) => String(o.billingPartyId) === id);
      return [id, { orderCount: own.length, ...summarizeSessionOrders(own).totals }];
    })
  );
}

export async function markBillingPartyPaid({ cafeId, cafeName, user, tableId, partyId, body = {} }) {
  const method = parseCounterMethod(body?.paymentMethod);
  // What the staff member's screen said is due. Pages opened before this existed don't send it.
  const seenPaise = body?.amountPaise;
  if (seenPaise !== undefined && !Number.isInteger(seenPaise)) {
    throw sessionError('The amount to collect must be a whole number of paise.', 400);
  }
  const table = await loadStaffTable({ cafeId, user, tableId });
  const session = await findOpenSession({ cafeId, tableId: table.id });
  if (!session) throw sessionError('This table has no open session.', 404, 'NO_OPEN_SESSION');
  if (!isValidId(String(partyId || ''))) {
    throw sessionError('Invalid billing party ID.', 400);
  }
  const party = (session.billingParties || []).find((bp) => String(bp.id) === String(partyId).trim());
  if (!party) throw sessionError('Billing group not found in this table session.', 404);

  const cid = String(cafeId);
  const now = new Date();
  const updatedOrders = [];
  let releasedTable = null;
  const { releaseTableForPaidOrders } = await import('./orderService.js');
  const { afterOrderStatusChange } = await import('./orderSideEffectsService.js');

  await withTransaction(async (tx) => {
    await lockBillingParties([party.id], tx);
    const unpaid = await tx.order.findMany({
      where: {
        cafeId: cid,
        tableSessionId: session.id,
        billingPartyId: party.id,
        paymentMethod: 'pay_at_counter',
        paymentStatus: 'Pending',
        status: { notIn: ['cancelled', 'rejected'] },
      },
    });
    if (unpaid.length === 0) {
      throw sessionError('There is nothing left to collect on this bill.', 409, 'NOTHING_TO_COLLECT');
    }
    const duePaise = unpaid.reduce((sum, ord) => sum + (ord.totalPaise || 0), 0);
    if (seenPaise !== undefined && seenPaise !== duePaise) {
      throw sessionError(
        `This bill changed: ₹${(duePaise / 100).toFixed(2)} is due now, not ₹${(seenPaise / 100).toFixed(2)}. Nothing was recorded. Check the bill with the guests, then collect again.`,
        409,
        'BILL_CHANGED',
        { duePaise }
      );
    }
    assertNoUpiClaim(unpaid);
    for (const ord of unpaid) {
      const nextStatus = ord.status === 'served' ? 'completed' : ord.status;
      const updated = await tx.order.update({
        where: { id: ord.id },
        data: {
          paymentStatus: 'Paid',
          paidAt: now,
          ...(nextStatus === 'completed'
            ? {
                status: 'completed',
                completedAt: now,
                timestampsByStatus: { ...(ord.timestampsByStatus || {}), completedAt: now.toISOString() },
              }
            : {}),
        },
      });
      await recordCounterPayment(tx, { order: updated, method, user });
      updatedOrders.push(updated);
    }
    await syncBillingPartyPaymentState(party.id, tx, { settledAsBill: true });
    releasedTable = await releaseTableForPaidOrders(updatedOrders, tx);
  });

  const { emitPaymentCaptured, emitOrderStatusUpdated } = await import('../socket/socketEvents.js');
  for (const ord of updatedOrders) {
    emitPaymentCaptured({
      cafeId: cid,
      order: ord,
      payment: { amountPaise: ord.totalPaise, currency: 'INR', capturedAt: now },
    });
    if (ord.status === 'completed') {
      emitOrderStatusUpdated({ cafeId: cid, order: ord, previousStatus: 'served' });
      await afterOrderStatusChange({ order: ord });
    }
  }
  if (releasedTable) emitTableStatusUpdated({ cafeId: cid, table: releasedTable });
  const refreshed = await findOpenSession({ cafeId: cid, tableId: table.id });
  if (refreshed) {
    emitTableSessionUpdated({ cafeId: cid, tableId: table.id, session: refreshed });
  }
  await auditSession({
    cafeId: cid,
    cafeName,
    user,
    table,
    action: 'table.party.paid',
    newStatus: 'paid',
    reason: `Settled ${partyDisplayName(party)} (${updatedOrders.length} orders, ${method})`,
  });

  return getStaffTableSession({ cafeId: cid, user, tableId: table.id });
}

export function summarizeSessionOrders(orders = []) {
  const counted = orders.filter(isOnBill);
  const totalPaise = counted.reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const paidPaise = counted
    .filter((o) => SETTLED_PAYMENT_STATUSES.includes(o.paymentStatus))
    .reduce((sum, o) => sum + (o.totalPaise || 0), 0);
  const byStatus = (statuses) => orders.filter((o) => statuses.includes(o.status)).length;
  return {
    totals: {
      totalPaise,
      paidPaise,
      outstandingPaise: Math.max(0, totalPaise - paidPaise),
    },
    counts: {
      pending: byStatus(['new', 'accepted']),
      preparing: byStatus(['preparing']),
      ready: byStatus(['ready']),
      served: byStatus(['served']),
      completed: byStatus(['completed']),
    },
    paymentStatus:
      totalPaise === 0 ? 'none' : paidPaise >= totalPaise ? 'paid' : paidPaise > 0 ? 'partial' : 'unpaid',
  };
}

async function freeTableIfIdle({ cafeId, table }) {
  const openOrder = await prisma.order.findFirst({
    where: {
      cafeId: String(cafeId),
      tableId: table.id,
      OR: [
        {
          status: { notIn: TERMINAL_ORDER_STATUSES },
          OR: [{ paymentMethod: 'pay_at_counter' }, { paymentStatus: { in: SETTLED_PAYMENT_STATUSES } }],
        },
        {
          paymentMethod: 'pay_at_counter',
          paymentStatus: 'Pending',
          status: { notIn: ['cancelled', 'rejected'] },
        },
      ],
    },
    select: { id: true },
  });
  if (openOrder) return null;
  const freed = await prisma.table.update({
    where: { id: table.id },
    data: { activeOrderId: null, status: 'Available', sittingStartedAt: new Date() },
  });
  if (freed) emitTableStatusUpdated({ cafeId, table: freed });
  return freed;
}

/**
 * A manager closes the session although finished orders were never paid. They are marked as not
 * collected, because nobody can settle them from the table once its session is closed.
 */
async function writeOffUnpaidOrders(session, tx) {
  const unpaid = (await findUnpaidSessionOrders(session, tx)).filter((o) => o.status === 'completed');
  if (unpaid.length === 0) return;
  assertNoUpiClaim(unpaid);
  await tx.order.updateMany({
    where: { id: { in: unpaid.map((o) => o.id) }, paymentStatus: 'Pending' },
    data: { paymentStatus: NOT_COLLECTED },
  });
  for (const partyId of new Set(unpaid.map((o) => o.billingPartyId).filter(Boolean))) {
    await syncBillingPartyPaymentState(partyId, tx);
  }
}

export async function staffCloseTableSession({ cafeId, cafeName, user, tableId, body = {} }) {
  const table = await loadStaffTable({ cafeId, user, tableId });
  const session = await findOpenSession({ cafeId, tableId: table.id });
  if (!session) throw sessionError('This table has no open session.', 404, 'NO_OPEN_SESSION');

  const override = body?.override === true;
  const overrideReason = String(body?.reason || '').trim();
  const blockers = await findCloseBlockers(session);

  if (blockers.length > 0 && !override) {
    throw sessionError('This table cannot close yet.', 409, 'TABLE_SESSION_HAS_BLOCKERS', {
      blockers,
    });
  }
  if (override) {
    if (!['owner', 'manager'].includes(user?.role)) {
      throw sessionError('Only an owner or manager can close a table that still has open items.', 403);
    }
    if (overrideReason.length < 3) {
      throw sessionError('Give a reason for closing the table anyway.', 400);
    }
  }

  const closed = await withTransaction(async (tx) => {
    if (override) await writeOffUnpaidOrders(session, tx);
    const record = await closeSessionRecord(
      session,
      {
        reason: override && blockers.length > 0 ? 'override' : 'staff',
        user,
        overrideReason: override ? overrideReason : '',
      },
      tx
    );
    if (!record) {
      throw sessionError('This table session was already closed.', 409, 'NO_OPEN_SESSION');
    }
    return record;
  });

  if (override) {
    await prisma.assistanceRequest.updateMany({
      where: {
        cafeId: String(cafeId),
        tableId: table.id,
        status: { in: ['pending', 'acknowledged'] },
      },
      data: { status: 'resolved', resolvedAt: new Date() },
    });
  }
  await freeTableIfIdle({ cafeId, table });

  await auditSession({
    cafeId,
    cafeName,
    user,
    table,
    action: override && blockers.length > 0 ? 'table.session.override_closed' : 'table.session.closed',
    newStatus: 'closed',
    reason:
      override && blockers.length > 0
        ? `${overrideReason} | open: ${blockers.map((b) => b.message).join(' ')}`
        : `Session ${closed.number}`,
  });

  return { session: formatSessionForStaff(closed), closeReason: closed.closeReason, blockers };
}

export async function setTableSessionClosing({ cafeId, cafeName, user, tableId, body = {} }) {
  const table = await loadStaffTable({ cafeId, user, tableId });
  const closing = body?.closing !== false;
  const fromStatus = closing ? 'active' : 'closing';

  const result = await prisma.tableSession.updateMany({
    where: {
      cafeId: String(cafeId),
      tableId: table.id,
      isOpen: true,
      status: fromStatus,
    },
    data: closing
      ? { status: 'closing', closeRequestedAt: new Date() }
      : { status: 'active', closeRequestedAt: null, lastActivityAt: new Date() },
  });

  if (result.count === 0) {
    const open = await findOpenSession({ cafeId, tableId: table.id });
    if (!open) throw sessionError('This table has no open session.', 404, 'NO_OPEN_SESSION');
    return { session: formatSessionForStaff(open) };
  }

  const updated = await findOpenSession({ cafeId, tableId: table.id });
  emitTableSessionUpdated({ cafeId, tableId: table.id, session: updated, closeRequested: closing });
  await auditSession({
    cafeId,
    cafeName,
    user,
    table,
    action: closing ? 'table.session.close_requested' : 'table.session.reopened',
    newStatus: updated.status,
    reason: `Session ${updated.number}`,
  });
  return { session: formatSessionForStaff(updated) };
}

export async function findOpenSessionsByTable(cafeId, tableIds) {
  if (!tableIds?.length) return new Map();
  const sessions = await prisma.tableSession.findMany({
    where: {
      cafeId: String(cafeId),
      tableId: { in: tableIds.map(String) },
      isOpen: true,
    },
    include: {
      participants: { orderBy: { joinedAt: 'asc' } },
      billingParties: { orderBy: { partyNumber: 'asc' } },
    },
  });
  return new Map(sessions.map((s) => [String(s.tableId), s]));
}

export { OPEN_STATUSES as TABLE_SESSION_OPEN_STATUSES };
