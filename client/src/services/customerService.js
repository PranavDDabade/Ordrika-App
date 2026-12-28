import { apiClient } from './apiClient.js';
import { resolveMenuImage } from '../utils/menuImageResolver.js';

function normalizeSlug(cafeSlug) {
  return encodeURIComponent(String(cafeSlug || '').trim().toLowerCase());
}

export function normalizePublicMenuItem(item) {
  if (!item) return null;
  return {
    id: item.id || item._id,
    slug: item.slug || '',
    categoryId: item.categoryId || '',
    categorySlug: item.categorySlug || '',
    categoryName: item.categoryName || '',
    name: item.name || '',
    description: item.description || '',
    fullDescription: item.fullDescription || item.description || '',
    pricePaise: Number.isInteger(item.pricePaise) ? item.pricePaise : 0,
    imageUrl: item.imageUrl || '',
    image: resolveMenuImage(item.imageUrl),
    availability: item.availability || 'Available',
    lowStock: Number.isInteger(item.lowStock) ? item.lowStock : null,
    isPopular: Boolean(item.isPopular),
    dietType: item.dietType || '',
    badges: Array.isArray(item.badges) ? item.badges : [],
    addOns: Array.isArray(item.addOns)
      ? item.addOns.map((a) => ({
          id: a.id,
          label: a.label,
          pricePaise: Number.isInteger(a.pricePaise) ? a.pricePaise : 0,
        }))
      : [],
  };
}

/**
 * Validates table QR token and loads public cafe + table welcome metadata.
 * Passes QR token via x-qr-token header to avoid placing secrets in request URLs.
 */
export async function getPublicWelcome({ cafeSlug, qrToken, table }) {
  const slug = normalizeSlug(cafeSlug);
  const query = table ? `?table=${encodeURIComponent(String(table).trim())}` : '';
  const res = await apiClient.get(`/public/${slug}/welcome${query}`, {
    auth: false,
    skipUnauthorizedHandler: true,
    headers: {
      'x-qr-token': String(qrToken || '').trim(),
    },
  });
  return res?.data || null;
}

/**
 * Fetches published categories, menu items, open state, and seasonal promo.
 */
export async function getPublicMenu({ cafeSlug }) {
  const slug = normalizeSlug(cafeSlug);
  const res = await apiClient.get(`/public/${slug}/menu`, {
    auth: false,
    skipUnauthorizedHandler: true,
  });
  const data = res?.data || {};
  return {
    cafe: data.cafe || null,
    offers: Array.isArray(data.offers) ? data.offers : [],
    seasonalPromo: data.seasonalPromo || null,
    categories: Array.isArray(data.categories) ? data.categories : [],
    items: Array.isArray(data.items)
      ? data.items.map(normalizePublicMenuItem).filter(Boolean)
      : [],
  };
}

/**
 * Fetches public details for a single menu item by ID or slug.
 */
export async function getPublicMenuItem({ cafeSlug, itemId }) {
  const slug = normalizeSlug(cafeSlug);
  const res = await apiClient.get(
    `/public/${slug}/menu/${encodeURIComponent(String(itemId || '').trim())}`,
    {
      auth: false,
      skipUnauthorizedHandler: true,
    }
  );
  return normalizePublicMenuItem(res?.data?.item);
}

/**
 * Submits a customer order using server-authoritative pricing and idempotency key.
 */
export async function createPublicOrder({
  cafeSlug,
  qrToken,
  tableNumber,
  idempotencyKey,
  paymentMethod,
  customerName,
  hasAllergy = false,
  noteText,
  items,
  customerPhone,
  notifyChannel,
  offerConsentLanguage,
  couponCode,
  loyaltyPoints,
  loyaltyToken,
  participantToken,
}) {
  const slug = normalizeSlug(cafeSlug);
  const payload = {
    qrToken: String(qrToken || '').trim(),
    idempotencyKey,
    paymentMethod,
    items,
  };

  if (tableNumber !== undefined && tableNumber !== null && String(tableNumber).trim() !== '') {
    payload.tableNumber = String(tableNumber).trim();
  }
  if (typeof customerName === 'string' && customerName.trim()) {
    payload.customerName = customerName.trim();
  }
  if (typeof noteText === 'string' && noteText.trim()) {
    payload.noteText = noteText.trim();
  }
  if (hasAllergy) {
    payload.hasAllergy = true;
  }

  if (customerPhone && String(customerPhone).trim()) payload.customerPhone = String(customerPhone).trim();
  if (notifyChannel === 'whatsapp' || notifyChannel === 'sms') payload.notifyChannel = notifyChannel;
  // Sent only when the guest ticked the offers box, with the language they read it in
  if (offerConsentLanguage) {
    payload.offerConsent = true;
    payload.offerConsentLanguage = offerConsentLanguage;
  }
  if (couponCode && String(couponCode).trim()) payload.couponCode = String(couponCode).trim();
  if (Number.isInteger(loyaltyPoints) && loyaltyPoints > 0 && loyaltyToken) {
    payload.loyaltyPoints = loyaltyPoints;
    payload.loyaltyToken = loyaltyToken;
  }

  const res = await apiClient.post(`/public/${slug}/orders`, payload, {
    auth: false,
    skipUnauthorizedHandler: true,
    headers: {
      'x-qr-token': String(qrToken || '').trim(),
      // This phone's table-session credential: decides which guest the order belongs to
      ...(participantToken ? { 'x-table-participant': participantToken } : {}),
    },
  });

  return {
    idempotentReplay: Boolean(res?.idempotentReplay),
    order: res?.data?.order || null,
    trackingToken: res?.data?.trackingToken || null,
  };
}

/**
 * Retrieves safe order tracking details using Authorization: Bearer <trackingToken>.
 * Explicitly skips staff unauthorized handlers so tracking failures never affect staff auth.
 */
export async function trackPublicOrder({ cafeSlug, orderNumber, trackingToken, participantToken }) {
  const slug = normalizeSlug(cafeSlug);
  const num = encodeURIComponent(String(orderNumber || '').trim());
  const res = await apiClient.get(`/public/${slug}/orders/${num}`, {
    auth: true,
    token: String(trackingToken || '').trim(),
    skipUnauthorizedHandler: true,
    // Says whether this guest, not a friend on the same bill, has rated the order
    headers: participantToken ? { 'x-table-participant': participantToken } : {},
  });
  return res?.data?.order || null;
}

async function postOrderAction(
  action,
  { cafeSlug, orderNumber, trackingToken, participantToken },
  body = {}
) {
  const res = await apiClient.post(
    `/public/${normalizeSlug(cafeSlug)}/orders/${encodeURIComponent(String(orderNumber))}/${action}`,
    body,
    {
      auth: true,
      token: trackingToken,
      skipUnauthorizedHandler: true,
      headers: participantToken ? { 'x-table-participant': participantToken } : {},
    }
  );
  return res?.data || null;
}

export const cancelPublicOrder = (session) => postOrderAction('cancel', session);
export const switchOrderToCounter = (session) => postOrderAction('payment/counter', session);
export const refreshOrderPayment = (session) => postOrderAction('payment/refresh', session);
/** The guest paid this order to the cafe's UPI ID; staff check the reference. */
export const claimOrderUpi = ({ reference, ...session }) => postOrderAction('upi', session, { reference });
export const submitOrderFeedback = ({ rating, comment, ...session }) =>
  postOrderAction('feedback', session, { rating, comment });

/**
 * Submits a waiter assistance request for the QR-validated table.
 */
export async function requestWaiterAssistance({
  cafeSlug,
  qrToken,
  tableNumber,
  participantToken,
  requestType = 'waiter_assistance',
  message = '',
}) {
  const slug = normalizeSlug(cafeSlug);
  const res = await apiClient.post(
    `/public/${slug}/assistance`,
    {
      qrToken: String(qrToken || '').trim(),
      requestType,
      ...(message && String(message).trim() ? { message: String(message).trim() } : {}),
      ...(tableNumber ? { tableNumber: String(tableNumber).trim() } : {}),
    },
    {
      auth: false,
      skipUnauthorizedHandler: true,
      headers: {
        'x-qr-token': String(qrToken || '').trim(),
        // Tells the server which group is calling
        ...(participantToken ? { 'x-table-participant': String(participantToken) } : {}),
      },
    }
  );
  return {
    message: res?.message || 'A waiter has been notified for your table.',
    request: res?.data?.request || null,
  };
}

/**
 * The table's running bill (every unpaid counter order placed at this table).
 * Pay-after-meal dining: guests settle it at the counter or with their waiter.
 */
export async function getTableBill({ cafeSlug, qrToken, participantToken }) {
  const res = await apiClient.get(`/public/${normalizeSlug(cafeSlug)}/bill`, {
    auth: false,
    skipUnauthorizedHandler: true,
    headers: {
      'x-qr-token': String(qrToken || '').trim(),
      ...(participantToken ? { 'x-table-participant': String(participantToken) } : {}),
    },
  });
  return res?.data?.bill || null;
}

function postBill(path, { cafeSlug, qrToken, participantToken }, body = {}) {
  return apiClient.post(`/public/${normalizeSlug(cafeSlug)}/bill/${path}`, body, {
    auth: false,
    skipUnauthorizedHandler: true,
    headers: {
      'x-qr-token': String(qrToken || '').trim(),
      ...(participantToken ? { 'x-table-participant': String(participantToken) } : {}),
    },
  });
}

/** Starts one online payment for everything the table still owes. */
export async function startBillPayment(credentials) {
  const res = await postBill('payment', credentials);
  return res?.data || null;
}

/** Confirms the Razorpay result with the server; returns { verified, bill }. */
export async function verifyBillPayment(credentials, razorpayResponse) {
  const res = await postBill('payment/verify', credentials, {
    razorpay_order_id: razorpayResponse.razorpay_order_id,
    razorpay_payment_id: razorpayResponse.razorpay_payment_id,
    razorpay_signature: razorpayResponse.razorpay_signature,
  });
  return res?.data || null;
}

/** Asks the server to look for a bill payment the browser never reported. */
export async function refreshBillPayment(credentials) {
  const res = await postBill('payment/refresh', credentials);
  return res?.data || null;
}

/** The guest paid the whole table bill to the cafe's UPI ID; returns { upiPayment, bill }. */
export async function claimBillUpi(credentials, reference) {
  const res = await postBill('upi', credentials, { reference });
  return res?.data || null;
}

/** Previews a coupon for the current cart subtotal (the order endpoint recalculates it). */
export async function validateCoupon({ cafeSlug, code, subtotalPaise }) {
  const res = await apiClient.post(
    `/public/${normalizeSlug(cafeSlug)}/coupons/validate`,
    { code, subtotalPaise },
    { auth: false, skipUnauthorizedHandler: true }
  );
  return res?.data || null;
}

/** Sends a one-time code to the guest's phone so they can spend loyalty points. */
export async function requestLoyaltyCode({ cafeSlug, phone, channel }) {
  const res = await apiClient.post(
    `/public/${normalizeSlug(cafeSlug)}/loyalty/request-code`,
    { phone, channel },
    { auth: false, skipUnauthorizedHandler: true }
  );
  return res?.data || null;
}

export async function verifyLoyaltyCode({ cafeSlug, phone, code, payablePaise }) {
  const res = await apiClient.post(
    `/public/${normalizeSlug(cafeSlug)}/loyalty/verify`,
    { phone, code, payablePaise },
    { auth: false, skipUnauthorizedHandler: true }
  );
  return res?.data || null;
}

/** True when the server says this phone's table session ended (closed by staff, or a new visit). */
export function isTableSessionEnded(err) {
  return err?.status === 401 && err?.data?.error?.code === 'TABLE_SESSION_ENDED';
}

/**
 * Joins (or starts) the table's session. A phone that already belongs to it sends its
 * credential and keeps the same identity; a new phone receives participantToken once.
 */
export async function joinTableSession({
  cafeSlug,
  qrToken,
  participantToken,
  displayName,
  mode,
  inviteToken,
  partyName,
  kind,
}) {
  const body = {};
  if (displayName) body.displayName = displayName;
  if (mode) body.mode = mode;
  if (inviteToken) body.inviteToken = inviteToken;
  if (partyName) body.partyName = partyName;
  if (kind) body.kind = kind;

  const res = await apiClient.post(
    `/public/${normalizeSlug(cafeSlug)}/table-session/join`,
    body,
    {
      auth: false,
      skipUnauthorizedHandler: true,
      headers: {
        'x-qr-token': String(qrToken || '').trim(),
        ...(participantToken ? { 'x-table-participant': participantToken } : {}),
      },
    }
  );
  return res?.data || null;
}

/** Opens an earlier group with its access code: { session, participantToken } on success. */
export async function recoverGroup({ cafeSlug, qrToken, accessCode }) {
  const res = await apiClient.post(
    `/public/${normalizeSlug(cafeSlug)}/table-session/recover`,
    { accessCode },
    {
      auth: false,
      skipUnauthorizedHandler: true,
      headers: { 'x-qr-token': String(qrToken || '').trim() },
    }
  );
  return res?.data || null;
}

/** A new invitation for this phone's group: { inviteToken, expiresAt }. `replace` ends older ones. */
export async function createGroupInvite({ cafeSlug, qrToken, participantToken, replace = false }) {
  const res = await apiClient.post(
    `/public/${normalizeSlug(cafeSlug)}/table-session/invite`,
    { replace },
    {
      auth: false,
      skipUnauthorizedHandler: true,
      headers: {
        'x-qr-token': String(qrToken || '').trim(),
        'x-table-participant': participantToken,
      },
    }
  );
  return res?.data || null;
}

/** Switches to an existing billing group by code, or creates a new independent bill in the session. */
export async function manageBillingParty({
  cafeSlug,
  qrToken,
  participantToken,
  displayName,
  mode,
  joinCode,
  partyName,
  kind,
}) {
  const body = {};
  if (displayName) body.displayName = displayName;
  if (mode) body.mode = mode;
  if (joinCode) body.joinCode = joinCode;
  if (partyName) body.partyName = partyName;
  if (kind) body.kind = kind;

  const res = await apiClient.post(
    `/public/${normalizeSlug(cafeSlug)}/table-session/party`,
    body,
    {
      auth: false,
      skipUnauthorizedHandler: true,
      headers: {
        'x-qr-token': String(qrToken || '').trim(),
        ...(participantToken ? { 'x-table-participant': participantToken } : {}),
      },
    }
  );
  return res?.data || null;
}

/** This phone's session and its own orders (with tracking tokens), for recovery after a reload. */
export async function getTableSession({ cafeSlug, qrToken, participantToken }) {
  const res = await apiClient.get(`/public/${normalizeSlug(cafeSlug)}/table-session`, {
    auth: false,
    skipUnauthorizedHandler: true,
    headers: {
      'x-qr-token': String(qrToken || '').trim(),
      'x-table-participant': String(participantToken || ''),
    },
  });
  return res?.data || null;
}
