const CUSTOMER_SESSION_KEY = 'cafeflow_customer_qr_session';
const CUSTOMER_CART_KEY = 'cafeflow_customer_cart';
const CUSTOMER_ORDER_KEY = 'cafeflow_customer_active_order';
const CUSTOMER_ORDERS_KEY = 'cafeflow_customer_orders';
const MAX_STORED_ORDERS = 12;

function safeGet(key) {
  try {
    const raw = window.sessionStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function safeSet(key, value) {
  try {
    if (value === null || value === undefined) {
      window.sessionStorage.removeItem(key);
    } else {
      window.sessionStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function readCustomerSession() {
  return safeGet(CUSTOMER_SESSION_KEY);
}

export function writeCustomerSession(session) {
  safeSet(CUSTOMER_SESSION_KEY, session);
}

export function clearCustomerSessionStorage() {
  safeSet(CUSTOMER_SESSION_KEY, null);
}

export function readCustomerCart(scopeKey) {
  if (!scopeKey) return [];
  const stored = safeGet(CUSTOMER_CART_KEY);
  if (!stored || stored.scopeKey !== scopeKey || !Array.isArray(stored.entries)) {
    return [];
  }
  return stored.entries;
}

export function writeCustomerCart(scopeKey, entries) {
  if (!scopeKey || !Array.isArray(entries) || entries.length === 0) {
    safeSet(CUSTOMER_CART_KEY, null);
    return;
  }
  safeSet(CUSTOMER_CART_KEY, { scopeKey, entries });
}

export function readActiveOrderSession() {
  return safeGet(CUSTOMER_ORDER_KEY);
}

export function writeActiveOrderSession(orderSession) {
  safeSet(CUSTOMER_ORDER_KEY, orderSession);
}

export function clearActiveOrderSession() {
  safeSet(CUSTOMER_ORDER_KEY, null);
}

/**
 * Multi-round order sessions for this browser tab (newest first). Each entry is
 * { cafeSlug, orderNumber, trackingToken, order }. Migrates the legacy single-order key.
 */
export function readOrderSessions() {
  const list = safeGet(CUSTOMER_ORDERS_KEY);
  if (Array.isArray(list)) {
    return list.filter((s) => s && s.cafeSlug && s.orderNumber && s.trackingToken);
  }
  const legacy = safeGet(CUSTOMER_ORDER_KEY);
  if (legacy?.cafeSlug && legacy?.orderNumber && legacy?.trackingToken) {
    safeSet(CUSTOMER_ORDERS_KEY, [legacy]);
    safeSet(CUSTOMER_ORDER_KEY, null);
    return [legacy];
  }
  return [];
}

export function writeOrderSessions(list) {
  if (!Array.isArray(list) || list.length === 0) {
    safeSet(CUSTOMER_ORDERS_KEY, null);
    return;
  }
  safeSet(CUSTOMER_ORDERS_KEY, list.slice(0, MAX_STORED_ORDERS));
}
