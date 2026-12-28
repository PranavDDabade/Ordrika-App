const CUSTOMER_SESSION_KEY = 'cafeflow_customer_qr_session';
const CUSTOMER_CART_KEY = 'cafeflow_customer_cart';
const CUSTOMER_ORDERS_KEY = 'cafeflow_customer_orders';
const CHECKOUT_DRAFT_KEY = 'cafeflow_customer_checkout_draft';
const ORDER_LIFETIME_MS = 12 * 60 * 60 * 1000;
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

/**
 * Placed orders live in localStorage so that closing the tab does not lose them.
 * Each one is forgotten 12 hours after it was placed.
 */
export function readOrderSessions() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(CUSTOMER_ORDERS_KEY) || '[]');
    if (!Array.isArray(stored)) return [];
    return stored.filter(
      (s) =>
        s?.cafeSlug &&
        s.orderNumber &&
        s.trackingToken &&
        Date.now() - Number(s.savedAt || 0) < ORDER_LIFETIME_MS
    );
  } catch {
    return [];
  }
}

export function writeOrderSessions(sessions) {
  try {
    const list = Array.isArray(sessions) ? sessions.slice(0, MAX_STORED_ORDERS) : [];
    window.localStorage.setItem(CUSTOMER_ORDERS_KEY, JSON.stringify(list));
  } catch {
    // Private browsing can block storage; orders then last until the page is closed
  }
}

/**
 * { fingerprint, key } of the cart being checked out, plus { order, lines } from the
 * moment an order is sent until the server says what became of it. Kept across reloads, so a retry
 * never creates a second order.
 */
export function readCheckoutDraft() {
  return safeGet(CHECKOUT_DRAFT_KEY);
}

export function writeCheckoutDraft(draft) {
  safeSet(CHECKOUT_DRAFT_KEY, draft);
}

const GUEST_DETAILS_KEY = 'cafeflow_guest_details';

/**
 * The guest's name from their last order, so repeat orders do not ask again.
 * Kept in localStorage on this phone only; never sent anywhere except with an order.
 */
export function readGuestDetails() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(GUEST_DETAILS_KEY) || 'null');
    const name = typeof stored?.name === 'string' ? stored.name.slice(0, 80) : '';
    // Earlier versions also kept an email address, which nothing uses
    if (stored?.email !== undefined) writeGuestDetails({ name });
    return { name };
  } catch {
    return { name: '' };
  }
}

export function writeGuestDetails({ name = '' } = {}) {
  try {
    if (!name) {
      window.localStorage.removeItem(GUEST_DETAILS_KEY);
      return;
    }
    window.localStorage.setItem(GUEST_DETAILS_KEY, JSON.stringify({ name }));
  } catch {
    // Storage can be blocked in private browsing; the guest simply types them again
  }
}

const TABLE_SITTING_KEY = 'cafeflow_table_sitting';

/** Which table visit this phone last took part in: { cafeSlug, tableNumber, sittingStartedAt }. */
export function readTableSitting() {
  try {
    const stored = JSON.parse(window.localStorage.getItem(TABLE_SITTING_KEY) || 'null');
    return stored && typeof stored === 'object' ? stored : null;
  } catch {
    return null;
  }
}

export function writeTableSitting(sitting) {
  try {
    window.localStorage.setItem(TABLE_SITTING_KEY, JSON.stringify(sitting));
  } catch {
    // Without storage the phone simply cannot tell visits apart across reloads
  }
}

const TABLE_PARTICIPANT_KEY = 'cafeflow_table_participant';

/**
 * This phone's credential for the table session it joined: { cafeSlug, tableNumber, token }.
 * Kept in localStorage so a reload or a dropped connection rejoins as the same guest. It only
 * works with the table's QR code and only while that session is open.
 */
export function readTableParticipant(cafeSlug, tableNumber) {
  try {
    const stored = JSON.parse(window.localStorage.getItem(TABLE_PARTICIPANT_KEY) || 'null');
    if (
      stored &&
      stored.cafeSlug === cafeSlug &&
      String(stored.tableNumber) === String(tableNumber) &&
      /^[a-f0-9]{64}$/.test(String(stored.token || ''))
    ) {
      return stored.token;
    }
  } catch {
    // fall through
  }
  return '';
}

export function writeTableParticipant(cafeSlug, tableNumber, token) {
  try {
    if (!token) {
      window.localStorage.removeItem(TABLE_PARTICIPANT_KEY);
      return;
    }
    window.localStorage.setItem(
      TABLE_PARTICIPANT_KEY,
      JSON.stringify({ cafeSlug, tableNumber: String(tableNumber), token })
    );
  } catch {
    // Without storage the phone joins as a new guest after a reload
  }
}
