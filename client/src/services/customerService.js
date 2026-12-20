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
  customerEmail,
  noteTag,
  noteText,
  items,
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
  if (typeof customerEmail === 'string' && customerEmail.trim()) {
    payload.customerEmail = customerEmail.trim();
  }
  if (typeof noteText === 'string' && noteText.trim()) {
    payload.noteText = noteText.trim();
    if (noteTag === 'ALLERGY' || noteTag === 'NOTE') {
      payload.noteTag = noteTag;
    }
  }

  const res = await apiClient.post(`/public/${slug}/orders`, payload, {
    auth: false,
    skipUnauthorizedHandler: true,
    headers: {
      'x-qr-token': String(qrToken || '').trim(),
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
export async function trackPublicOrder({ cafeSlug, orderNumber, trackingToken }) {
  const slug = normalizeSlug(cafeSlug);
  const num = encodeURIComponent(String(orderNumber || '').trim());
  const res = await apiClient.get(`/public/${slug}/orders/${num}`, {
    auth: true,
    token: String(trackingToken || '').trim(),
    skipUnauthorizedHandler: true,
  });
  return res?.data?.order || null;
}

/**
 * Submits a waiter assistance request for the QR-validated table.
 */
export async function requestWaiterAssistance({
  cafeSlug,
  qrToken,
  tableNumber,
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
      },
    }
  );
  return {
    message: res?.message || 'A waiter has been notified for your table.',
    request: res?.data?.request || null,
  };
}

/**
 * Submits one-time 1–5 star feedback for a served/completed order (tracking-token authorized).
 */
export async function submitOrderFeedback({ cafeSlug, orderNumber, trackingToken, rating, comment }) {
  const slug = normalizeSlug(cafeSlug);
  const num = encodeURIComponent(String(orderNumber || '').trim());
  const res = await apiClient.post(
    `/public/${slug}/orders/${num}/feedback`,
    { rating, ...(comment && comment.trim() ? { comment: comment.trim() } : {}) },
    {
      auth: true,
      token: String(trackingToken || '').trim(),
      skipUnauthorizedHandler: true,
    }
  );
  return res?.data?.order || null;
}
