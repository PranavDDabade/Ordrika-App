import { apiClient } from './apiClient.js';

function formatElapsedLabel(isoValue) {
  if (!isoValue) return '';
  const ts = new Date(isoValue).getTime();
  if (Number.isNaN(ts)) return '';
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60000));
  if (diffMin === 0) return 'Just now';
  if (diffMin === 1) return '1 min ago';
  return `${diffMin} min ago`;
}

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

export function normalizeWaiterTable(table) {
  if (!table) return null;
  const activeOrder = table.activeOrder || null;
  const activeOrderNumber = table.activeOrderNumber || activeOrder?.orderNumber || null;

  let detail = 'Ready for guests';
  if (table.status === 'Occupied') {
    if (activeOrderNumber && activeOrder?.status) {
      detail = `Order #${activeOrderNumber} · ${activeOrder.status}`;
    } else if (activeOrderNumber) {
      detail = `Order #${activeOrderNumber}`;
    } else {
      detail = 'Occupied';
    }
  }

  return {
    id: table.id,
    number: String(table.number || ''),
    seats: table.seats,
    area: table.area || 'Main floor',
    status: table.status || 'Available',
    activeOrderNumber,
    activeOrder,
    openOrders: Array.isArray(table.openOrders) ? table.openOrders : [],
    // The group's table session: phones joined, orders, money and what is left to collect
    session: table.session || null,
    assignedWaiter: table.assignedWaiter || null,
    detail,
  };
}

export function normalizeWaiterReadyOrder(order) {
  if (!order) return null;
  const readyTime = order.readyAt || order.updatedAt || order.createdAt;
  const elapsed = formatElapsedLabel(readyTime);
  const clock = formatClockTime(readyTime);
  const readyLabel = elapsed ? `Ready ${elapsed}` : clock ? `Ready at ${clock}` : 'Ready at pass';

  return {
    id: String(order.orderNumber),
    orderNumber: String(order.orderNumber),
    numericOrderNumber: order.orderNumber,
    table: String(order.tableNumber || ''),
    status: order.status,
    statusReason: order.statusReason || '',
    placedByName: order.placedByName || '',
    readyLabel,
    readyAt: order.readyAt || null,
    items: (order.items || []).map((item, idx) => ({
      id: `${order.orderNumber}-${idx}`,
      quantity: item.quantity,
      name: item.name,
      selectedAddOns: Array.isArray(item.selectedAddOns) ? item.selectedAddOns : [],
      specialInstructions: item.specialInstructions || '',
    })),
    noteTag: order.noteTag || null,
    noteText: order.noteText || order.customerNote || '',
    paymentMethod: order.paymentMethod,
    paymentStatus: order.paymentStatus,
    assignedWaiter: order.assignedWaiter || null,
  };
}

export function normalizeAssistanceRequest(reqDoc) {
  if (!reqDoc) return null;
  const elapsed = formatElapsedLabel(reqDoc.createdAt);
  const clock = formatClockTime(reqDoc.createdAt);
  const timeDetail = elapsed || clock || 'Requested';
  const acknowledged = reqDoc.status === 'acknowledged' || reqDoc.status === 'resolved';

  return {
    id: reqDoc.id,
    table: String(reqDoc.tableNumber || ''),
    requestType: reqDoc.requestType || 'waiter_assistance',
    message: reqDoc.message || '',
    status: reqDoc.status,
    acknowledged,
    acknowledgedBy: reqDoc.acknowledgedBy || null,
    acknowledgedAt: reqDoc.acknowledgedAt || null,
    createdAt: reqDoc.createdAt || null,
    title: acknowledged
      ? `Table ${reqDoc.tableNumber} acknowledged`
      : `Table ${reqDoc.tableNumber} ${
          ASSISTANCE_TITLES[reqDoc.requestType] || ASSISTANCE_TITLES.waiter_assistance
        }`,
    subtitle: acknowledged
      ? `Acknowledged${reqDoc.acknowledgedBy?.name ? ` by ${reqDoc.acknowledgedBy.name}` : ''}`
      : reqDoc.message
        ? `${reqDoc.message} · ${timeDetail}`
        : `Guest requested assistance · ${timeDetail}`,
  };
}

const ASSISTANCE_TITLES = {
  waiter_assistance: 'needs a hand',
  bill: 'asked for the bill',
  water: 'asked for water',
  cutlery: 'needs cutlery',
  other: 'needs a hand',
};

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

export async function getWaiterTables({ area, status, page, limit } = {}) {
  const qs = buildQuery({ area, status, page, limit });
  const res = await apiClient.get(`/waiter/tables${qs}`);
  return {
    tables: (res?.data?.tables || []).map(normalizeWaiterTable).filter(Boolean),
    pagination: res?.data?.pagination || null,
  };
}

export async function getWaiterReadyOrders({ page, limit } = {}) {
  const qs = buildQuery({ page, limit });
  const res = await apiClient.get(`/waiter/ready-orders${qs}`);
  return {
    orders: (res?.data?.orders || []).map(normalizeWaiterReadyOrder).filter(Boolean),
    pagination: res?.data?.pagination || null,
  };
}

export async function getWaiterOrderDetails(orderNumber) {
  const res = await apiClient.get(
    `/waiter/orders/${encodeURIComponent(String(orderNumber || '').trim())}`
  );
  return normalizeWaiterReadyOrder(res?.data?.order);
}

/** The dishes that can be ordered now, as guests see them, plus the tax rate. */
export async function getWaiterMenu() {
  const res = await apiClient.get('/waiter/menu');
  return {
    items: res?.data?.items || [],
    categories: res?.data?.categories || [],
    taxRateBps: res?.data?.taxRateBps || 0,
  };
}

// A request that hangs on bad Wi-Fi ends here, so the waiter can send the same order again
const PLACE_ORDER_TIMEOUT_MS = 20000;

/** Sending the same `idempotencyKey` again returns the first order instead of placing another. */
export async function placeWaiterOrder(tableId, { idempotencyKey, body }) {
  const res = await apiClient.post(
    `/waiter/tables/${encodeURIComponent(tableId)}/orders`,
    { ...body, idempotencyKey },
    { signal: globalThis.AbortSignal?.timeout?.(PLACE_ORDER_TIMEOUT_MS) }
  );
  return res.data.order;
}

/** Takes back an order staff placed, until the kitchen accepts it. */
export async function cancelWaiterOrder(orderNumber) {
  await apiClient.patch(`/waiter/orders/${encodeURIComponent(orderNumber)}/cancel`, {});
}

export async function serveWaiterOrder(orderNumber) {
  const res = await apiClient.patch(
    `/waiter/orders/${encodeURIComponent(String(orderNumber || '').trim())}/serve`,
    { status: 'served' }
  );
  return {
    order: normalizeWaiterReadyOrder(res?.data?.order),
    previousStatus: res?.data?.previousStatus || 'ready',
    newStatus: res?.data?.newStatus || 'served',
  };
}

export async function getWaiterAssistance({ status, page, limit } = {}) {
  const qs = buildQuery({ status, page, limit });
  const res = await apiClient.get(`/waiter/assistance${qs}`);
  return {
    requests: (res?.data?.requests || []).map(normalizeAssistanceRequest).filter(Boolean),
    pagination: res?.data?.pagination || null,
  };
}

export async function acknowledgeWaiterAssistance(requestId) {
  const res = await apiClient.patch(
    `/waiter/assistance/${encodeURIComponent(String(requestId || '').trim())}/acknowledge`,
    {}
  );
  return normalizeAssistanceRequest(res?.data?.request);
}

export async function resolveWaiterAssistance(requestId) {
  await apiClient.patch(`/waiter/assistance/${encodeURIComponent(requestId)}/resolve`, {});
}

/** Completes served orders, closes waiter calls and frees the table. */
export async function clearWaiterTable(tableId, { paymentCollected = false, paymentMethod } = {}) {
  const res = await apiClient.post(`/waiter/tables/${encodeURIComponent(tableId)}/clear`, {
    paymentCollected,
    paymentMethod,
  });
  return res?.data || null;
}

export async function getWaiterStats() {
  const res = await apiClient.get('/waiter/stats');
  return (
    res?.data || {
      totalTables: 0,
      occupiedTables: 0,
      availableTables: 0,
      readyOrdersCount: 0,
      ordersServedTodayCount: 0,
      pendingAssistanceCount: 0,
    }
  );
}

/** The table's open session: every order, which guest placed it, money, and what blocks closing. */
export async function getWaiterTableSession(tableId) {
  const res = await apiClient.get(`/waiter/tables/${encodeURIComponent(tableId)}/session`);
  return res?.data || null;
}

/** Closes the table session; refused (409, with blockers) while anything is still open. */
export async function closeWaiterTableSession(tableId) {
  const res = await apiClient.post(`/waiter/tables/${encodeURIComponent(tableId)}/session/close`, {});
  return res?.data || null;
}

/** "Last orders": pauses (closing: true) or resumes new orders and new phones at the table. */
export async function setWaiterTableSessionClosing(tableId, closing) {
  const res = await apiClient.post(`/waiter/tables/${encodeURIComponent(tableId)}/session/closing`, {
    closing,
  });
  return res?.data || null;
}

export async function getWaiterBillingPartyBill(tableId, partyId) {
  const res = await apiClient.get(
    `/waiter/tables/${encodeURIComponent(tableId)}/parties/${encodeURIComponent(partyId)}/bill`
  );
  return res?.data?.bill || null;
}

export async function markWaiterBillingPartyPaid(tableId, partyId, paymentMethod) {
  const res = await apiClient.post(
    `/waiter/tables/${encodeURIComponent(tableId)}/parties/${encodeURIComponent(partyId)}/pay`,
    { paymentMethod }
  );
  return res?.data || null;
}
