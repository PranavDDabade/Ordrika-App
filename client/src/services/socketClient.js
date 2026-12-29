import { io } from 'socket.io-client';
import { API_BASE_URL } from './apiClient.js';
import { checkConnection } from '../utils/connection.js';

/** A screen that is only waiting for news learns from this that the connection is gone. */
function watchConnection(socket) {
  socket.on('disconnect', checkConnection);
  socket.on('connect_error', checkConnection);
  return socket;
}

function resolveSocketBaseUrl() {
  const explicitUrl = import.meta.env?.VITE_SOCKET_URL;
  if (typeof explicitUrl === 'string' && explicitUrl.trim()) {
    return explicitUrl.trim().replace(/\/+$/, '');
  }
  return API_BASE_URL.replace(/\/api\/?$/, '');
}

export const SOCKET_BASE_URL = resolveSocketBaseUrl();

let socketInstance = null;
let currentSocketToken = null;

let customerSocketInstance = null;
let currentCustomerAuthKey = null;

/**
 * Returns the active staff Socket.IO client instance if initialized.
 */
export function getSocket() {
  return socketInstance;
}

/**
 * Initializes or reuses a single authenticated staff Socket.IO connection.
 * Credentials are passed only in `handshake.auth` (never query parameters).
 */
export function connectStaffSocket(token) {
  if (!token || typeof token !== 'string' || !token.trim()) {
    return null;
  }

  const trimmedToken = token.trim();

  if (socketInstance && currentSocketToken === trimmedToken) {
    if (!socketInstance.connected) {
      socketInstance.connect();
    }
    return socketInstance;
  }

  disconnectSocket();

  currentSocketToken = trimmedToken;
  socketInstance = io(SOCKET_BASE_URL, {
    auth: {
      token: trimmedToken,
    },
    withCredentials: true,
    autoConnect: true,
    transports: ['websocket', 'polling'],
  });

  return watchConnection(socketInstance);
}

/**
 * Cleanly disconnects and clears the active staff Socket.IO client instance.
 */
export function disconnectSocket() {
  if (socketInstance) {
    socketInstance.removeAllListeners();
    socketInstance.disconnect();
    socketInstance = null;
  }
  currentSocketToken = null;
}

/**
 * Returns the active customer Socket.IO client instance if initialized.
 */
export function getCustomerSocket() {
  return customerSocketInstance;
}

/**
 * Initializes or reuses a single customer Socket.IO connection separate from staff auth.
 * Supports QR-table handshake (`{ cafeSlug, qrToken }`) or, without a valid table QR, tracking-token
 * handshake (`{ cafeSlug, orderNumber, trackingToken }`). Never passes tokens in query strings.
 * The table QR comes first: orders are subscribed one by one after connecting, so an old order the
 * server no longer knows cannot cost this phone all its live updates.
 */
export function connectCustomerSocket({ cafeSlug, qrToken, orderNumber, trackingToken } = {}) {
  const normalizedSlug = typeof cafeSlug === 'string' ? cafeSlug.trim().toLowerCase() : '';
  const hasTracking = Boolean(normalizedSlug && orderNumber && trackingToken);
  const hasQr = Boolean(normalizedSlug && qrToken);

  if (!hasTracking && !hasQr) {
    return null;
  }

  const authPayload = hasQr
    ? {
        cafeSlug: normalizedSlug,
        qrToken: String(qrToken).trim(),
      }
    : {
        cafeSlug: normalizedSlug,
        orderNumber: Number(orderNumber),
        trackingToken: String(trackingToken).trim(),
      };

  const authKey = hasQr
    ? `qr:${normalizedSlug}:${authPayload.qrToken}`
    : `order:${normalizedSlug}:${authPayload.orderNumber}:${authPayload.trackingToken}`;

  if (customerSocketInstance && currentCustomerAuthKey === authKey) {
    if (!customerSocketInstance.connected) {
      customerSocketInstance.connect();
    }
    return customerSocketInstance;
  }

  disconnectCustomerSocket();

  currentCustomerAuthKey = authKey;
  customerSocketInstance = io(SOCKET_BASE_URL, {
    auth: authPayload,
    withCredentials: true,
    autoConnect: true,
    transports: ['websocket', 'polling'],
  });

  return watchConnection(customerSocketInstance);
}

/**
 * Cleanly disconnects and clears the customer Socket.IO instance.
 */
export function disconnectCustomerSocket() {
  if (customerSocketInstance) {
    customerSocketInstance.removeAllListeners();
    customerSocketInstance.disconnect();
    customerSocketInstance = null;
  }
  currentCustomerAuthKey = null;
}
