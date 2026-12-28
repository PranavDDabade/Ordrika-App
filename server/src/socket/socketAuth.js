import {
  extractBearerToken,
  verifyAuthenticatedAccessToken,
} from '../services/authVerificationService.js';
import { verifyCustomerOrderTracking } from '../services/orderService.js';
import { resolveTableByQrToken } from '../services/qrService.js';
import { getCafeAccess } from '../services/subscription/subscriptionAccessService.js';

/**
 * Authenticates Socket.IO handshakes without trusting client-supplied IDs/roles/rooms
 * and without permitting tokens in query strings.
 */
export async function socketAuthMiddleware(socket, next) {
  try {
    const query = socket.handshake?.query || {};
    if (query.token || query.jwt || query.trackingToken || query.qrToken) {
      return next(new Error('Authentication tokens must not be passed in query parameters.'));
    }

    const auth = socket.handshake?.auth || {};
    const headerToken = extractBearerToken(socket.handshake?.headers?.authorization);
    const staffToken = typeof auth.token === 'string' ? auth.token : headerToken;

    // 1. Staff / Platform JWT authentication
    if (staffToken !== null && staffToken !== undefined) {
      const verified = await verifyAuthenticatedAccessToken(staffToken);
      socket.data.principal = {
        kind: 'staff',
        userId: verified.auth.userId,
        role: verified.auth.role,
        cafeId: verified.cafeId,
        sessionId: verified.auth.sessionId,
        // Live orders are also sent while a cafe finishes its last ones
        hasAccess: verified.cafeId
          ? (await getCafeAccess(verified.cafeId, new Date(), verified.subscription)).accessLevel !== 'none'
          : true,
      };
      return next();
    }

    // 2. Customer Order Tracking Token handshake
    if (auth.trackingToken !== undefined) {
      const { cafe, order } = await verifyCustomerOrderTracking({
        cafeSlug: auth.cafeSlug,
        orderNumber: auth.orderNumber,
        rawTrackingToken: auth.trackingToken,
      });
      socket.data.principal = {
        kind: 'customer',
        cafeId: String(cafe.id || cafe._id),
        cafeSlug: cafe.slug,
        orderNumber: order.orderNumber,
        tableNumber: order.tableNumber,
      };
      return next();
    }

    // 3. Customer Table QR handshake
    if (auth.qrToken !== undefined) {
      const { cafe, table } = await resolveTableByQrToken(auth.cafeSlug, auth.qrToken);
      socket.data.principal = {
        kind: 'customer_table',
        cafeId: String(cafe.id || cafe._id),
        cafeSlug: cafe.slug,
        tableNumber: table.number,
      };
      return next();
    }

    // 4. Unsubscribed customer socket (must authenticate per order/table via subscribe events)
    socket.data.principal = {
      kind: 'customer_guest',
      cafeId: null,
    };
    return next();
  } catch (err) {
    return next(new Error(err.message || 'Socket authentication failed.'));
  }
}
