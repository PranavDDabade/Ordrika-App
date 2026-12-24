import { Server } from 'socket.io';
import { socketAuthMiddleware } from './socketAuth.js';
import {
  getAuthorizedStaffRooms,
  getCustomerMenuRoom,
  getOrderRoom,
  getSubscriptionRoom,
  getTableRoom,
} from './socketRooms.js';
import { setSocketServer } from './socketEvents.js';
import { verifyCustomerOrderTracking } from '../services/orderService.js';
import { resolveTableByQrToken } from '../services/qrService.js';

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

        const orderRoom = getOrderRoom(cafe._id, order.orderNumber);
        const menuRoom = getCustomerMenuRoom(cafe._id);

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

        const tableRoom = getTableRoom(cafe._id, table.number);
        const menuRoom = getCustomerMenuRoom(cafe._id);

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
  });

  setSocketServer(io);
  return io;
}
