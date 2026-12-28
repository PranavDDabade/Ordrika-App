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

/*
 * What this phone remembers about a guest. localStorage keeps the latest guest for when the tab was
 * closed; each tab also keeps its own copy, so two groups using one browser stay apart.
 */
function readRemembered(key) {
  try {
    let own = window.sessionStorage.getItem(key);
    if (own === null) {
      own = window.localStorage.getItem(key) ?? 'null';
      window.sessionStorage.setItem(key, own);
    }
    return JSON.parse(own);
  } catch {
    return null;
  }
}

function writeRemembered(key, value) {
  try {
    const text = JSON.stringify(value ?? null);
    const own = window.sessionStorage.getItem(key);
    window.sessionStorage.setItem(key, text);
    if (text !== 'null') window.localStorage.setItem(key, text);
    // Another tab's guest may have been remembered since
    else if (window.localStorage.getItem(key) === own) window.localStorage.removeItem(key);
  } catch {
    // Private browsing can block storage; the guest is then remembered until the page is closed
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
  const stored = readRemembered(CUSTOMER_ORDERS_KEY);
  if (!Array.isArray(stored)) return [];
  return stored.filter(
    (s) =>
      s?.cafeSlug &&
      s.orderNumber &&
      s.trackingToken &&
      Date.now() - Number(s.savedAt || 0) < ORDER_LIFETIME_MS
  );
}

export function writeOrderSessions(sessions) {
  const list = Array.isArray(sessions) ? sessions.slice(0, MAX_STORED_ORDERS) : [];
  writeRemembered(CUSTOMER_ORDERS_KEY, list.length > 0 ? list : null);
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
  const stored = readRemembered(GUEST_DETAILS_KEY);
  const name = typeof stored?.name === 'string' ? stored.name.slice(0, 80) : '';
  // Earlier versions also kept an email address, which nothing uses
  if (stored?.email !== undefined) writeGuestDetails({ name });
  return { name };
}

export function writeGuestDetails({ name = '' } = {}) {
  writeRemembered(GUEST_DETAILS_KEY, name ? { name } : null);
}

const TABLE_SITTING_KEY = 'cafeflow_table_sitting';

/** Which table visit this phone last took part in: { cafeSlug, tableNumber, sittingStartedAt }. */
export function readTableSitting() {
  const stored = readRemembered(TABLE_SITTING_KEY);
  return stored && typeof stored === 'object' ? stored : null;
}

export function writeTableSitting(sitting) {
  writeRemembered(TABLE_SITTING_KEY, sitting);
}

const TABLE_PARTICIPANT_KEY = 'cafeflow_table_participant';

/**
 * This phone's credential for the table session it joined: { cafeSlug, tableNumber, token }.
 * Kept in localStorage so a reload or a dropped connection rejoins as the same guest. It only
 * works with the table's QR code and only while that session is open.
 */
export function readTableParticipant(cafeSlug, tableNumber) {
  const stored = readRemembered(TABLE_PARTICIPANT_KEY);
  return stored &&
    stored.cafeSlug === cafeSlug &&
    String(stored.tableNumber) === String(tableNumber) &&
    /^[a-f0-9]{64}$/.test(String(stored.token || ''))
    ? stored.token
    : '';
}

export function writeTableParticipant(cafeSlug, tableNumber, token) {
  writeRemembered(
    TABLE_PARTICIPANT_KEY,
    token ? { cafeSlug, tableNumber: String(tableNumber), token } : null
  );
}

/** How long a guest who closed the page gets back into their group without its access code. */
export const GROUP_COOKIE_HOURS = 3;

const groupCookieName = (cafeSlug, tableNumber) =>
  `cafeflow_group_${encodeURIComponent(cafeSlug)}_${encodeURIComponent(tableNumber)}`;

/** This phone's own key to its group at a table, never the group's access code. Empty once expired. */
export function readGroupCookie(cafeSlug, tableNumber) {
  try {
    const start = `${groupCookieName(cafeSlug, tableNumber)}=`;
    const found = document.cookie.split('; ').find((part) => part.startsWith(start));
    const token = found ? found.slice(start.length) : '';
    return /^[a-f0-9]{64}$/.test(token) ? token : '';
  } catch {
    return '';
  }
}

/** Saves the key for another GROUP_COOKIE_HOURS; without a token the cookie is deleted. */
export function writeGroupCookie(cafeSlug, tableNumber, token) {
  try {
    const maxAge = token ? GROUP_COOKIE_HOURS * 60 * 60 : 0;
    const secure = window.location.protocol === 'https:' ? '; Secure' : '';
    document.cookie = `${groupCookieName(cafeSlug, tableNumber)}=${token || ''}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
  } catch {
    // Without cookies the guest uses the group's access code
  }
}

const GUEST_CHECK_KEY = 'cafeflow_guest_check';

/**
 * From a QR scan until it is clear whose phone this is, also across a reload: 'checking', 'ask'
 * (the phone was in a group) or 'invite' (the invitation did not work). Empty once it is known.
 */
export function readGuestCheck() {
  const stored = safeGet(GUEST_CHECK_KEY);
  return ['checking', 'ask', 'invite'].includes(stored) ? stored : '';
}
export const writeGuestCheck = (state) => safeSet(GUEST_CHECK_KEY, state === 'known' ? null : state);

const PENDING_INVITE_KEY = 'cafeflow_pending_invite';

/** The invitation of a link that was just opened, until the server has answered. */
export const readPendingInvite = () => String(safeGet(PENDING_INVITE_KEY) || '');
export const writePendingInvite = (token) => safeSet(PENDING_INVITE_KEY, token || null);

/** A different guest uses this phone now: nothing of the previous one stays in this tab,
 * and nothing is left for a new one. Orders on the server are not touched.
 * The group cookie stays, for "Continue My Earlier Order". */
export function forgetGuest() {
  writeOrderSessions([]);
  writeGuestDetails({});
  writeTableParticipant('', '', '');
  safeSet(CUSTOMER_CART_KEY, null);
  safeSet(CHECKOUT_DRAFT_KEY, null);
}

/** Orders placed at this table before its current visit began belong to earlier guests. */
export function keepOrdersOfVisit(sessions, { cafeSlug, tableNumber, sittingStartedAt }) {
  if (!sittingStartedAt) return sessions;
  const startedAt = new Date(sittingStartedAt).getTime();
  return sessions.filter((s) => {
    const sameTable =
      s.cafeSlug === cafeSlug && String(s.order?.tableNumber ?? '') === String(tableNumber);
    if (!sameTable) return true;
    return new Date(s.order?.createdAt || s.savedAt || 0).getTime() >= startedAt;
  });
}
