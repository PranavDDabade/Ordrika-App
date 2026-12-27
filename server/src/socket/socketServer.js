import { Server } from 'socket.io';
import { socketAuthMiddleware } from './socketAuth.js';
import {
  getAuthorizedStaffRooms,
  getBillingPartyRoom,
  getCustomerMenuRoom,
  getOrderRoom,
  getParticipantRoom,
  getStaffSessionRoom,
  getStaffUserRoom,
  getSubscriptionRoom,
  getTableRoom,
  getTableSessionRoom,
} from './socketRooms.js';
import { setSocketServer } from './socketEvents.js';
import { verifyCustomerOrderTracking } from '../services/orderService.js';
import { resolveTableByQrToken } from '../services/qrService.js';
import { formatSessionForGuest, resolveParticipant } from '../services/tableSessionService.js';
import { prisma } from '../config/db.js';

const BLOCKED_ARBITRARY_ROOM_EVENTS = [
  'join',
  'join_room',
  'joinRoom',
  'room:join',
  'staff:join_room',
];

const PRIVILEGED_CLIENT_EVENTS = [
  'order:created',
  'order:status_updated',
  'order:completed',
  'order:cancelled',
  'order:rejected',
  'kitchen:order_created',
  'kitchen:order_updated',
  'waiter:ready_order_created',
  'waiter:order_served',
  'waiter:assistance_created',
  'waiter:assistance_acknowledged',
  'payment:captured',
  'payment:failed',
  'payment:refund_updated',
  'waiter:assistance_resolved',
  'platform:cafe_status_updated',
  'subscription:updated',
  'table:session_updated',
  'table:participant_joined',
  'table:close_requested',
  'table:session_closed',
  'table:status_updated',
];

function createSocketRateGuard(maxEvents = 30, windowMs = 10_000) {
  let count = 0;
  let resetAt = Date.now() + windowMs;
  return () => {
    const now = Date.now();
    if (now >= resetAt) {
      count = 0;
      resetAt = now + windowMs;
    }
    count += 1;
    return count <= maxEvents;
  };
}

export function initSocketServer(httpServer, { corsOrigins = [] } = {}) {
  const io = new Server(httpServer, {
    cors: {
      origin(origin, callback) {
        if (!origin || corsOrigins.length === 0 || corsOrigins.includes(origin)) {
          return callback(null, true);
        }
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    },
    pingTimeout: 20_000,
    pingInterval: 25_000,
  });

  io.use(socketAuthMiddleware);

  io.on('connection', (socket) => {
    const principal = socket.data.principal || { kind: 'customer_guest' };
    const allowEvent = createSocketRateGuard(30, 10_000);

    // Join strictly server-determined rooms on connection
    if (principal.kind === 'staff') {
      socket.join([getStaffUserRoom(principal.userId), getStaffSessionRoom(principal.sessionId)]);
      if (principal.cafeId) socket.join(getSubscriptionRoom(principal.cafeId));
      if (principal.hasAccess) {
        for (const room of getAuthorizedStaffRooms(principal)) {
          socket.join(room);
        }
      }
    } else if (principal.kind === 'customer') {
      socket.join(getOrderRoom(principal.cafeId, principal.orderNumber));
      socket.join(getCustomerMenuRoom(principal.cafeId));
    } else if (principal.kind === 'customer_table') {
      socket.join(getTableRoom(principal.cafeId, principal.tableNumber));
      socket.join(getCustomerMenuRoom(principal.cafeId));
    }

    // Explicitly reject generic room-joining attempts
    for (const evtName of BLOCKED_ARBITRARY_ROOM_EVENTS) {
      socket.on(evtName, (_payload, ack) => {
        const errorMsg = 'Arbitrary room joins are not permitted.';
        if (typeof ack === 'function') ack({ ok: false, error: errorMsg });
        else socket.emit('socket:error', { ok: false, error: errorMsg });
      });
    }

    // Explicitly reject clients attempting to emit privileged server events
    for (const privEvt of PRIVILEGED_CLIENT_EVENTS) {
      socket.on(privEvt, (_payload, ack) => {
        const errorMsg = 'Clients are not permitted to emit privileged business events.';
        if (typeof ack === 'function') ack({ ok: false, error: errorMsg });
        else socket.emit('socket:error', { ok: false, error: errorMsg });
      });
    }

    // Customer authorized order subscription
    socket.on('customer:subscribe_order', async (payload = {}, ack) => {
      if (!allowEvent()) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Rate limit exceeded.' });
        return;
      }

      if (principal.kind === 'staff') {
        if (typeof ack === 'function') {
          ack({ ok: false, error: 'Staff sockets cannot use customer order subscriptions.' });
        }
        return;
      }

      try {
        const { cafe, order } = await verifyCustomerOrderTracking({
          cafeSlug: payload?.cafeSlug,
          orderNumber: payload?.orderNumber,
          rawTrackingToken: payload?.trackingToken,
        });

        const cid = cafe.id || cafe._id;
        const orderRoom = getOrderRoom(cid, order.orderNumber);
        const menuRoom = getCustomerMenuRoom(cid);

        if (!socket.rooms.has(orderRoom)) {
          socket.join(orderRoom);
        }
        if (!socket.rooms.has(menuRoom)) {
          socket.join(menuRoom);
        }

        if (typeof ack === 'function') {
          ack({
            ok: true,
            orderNumber: order.orderNumber,
            tableNumber: order.tableNumber,
          });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: err.message || 'Order subscription unauthorized.' });
        }
      }
    });

    // Customer authorized QR table subscription
    socket.on('customer:subscribe_table', async (payload = {}, ack) => {
      if (!allowEvent()) {
        if (typeof ack === 'function') ack({ ok: false, error: 'Rate limit exceeded.' });
        return;
      }

      if (principal.kind === 'staff') {
        if (typeof ack === 'function') {
          ack({ ok: false, error: 'Staff sockets cannot use customer table subscriptions.' });
        }
        return;
      }

      try {
        const { cafe, table } = await resolveTableByQrToken(payload?.cafeSlug, payload?.qrToken);

        const cid = cafe.id || cafe._id;
        const tableRoom = getTableRoom(cid, table.number);
        const menuRoom = getCustomerMenuRoom(cid);

        if (!socket.rooms.has(tableRoom)) {
          socket.join(tableRoom);
        }
        if (!socket.rooms.has(menuRoom)) {
          socket.join(menuRoom);
        }

        if (typeof ack === 'function') {
          ack({
            ok: true,
            tableNumber: table.number,
          });
        }
      } catch (err) {
        if (typeof ack === 'function') {
          ack({ ok: false, error: err.message || 'Table QR subscription unauthorized.' });
        }
      }
    });
    /**
     * Guest joins their table session's rooms. The session, the guest and the orders are all
     * derived on the server from the table QR token and the guest's participant credential;
     * nothing the client names (session id, table, order numbers) is trusted. Also used after a
     * reconnect: the phone sends the same credentials and gets the same rooms back.
     */
    socket.on('customer:join_table_session', async (payload = {}, ack) => {
      const reply = (body) => {
        if (typeof ack === 'function') ack(body);
      };
      if (!allowEvent()) return reply({ ok: false, error: 'Rate limit exceeded.' });
      if (principal.kind === 'staff') {
        return reply({ ok: false, error: 'Staff sockets cannot join guest table sessions.' });
      }

      try {
        const { cafe, table } = await resolveTableByQrToken(payload?.cafeSlug, payload?.qrToken);
        const { session, participant } = await resolveParticipant({
          cafe,
          table,
          rawParticipantToken: payload?.participantToken,
        });
        if (!session || !participant) {
          return reply({
            ok: false,
            code: 'TABLE_SESSION_ENDED',
            error: 'Your table session has ended. Scan the table QR code again.',
          });
        }

        const cid = cafe.id || cafe._id;
        const sid = session.id || session._id;
        const partyId = participant.billingPartyId ? String(participant.billingPartyId) : null;

        // Leave rooms of an earlier session or switched billing party
        for (const room of socket.rooms) {
          if (
            (room.startsWith('tablesession:') ||
              room.startsWith('participant:') ||
              room.startsWith('billingparty:')) &&
            room !== getTableSessionRoom(cid, sid) &&
            room !== getParticipantRoom(cid, sid, participant.participantId) &&
            (!partyId || room !== getBillingPartyRoom(cid, sid, partyId))
          ) {
            socket.leave(room);
          }
        }
        const ownOrders = await prisma.order.findMany({
          where: {
            cafeId: String(cid),
            tableSessionId: String(sid),
            OR: [
              { participantId: participant.participantId },
              ...(partyId ? [{ billingPartyId: partyId }] : []),
            ],
          },
          select: { orderNumber: true },
        });
        const rooms = [
          getTableSessionRoom(cid, sid),
          getParticipantRoom(cid, sid, participant.participantId),
          ...(partyId ? [getBillingPartyRoom(cid, sid, partyId)] : []),
          getTableRoom(cid, table.number),
          getCustomerMenuRoom(cid),
          ...ownOrders.map((o) => getOrderRoom(cid, o.orderNumber)),
        ];
        for (const room of rooms) {
          if (!socket.rooms.has(room)) socket.join(room);
        }

        return reply({
          ok: true,
          session: formatSessionForGuest(session, participant, participant.billingParty),
          orderNumbers: ownOrders.map((o) => o.orderNumber),
        });
      } catch (err) {
        return reply({ ok: false, error: err.message || 'Table session subscription unauthorized.' });
      }
    });
  });

  setSocketServer(io);
  return io;
}
