import { apiClient } from './apiClient.js';
import { describeOrderPlace } from '../utils/orderDisplay.js';

function formatClockTime(isoValue) {
  if (!isoValue) return '';
  try {
    return new Date(isoValue)
      .toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
      .toLowerCase();
  } catch {
    return '';
  }
}

function formatElapsedLabel(isoValue) {
  if (!isoValue) return '';
  const ts = new Date(isoValue).getTime();
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin === 0) return 'Just now';
  if (diffMin === 1) return '1 min ago';
  return `${diffMin} min ago`;
}

export function normalizeKitchenOrder(order) {
  if (!order) return null;
  const isReady = order.status === 'ready';
  const refTimestamp = isReady
    ? order.readyAt || order.updatedAt || order.receivedAt || order.createdAt
    : order.receivedAt || order.createdAt;

  const clock = formatClockTime(refTimestamp);
  const elapsed = formatElapsedLabel(refTimestamp);
  const timeLabel = isReady
    ? elapsed
      ? `Ready · ${elapsed}`
      : clock
        ? `Ready at ${clock}`
        : 'Ready'
    : [clock, elapsed].filter(Boolean).join(' · ') || 'Active order';

  return {
    id: String(order.orderNumber),
    orderNumber: String(order.orderNumber),
    numericOrderNumber: order.orderNumber,
    orderType: order.orderType || 'dine_in',
    table: String(order.tableNumber || ''),
    place: describeOrderPlace(order),
    // Which guest at the table ordered ("Guest 2" or their chosen name)
    participantLabel: order.participantLabel || '',
    tableSessionId: order.tableSessionId || null,
    status: order.status,
    timeLabel,
    items: (order.items || []).map((item, idx) => ({
      id: `${order.orderNumber}-${idx}`,
      quantity: item.quantity,
      name: item.name,
      menuItemId: item.menuItemId || null,
      selectedAddOns: Array.isArray(item.selectedAddOns) ? item.selectedAddOns : [],
      specialInstructions: item.specialInstructions || '',
    })),
    createdAt: order.createdAt || order.receivedAt || null,
    customerName: order.customerName || order.customerDetails?.name || '',
    rejection: order.rejection || null,
    statusReason: order.statusReason || '',
    noteTag: order.noteTag || (order.noteText ? 'NOTE' : null),
    noteText: order.noteText || order.customerNote || '',
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    receivedAt: order.receivedAt || order.createdAt || null,
    acceptedAt: order.acceptedAt || null,
    preparingAt: order.preparingAt || null,
    readyAt: order.readyAt || null,
    waiterNotifiedAt: order.waiterNotifiedAt || null,
    waiterNotified: isReady || Boolean(order.waiterNotifiedAt),
  };
}

function buildQuery(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([k, v]) => {
    if (v !== undefined && v !== null && String(v).trim() !== '') {
      sp.set(k, String(v).trim());
    }
  });
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export async function getKitchenOrders({ status, date, page, limit } = {}) {
  const qs = buildQuery({ status, date, page, limit });
  const res = await apiClient.get(`/kitchen/orders${qs}`);
  return {
    orders: (res?.data?.orders || []).map(normalizeKitchenOrder).filter(Boolean),
    pagination: res?.data?.pagination || null,
  };
}

const PAGE_SIZE = 100;
const MAX_PAGES = 5;

/** Every open order, oldest first. Beyond 500 it says how many are left out. */
export async function getAllKitchenOrders() {
  const first = await getKitchenOrders({ limit: PAGE_SIZE });
  const total = first.pagination?.total || first.orders.length;
  const pages = Math.min(MAX_PAGES, Math.ceil(total / PAGE_SIZE));
  const rest = await Promise.all(
    Array.from({ length: Math.max(0, pages - 1) }, (_, i) =>
      getKitchenOrders({ limit: PAGE_SIZE, page: i + 2 })
    )
  );
  // An order can move to another page between two requests, so each number counts once
  const byId = new Map([first, ...rest].flatMap((page) => page.orders).map((o) => [o.id, o]));
  const orders = [...byId.values()];
  return { orders, hiddenCount: Math.max(0, total - pages * PAGE_SIZE) };
}

export async function getKitchenOrderHistory({ status, date, page, limit } = {}) {
  const qs = buildQuery({ status, date, page, limit });
  const res = await apiClient.get(`/kitchen/orders/history${qs}`);
  return {
    orders: (res?.data?.orders || []).map(normalizeKitchenOrder).filter(Boolean),
    pagination: res?.data?.pagination || null,
  };
}

export async function getKitchenOrderDetails(orderNumber) {
  const res = await apiClient.get(
    `/kitchen/orders/${encodeURIComponent(String(orderNumber || '').trim())}`
  );
  return normalizeKitchenOrder(res?.data?.order);
}

export async function getKitchenStats() {
  const res = await apiClient.get('/kitchen/stats');
  return res?.data || {
    newOrdersCount: 0,
    acceptedOrdersCount: 0,
    preparingOrdersCount: 0,
    readyOrdersCount: 0,
    totalActiveOrders: 0,
    completedTodayCount: 0,
  };
}

export async function updateKitchenOrderStatus(orderNumber, status) {
  const res = await apiClient.patch(
    `/kitchen/orders/${encodeURIComponent(String(orderNumber || '').trim())}/status`,
    { status }
  );
  return {
    order: normalizeKitchenOrder(res?.data?.order),
    previousStatus: res?.data?.previousStatus || null,
    newStatus: res?.data?.newStatus || status,
  };
}

// ─── Rejection & stock ────────────────────────────────────────────────────────

export const KITCHEN_REJECTION_OPTIONS = Object.freeze([
  { id: 'out_of_stock', label: 'Item out of stock', hint: 'Marks the chosen items Sold out on the menu' },
  { id: 'kitchen_busy', label: 'Kitchen is too busy right now', hint: 'Guest is asked to try again a little later' },
  { id: 'equipment_issue', label: 'Equipment or preparation issue', hint: 'Appliance or station unavailable right now' },
  { id: 'closing', label: 'Kitchen closing soon', hint: 'Last orders for this session have passed' },
  { id: 'other', label: 'Other reason (enter manually)', hint: 'Write your own custom reason below' },
]);

/** body: { reason, outOfStockItemIds?: string[], note?: string } */
export async function rejectKitchenOrder(orderNumber, body) {
  const res = await apiClient.patch(
    `/kitchen/orders/${encodeURIComponent(String(orderNumber || '').trim())}/reject`,
    body
  );
  return normalizeKitchenOrder(res?.data?.order);
}

export async function getKitchenMenu() {
  const res = await apiClient.get('/kitchen/menu');
  return res?.data || { categories: [], items: [] };
}

/** body: { availability?: 'Available'|'Sold out', stockQuantity?: number|null } */
export async function updateKitchenMenuStock(itemId, body) {
  const res = await apiClient.patch(`/kitchen/menu/${encodeURIComponent(itemId)}/stock`, body);
  return res?.data?.item || null;
}
