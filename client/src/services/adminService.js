import { API_BASE_URL, ApiError, apiClient } from './apiClient.js';

function buildQuery(params = {}) {
  const sp = new URLSearchParams();
  Object.entries(params).forEach(([key, val]) => {
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      sp.set(key, String(val).trim());
    }
  });
  const qs = sp.toString();
  return qs ? `?${qs}` : '';
}

export function rupeesToPaise(rawRupees) {
  // An empty field is not a price of zero
  const num = String(rawRupees ?? '').trim() === '' ? NaN : Number(rawRupees);
  if (!Number.isFinite(num) || num < 0) return null;
  return Math.round(num * 100);
}

export function paiseToRupeesInput(paise) {
  const val = Number(paise);
  if (!Number.isFinite(val)) return '0.00';
  return (val / 100).toFixed(2);
}

export function formatOrderStatusLabel(status) {
  const labels = {
    new: 'New',
    accepted: 'Accepted',
    preparing: 'Preparing',
    ready: 'Ready',
    served: 'Served',
    completed: 'Completed',
    cancelled: 'Cancelled',
    rejected: 'Rejected',
  };
  return labels[status] || status || 'Unknown';
}

// ─── DASHBOARD ────────────────────────────────────────────────────────────────

export async function getAdminDashboard() {
  const res = await apiClient.get('/admin/dashboard');
  return res?.data || null;
}

// ─── ORDERS ───────────────────────────────────────────────────────────────────

export async function getAdminOrders({
  status,
  orderType,
  paymentStatus,
  paymentMethod,
  tableNumber,
  search,
  startDate,
  endDate,
  sort,
  page,
  limit,
} = {}) {
  const qs = buildQuery({
    status,
    orderType,
    paymentStatus,
    paymentMethod,
    tableNumber,
    search,
    startDate,
    endDate,
    sort,
    page,
    limit,
  });
  const res = await apiClient.get(`/admin/orders${qs}`);
  return {
    orders: res?.data?.orders || [],
    pagination: res?.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 },
  };
}

export async function getAdminOrderStats() {
  const res = await apiClient.get('/admin/orders/stats');
  return res?.data || { byStatus: {}, byPaymentStatus: {} };
}

export async function getAdminOrderDetails(orderNumber) {
  const res = await apiClient.get(
    `/admin/orders/${encodeURIComponent(String(orderNumber || '').trim())}`
  );
  return res?.data?.order || null;
}

/**
 * Completing an unpaid counter order also needs `payment`: { paymentCollected: true, paymentMethod }
 * or { notCollected: true } with a reason.
 */
export async function updateAdminOrderStatus(orderNumber, { status, reason, payment } = {}) {
  const payload = { status, ...(payment || {}) };
  if (typeof reason === 'string' && reason.trim()) {
    payload.reason = reason.trim();
  }
  const res = await apiClient.patch(
    `/admin/orders/${encodeURIComponent(String(orderNumber || '').trim())}/status`,
    payload
  );
  return res?.data || null;
}

export async function refundAdminOrder(orderNumber) {
  const res = await apiClient.post(
    `/admin/orders/${encodeURIComponent(String(orderNumber))}/refund`,
    {}
  );
  return res?.data?.order || null;
}

/** Refunds or corrects a served or completed order. Owners only. */
export async function createOrderRefund(orderNumber, details) {
  const res = await apiClient.post(
    `/admin/orders/${encodeURIComponent(String(orderNumber))}/refunds`,
    details
  );
  return res?.data?.order || null;
}

/** Records that the guest got their money back at the counter. */
export async function recordAdminCounterRefund(orderNumber, paymentMethod) {
  const res = await apiClient.post(
    `/admin/orders/${encodeURIComponent(String(orderNumber))}/counter-refund`,
    { paymentMethod }
  );
  return res?.data?.order || null;
}

// ─── COUNTER (orders without a table) ─────────────────────────────────────────

export async function getCounterMenu() {
  const res = await apiClient.get('/admin/counter/menu');
  return {
    items: res?.data?.items || [],
    categories: res?.data?.categories || [],
    taxRateBps: res?.data?.taxRateBps || 0,
  };
}

/** The exact total for { items, couponCode } right now. Places nothing. */
export async function getCounterTotal(basket) {
  const res = await apiClient.post('/admin/counter/total', basket);
  return res.data.total;
}

/** Sending the same `idempotencyKey` again returns the first order instead of placing another. */
export async function placeCounterOrder({ idempotencyKey, body }) {
  const res = await apiClient.post('/admin/counter/orders', { ...body, idempotencyKey });
  return res.data.order;
}

export async function payCounterOrder(orderNumber, paymentMethod) {
  const res = await apiClient.post(
    `/admin/counter/orders/${encodeURIComponent(String(orderNumber))}/pay`,
    { paymentMethod }
  );
  return res.data.order;
}

/**
 * Closes a ready order. An unpaid one also needs { paymentCollected: true, paymentMethod } or
 * { notCollected: true, reason }.
 */
export async function handOverCounterOrder(orderNumber, settlement = {}) {
  const res = await apiClient.post(
    `/admin/counter/orders/${encodeURIComponent(String(orderNumber))}/hand-over`,
    settlement
  );
  return res.data.order;
}

export async function getAdminFeedback() {
  const res = await apiClient.get('/admin/feedback');
  return res?.data || null;
}

// ─── MENU ─────────────────────────────────────────────────────────────────────

export async function getAdminMenu({ categoryId, availability, search, page, limit } = {}) {
  const qs = buildQuery({ categoryId, availability, search, page, limit });
  const res = await apiClient.get(`/admin/menu${qs}`);
  return {
    items: res?.data?.items || [],
    pagination: res?.data?.pagination || { page: 1, limit: 50, total: 0, totalPages: 1 },
  };
}

export async function createAdminMenuItem(payload) {
  const res = await apiClient.post('/admin/menu', payload);
  return res?.data?.item || null;
}

export async function updateAdminMenuItem(itemId, payload) {
  const res = await apiClient.patch(
    `/admin/menu/${encodeURIComponent(String(itemId || '').trim())}`,
    payload
  );
  return res?.data?.item || null;
}

export async function deleteAdminMenuItem(itemId) {
  const res = await apiClient.delete(
    `/admin/menu/${encodeURIComponent(String(itemId || '').trim())}`
  );
  return res?.data?.deletedId || null;
}

export async function updateAdminMenuAvailability(itemId, availability) {
  const res = await apiClient.patch(
    `/admin/menu/${encodeURIComponent(String(itemId || '').trim())}/availability`,
    { availability }
  );
  return res?.data?.item || null;
}

// ─── CATEGORIES ───────────────────────────────────────────────────────────────

export async function getAdminCategories() {
  const res = await apiClient.get('/admin/categories');
  return res?.data?.categories || [];
}

export async function createAdminCategory(payload) {
  const res = await apiClient.post('/admin/categories', payload);
  return res?.data?.category || null;
}

export async function updateAdminCategory(categoryId, payload) {
  const res = await apiClient.patch(
    `/admin/categories/${encodeURIComponent(String(categoryId || '').trim())}`,
    payload
  );
  return res?.data?.category || null;
}

export async function deleteAdminCategory(categoryId) {
  const res = await apiClient.delete(
    `/admin/categories/${encodeURIComponent(String(categoryId || '').trim())}`
  );
  return res?.data?.deletedId || null;
}

export async function reorderAdminCategories(categoryIds) {
  const res = await apiClient.patch('/admin/categories/reorder', { categoryIds });
  return res?.data?.categories || [];
}

// ─── TABLES & QR CODES ────────────────────────────────────────────────────────

/** The table's open session with every order and what blocks closing (owner/manager). */
export async function getAdminTableSession(tableId) {
  const res = await apiClient.get(`/admin/tables/${encodeURIComponent(tableId)}/session`);
  return res?.data || null;
}

/** Closes the session; { override: true, reason } closes it despite open items (audited). */
export async function closeAdminTableSession(tableId, body = {}) {
  const res = await apiClient.post(`/admin/tables/${encodeURIComponent(tableId)}/session/close`, body);
  return res?.data || null;
}

export async function setAdminTableSessionClosing(tableId, closing) {
  const res = await apiClient.post(`/admin/tables/${encodeURIComponent(tableId)}/session/closing`, {
    closing,
  });
  return res?.data || null;
}

/** One group's combined bill, open or already closed. */
export async function getAdminGroupBill(partyId) {
  const res = await apiClient.get(`/admin/bills/${encodeURIComponent(partyId)}`);
  return res?.data?.bill || null;
}

export async function getAdminBillingPartyBill(tableId, partyId) {
  const res = await apiClient.get(
    `/admin/tables/${encodeURIComponent(tableId)}/parties/${encodeURIComponent(partyId)}/bill`
  );
  return res?.data?.bill || null;
}

export async function markAdminBillingPartyPaid(tableId, partyId, paymentMethod, amountPaise) {
  const res = await apiClient.post(
    `/admin/tables/${encodeURIComponent(tableId)}/parties/${encodeURIComponent(partyId)}/pay`,
    { paymentMethod, amountPaise }
  );
  return res?.data || null;
}

export async function getAdminTables({ area, status, page, limit } = {}) {
  const qs = buildQuery({ area, status, page, limit });
  const res = await apiClient.get(`/admin/tables${qs}`);
  return {
    tables: res?.data?.tables || [],
    pagination: res?.data?.pagination || { page: 1, limit: 50, total: 0, totalPages: 1 },
  };
}

export async function createAdminTable(payload) {
  const res = await apiClient.post('/admin/tables', payload);
  return res?.data?.table || null;
}

export async function updateAdminTable(tableId, payload) {
  const res = await apiClient.patch(
    `/admin/tables/${encodeURIComponent(String(tableId || '').trim())}`,
    payload
  );
  return res?.data?.table || null;
}

export async function deleteAdminTable(tableId) {
  const res = await apiClient.delete(
    `/admin/tables/${encodeURIComponent(String(tableId || '').trim())}`
  );
  return res?.data?.deletedId || null;
}

export async function assignTableWaiter(tableId, waiterId) {
  const res = await apiClient.patch(
    `/admin/tables/${encodeURIComponent(String(tableId || '').trim())}/assignment`,
    { waiterId: waiterId || null }
  );
  return res?.data?.table || null;
}

export async function getAdminQrCodes() {
  const res = await apiClient.get('/admin/qr-codes');
  return res?.data?.qrCodes || [];
}

// Returns the table's CURRENT QR link without rotating it (printed QRs keep working).
export async function getTableQrCode(tableId) {
  const res = await apiClient.get(
    `/admin/tables/${encodeURIComponent(String(tableId || '').trim())}/qr-code`
  );
  return res?.data || null;
}

export async function regenerateTableQrCode(tableId) {
  const res = await apiClient.post(
    `/admin/tables/${encodeURIComponent(String(tableId || '').trim())}/qr-code/regenerate`,
    {}
  );
  return res?.data || null;
}

export async function revokeTableQrCode(tableId) {
  const res = await apiClient.post(
    `/admin/tables/${encodeURIComponent(String(tableId || '').trim())}/qr-code/revoke`,
    {}
  );
  return res?.data || null;
}

// ─── STAFF ────────────────────────────────────────────────────────────────────

export async function getAdminStaff() {
  const res = await apiClient.get('/admin/staff');
  return {
    staff: res?.data?.staff || [],
    counts: res?.data?.counts || { managers: 0, kitchen: 0, waiters: 0 },
  };
}

export async function inviteAdminStaff(payload) {
  const res = await apiClient.post('/admin/staff/invitations', payload);
  return res?.data || null;
}

/** A fresh invitation link for staff who haven't accepted yet, emailed again when email is set up. */
export async function resendAdminStaffInvite(userId) {
  const res = await apiClient.post(
    `/admin/staff/${encodeURIComponent(String(userId || '').trim())}/invitation/resend`,
    {}
  );
  return res?.data || null;
}

export async function updateAdminStaffMember(userId, payload) {
  const res = await apiClient.patch(
    `/admin/staff/${encodeURIComponent(String(userId || '').trim())}`,
    payload
  );
  return res?.data?.staff || null;
}

export async function updateAdminStaffStatus(userId, status) {
  const res = await apiClient.patch(
    `/admin/staff/${encodeURIComponent(String(userId || '').trim())}/status`,
    { status }
  );
  return res?.data?.staff || null;
}

// ─── REPORTS ──────────────────────────────────────────────────────────────────

export async function getAdminReportsOverview({ startDate, endDate } = {}) {
  const qs = buildQuery({ startDate, endDate });
  const res = await apiClient.get(`/admin/reports/overview${qs}`);
  return res?.data || null;
}

export async function getAdminRevenueReport({ startDate, endDate, groupBy } = {}) {
  const qs = buildQuery({ startDate, endDate, groupBy });
  const res = await apiClient.get(`/admin/reports/revenue${qs}`);
  return res?.data || null;
}

export async function getAdminOrdersReport({ startDate, endDate } = {}) {
  const qs = buildQuery({ startDate, endDate });
  const res = await apiClient.get(`/admin/reports/orders${qs}`);
  return res?.data || null;
}

export async function getAdminPopularItemsReport({ startDate, endDate, limit } = {}) {
  const qs = buildQuery({ startDate, endDate, limit });
  const res = await apiClient.get(`/admin/reports/popular-items${qs}`);
  return res?.data || null;
}

function triggerBrowserDownload(blob, filename) {
  if (typeof document === 'undefined') return;
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', filename);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function extractFilenameFromHeader(disposition, fallback) {
  if (!disposition) return fallback;
  const match = /filename\*?=(?:UTF-8'')?"?([^";\r\n]+)"?/i.exec(disposition);
  return match?.[1] ? match[1].trim() : fallback;
}

/**
 * Downloads a structured multi-sheet Excel workbook (.xlsx) from
 * GET /api/admin/reports/overview?format=xlsx.
 */
export async function downloadAdminOverviewExcel({ token, startDate, endDate } = {}) {
  const qs = buildQuery({ startDate, endDate, format: 'xlsx' });
  const response = await fetch(`${API_BASE_URL}/admin/reports/overview${qs}`, {
    method: 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (!response.ok) {
    throw new ApiError('Unable to export Excel report.', { status: response.status });
  }

  const blob = await response.blob();
  const fallbackRange =
    startDate && endDate ? `${startDate}_to_${endDate}` : new Date().toISOString().slice(0, 10);
  const filename = extractFilenameFromHeader(
    response.headers.get('content-disposition'),
    `ordrika-report-${fallbackRange}.xlsx`
  );
  triggerBrowserDownload(blob, filename);
  return { filename, size: blob.size };
}

/**
 * Downloads the authoritative CSV report from GET /api/admin/reports/overview?format=csv.
 */
/** Every tax invoice and credit note issued between two days, for the accountant. */
export async function downloadTaxInvoicesCsv({ token, startDate, endDate }) {
  const response = await fetch(
    `${API_BASE_URL}/admin/invoices${buildQuery({ startDate, endDate, format: 'csv' })}`,
    { headers: token ? { Authorization: `Bearer ${token}` } : {} }
  );
  if (!response.ok) {
    const body = await response.json().catch(() => null);
    throw new ApiError(body?.error?.message || body?.message || 'Unable to export tax invoices.', {
      status: response.status,
    });
  }
  triggerBrowserDownload(
    new Blob([await response.text()], { type: 'text/csv;charset=utf-8;' }),
    `tax-invoices-${startDate}_to_${endDate}.csv`
  );
}

export async function downloadAdminOverviewCsv({ token, startDate, endDate } = {}) {
  const qs = buildQuery({ startDate, endDate, format: 'csv' });
  const response = await fetch(`${API_BASE_URL}/admin/reports/overview${qs}`, {
    method: 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
  });

  if (!response.ok) {
    throw new ApiError('Unable to export CSV report.', { status: response.status });
  }

  const csvText = await response.text();
  const fallbackRange =
    startDate && endDate ? `${startDate}_to_${endDate}` : new Date().toISOString().slice(0, 10);
  const filename = extractFilenameFromHeader(
    response.headers.get('content-disposition'),
    `ordrika-report-${fallbackRange}.csv`
  );
  triggerBrowserDownload(new Blob([csvText], { type: 'text/csv;charset=utf-8;' }), filename);
  return csvText;
}

// ─── SETTINGS ─────────────────────────────────────────────────────────────────

export async function getAdminSettings() {
  const res = await apiClient.get('/admin/settings');
  return res?.data?.settings || null;
}

export async function updateAdminProfileSettings(payload) {
  const res = await apiClient.patch('/admin/settings/profile', payload);
  return res?.data?.settings || null;
}

export async function updateAdminBusinessHours(payload) {
  const res = await apiClient.patch('/admin/settings/business-hours', payload);
  return res?.data?.settings || null;
}

export async function updateAdminPreferences(payload) {
  const res = await apiClient.patch('/admin/settings/preferences', payload);
  return res?.data?.settings || null;
}

export async function updateAdminTaxSettings(taxRateBps) {
  const res = await apiClient.patch('/admin/settings/tax', { taxRateBps });
  return res?.data?.settings || null;
}

export async function updateAdminInvoiceSettings({ mode, accountantConfirmed }) {
  const res = await apiClient.patch('/admin/settings/invoices', { mode, accountantConfirmed });
  return res?.data?.settings || null;
}

// ─── BRANDING, LOYALTY, GUEST MESSAGES ────────────────────────────────────────

/** body: { themeId?, customColors?: { primary, accent }, logoAssetId?, defaultLanguage? } → branding */
export async function updateAdminBranding(body) {
  const res = await apiClient.patch('/admin/settings/branding', body);
  return res?.data?.branding || null;
}

export async function updateAdminLoyaltySettings(body) {
  const res = await apiClient.patch('/admin/settings/loyalty', body);
  return res?.data?.settings || null;
}

export async function updateAdminNotificationSettings(body) {
  const res = await apiClient.patch('/admin/settings/notifications', body);
  return res?.data?.settings || null;
}

// The cafe's own WhatsApp number
export async function getAdminWhatsapp() {
  const res = await apiClient.get('/admin/settings/whatsapp');
  return res?.data?.whatsapp || null;
}

export async function connectAdminWhatsapp(body) {
  const res = await apiClient.post('/admin/settings/whatsapp', body, { timeoutMs: 45000 });
  return res?.data?.whatsapp || null;
}

export async function checkAdminWhatsapp() {
  const res = await apiClient.post('/admin/settings/whatsapp/check', {}, { timeoutMs: 45000 });
  return res?.data?.whatsapp || null;
}

export async function disconnectAdminWhatsapp() {
  const res = await apiClient.delete('/admin/settings/whatsapp');
  return res?.data?.whatsapp || null;
}

export async function getAdminLoyaltyMembers({ limit } = {}) {
  const res = await apiClient.get(`/admin/loyalty/members${buildQuery({ limit })}`);
  return res?.data || { total: 0, members: [] };
}

// ─── GUEST PRIVACY (OWNER ONLY) ───────────────────────────────────────────────

export async function findAdminGuest(phone) {
  const res = await apiClient.post('/admin/privacy/guests/find', { phone });
  return res?.data?.guest || null;
}

export async function stopAdminGuestOffers(phone) {
  const res = await apiClient.post('/admin/privacy/guests/stop-offers', { phone });
  return res?.data?.guest || null;
}

export async function deleteAdminGuest(phone) {
  const res = await apiClient.post('/admin/privacy/guests/delete', { phone });
  return res?.data || {};
}

export async function deleteAdminOrderGuest(orderNumber) {
  const res = await apiClient.delete(`/admin/privacy/orders/${encodeURIComponent(orderNumber)}`);
  return res?.data || {};
}

// ─── COUPONS ──────────────────────────────────────────────────────────────────

export async function getAdminCoupons() {
  const res = await apiClient.get('/admin/coupons');
  return res?.data?.coupons || [];
}

export async function createAdminCoupon(payload) {
  const res = await apiClient.post('/admin/coupons', payload);
  return res?.data?.coupon || null;
}

export async function updateAdminCoupon(couponId, payload) {
  const res = await apiClient.patch(`/admin/coupons/${encodeURIComponent(couponId)}`, payload);
  return res?.data?.coupon || null;
}

export async function deleteAdminCoupon(couponId) {
  const res = await apiClient.delete(`/admin/coupons/${encodeURIComponent(couponId)}`);
  return res?.data || null;
}
