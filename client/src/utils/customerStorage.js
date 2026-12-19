const CUSTOMER_SESSION_KEY = 'cafeflow_customer_qr_session';
const CUSTOMER_CART_KEY = 'cafeflow_customer_cart';
const CUSTOMER_ORDER_KEY = 'cafeflow_customer_active_order';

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
