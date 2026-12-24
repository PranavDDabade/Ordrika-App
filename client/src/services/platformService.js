import { apiClient } from './apiClient.js';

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

export function formatPlatformRoleLabel(role) {
  const labels = {
    owner: 'Cafe owner',
    manager: 'Manager',
    kitchen: 'Kitchen',
    waiter: 'Waiter',
    super_admin: 'Super admin',
    support_admin: 'Support admin',
  };
  return labels[role] || role || 'User';
}

export function getRoleGroup(role) {
  if (role === 'owner') return 'owners';
  if (role === 'super_admin' || role === 'support_admin') return 'admins';
  return 'staff';
}

// ─── PLATFORM OVERVIEW ────────────────────────────────────────────────────────

export async function getPlatformOverview() {
  const res = await apiClient.get('/platform/overview');
  return res?.data || null;
}

// ─── CAFES ────────────────────────────────────────────────────────────────────

export async function getPlatformCafes({
  search,
  status,
  subscriptionStatus,
  planSlug,
  sort,
  page,
  limit,
} = {}) {
  const qs = buildQuery({
    search,
    status,
    subscriptionStatus,
    planSlug,
    sort,
    page,
    limit,
  });
  const res = await apiClient.get(`/platform/cafes${qs}`);
  return {
    cafes: res?.data?.cafes || [],
    pagination: res?.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 },
  };
}

export async function getPlatformCafeDetails(cafeId) {
  const res = await apiClient.get(
    `/platform/cafes/${encodeURIComponent(String(cafeId || '').trim())}`
  );
  return res?.data?.cafe || null;
}

export async function updatePlatformCafeStatus(cafeId, { status, reason } = {}) {
  const payload = { status };
  if (typeof reason === 'string' && reason.trim()) {
    payload.reason = reason.trim();
  }
  const res = await apiClient.patch(
    `/platform/cafes/${encodeURIComponent(String(cafeId || '').trim())}/status`,
    payload
  );
  return res?.data?.cafe || null;
}

// ─── SUBSCRIPTION PLANS ───────────────────────────────────────────────────────

export async function getPlatformSubscriptionPlans({ includeInactive = false } = {}) {
  const qs = includeInactive ? '?includeInactive=true' : '';
  const res = await apiClient.get(`/platform/subscription-plans${qs}`);
  return res?.data?.plans || [];
}

export async function createPlatformSubscriptionPlan(payload) {
  const res = await apiClient.post('/platform/subscription-plans', payload);
  return res?.data?.plan || null;
}

export async function getPlatformSubscriptionPlan(planId) {
  const res = await apiClient.get(
    `/platform/subscription-plans/${encodeURIComponent(String(planId || '').trim())}`
  );
  return res?.data?.plan || null;
}

export async function updatePlatformSubscriptionPlan(planId, payload) {
  const res = await apiClient.patch(
    `/platform/subscription-plans/${encodeURIComponent(String(planId || '').trim())}`,
    payload
  );
  return res?.data?.plan || null;
}

export async function updatePlatformSubscriptionPlanStatus(planId, isActive) {
  const res = await apiClient.patch(
    `/platform/subscription-plans/${encodeURIComponent(String(planId || '').trim())}/status`,
    { isActive: Boolean(isActive) }
  );
  return res?.data?.plan || null;
}

// ─── CAFE SUBSCRIPTIONS ───────────────────────────────────────────────────────

export async function getPlatformSubscriptions({ status, page, limit } = {}) {
  const qs = buildQuery({ status, page, limit });
  const res = await apiClient.get(`/platform/subscriptions${qs}`);
  return {
    subscriptions: res?.data?.subscriptions || [],
    pagination: res?.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 },
  };
}

export async function getPlatformSubscriptionDetails(subscriptionId) {
  const res = await apiClient.get(
    `/platform/subscriptions/${encodeURIComponent(String(subscriptionId || '').trim())}`
  );
  return res?.data || { subscription: null, invoices: [] };
}

export async function assignCafeSubscription(cafeId, { planId, status = 'Active' } = {}) {
  const res = await apiClient.post(
    `/platform/cafes/${encodeURIComponent(String(cafeId || '').trim())}/subscription`,
    { planId, status }
  );
  return res?.data || null;
}

export async function updatePlatformSubscription(subscriptionId, { planId, extendDays } = {}) {
  const payload = {};
  if (planId !== undefined) payload.planId = planId;
  if (extendDays !== undefined) payload.extendDays = extendDays;
  const res = await apiClient.patch(
    `/platform/subscriptions/${encodeURIComponent(String(subscriptionId || '').trim())}`,
    payload
  );
  return res?.data?.subscription || null;
}

export async function updatePlatformSubscriptionStatus(subscriptionId, status) {
  const res = await apiClient.patch(
    `/platform/subscriptions/${encodeURIComponent(String(subscriptionId || '').trim())}/status`,
    { status }
  );
  return res?.data?.subscription || null;
}

// ─── PLATFORM & DIRECTORY USERS ───────────────────────────────────────────────

export async function getPlatformUsers({ role, status, search, page, limit } = {}) {
  const qs = buildQuery({ role, status, search, page, limit });
  const res = await apiClient.get(`/platform/users${qs}`);
  return {
    users: res?.data?.users || [],
    pagination: res?.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 },
  };
}

export async function getPlatformUserDetails(userId) {
  const res = await apiClient.get(
    `/platform/users/${encodeURIComponent(String(userId || '').trim())}`
  );
  return res?.data?.user || null;
}

export async function invitePlatformUser({ name, email, role = 'support_admin' } = {}) {
  const res = await apiClient.post('/platform/users/invitations', { name, email, role });
  return res?.data || null;
}

export async function updatePlatformUserStatus(userId, status) {
  const res = await apiClient.patch(
    `/platform/users/${encodeURIComponent(String(userId || '').trim())}/status`,
    { status }
  );
  return res?.data?.user || null;
}

// ─── REVENUE & PAYMENTS (super_admin ONLY) ────────────────────────────────────

export async function getPlatformRevenueOverview({ startDate, endDate, groupBy } = {}) {
  const qs = buildQuery({ startDate, endDate, groupBy });
  const res = await apiClient.get(`/platform/revenue/overview${qs}`);
  return res?.data || null;
}

export async function getPlatformRevenueByCafe({ startDate, endDate, page, limit } = {}) {
  const qs = buildQuery({ startDate, endDate, page, limit });
  const res = await apiClient.get(`/platform/revenue/by-cafe${qs}`);
  return {
    cafes: res?.data?.cafes || [],
    pagination: res?.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 },
  };
}

export async function getPlatformPayments({ startDate, endDate, cafeId, status, page, limit } = {}) {
  const qs = buildQuery({ startDate, endDate, cafeId, status, page, limit });
  const res = await apiClient.get(`/platform/revenue/payments${qs}`);
  return {
    payments: res?.data?.payments || [],
    pagination: res?.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 },
  };
}

// ─── AUDIT LOGS ───────────────────────────────────────────────────────────────

export async function getPlatformAuditLogs({
  startDate,
  endDate,
  action,
  cafeId,
  userId,
  page,
  limit,
} = {}) {
  const qs = buildQuery({ startDate, endDate, action, cafeId, userId, page, limit });
  const res = await apiClient.get(`/platform/audit-logs${qs}`);
  return {
    logs: res?.data?.logs || [],
    pagination: res?.data?.pagination || { page: 1, limit: 20, total: 0, totalPages: 1 },
  };
}

export async function getPlatformAuditLogDetails(eventId) {
  const res = await apiClient.get(
    `/platform/audit-logs/${encodeURIComponent(String(eventId || '').trim())}`
  );
  return res?.data?.log || null;
}

// ─── SUBSCRIPTION MANAGEMENT ──────────────────────────────────────────────────

const EMPTY_PAGE = { page: 1, limit: 20, total: 0, totalPages: 1 };

export async function searchPlatformSubscriptions(filters = {}) {
  const res = await apiClient.get(`/platform/subscriptions${buildQuery(filters)}`);
  return { subscriptions: res?.data?.subscriptions || [], pagination: res?.data?.pagination || EMPTY_PAGE };
}

export async function getSubscriptionsOverview() {
  const res = await apiClient.get('/platform/subscriptions/overview');
  return res?.data || null;
}

export async function getSubscriptionPayments(filters = {}) {
  const res = await apiClient.get(`/platform/subscriptions/payments${buildQuery(filters)}`);
  return { payments: res?.data?.payments || [], pagination: res?.data?.pagination || EMPTY_PAGE };
}

export async function getSubscriptionAuditLogs(filters = {}) {
  const res = await apiClient.get(`/platform/subscriptions/audit-logs${buildQuery(filters)}`);
  return { logs: res?.data?.logs || [], pagination: res?.data?.pagination || EMPTY_PAGE };
}

export async function getBillingSettings() {
  const res = await apiClient.get('/platform/subscriptions/settings');
  return res?.data || null;
}

export async function updateBillingSettings(payload) {
  const res = await apiClient.patch('/platform/subscriptions/settings', payload);
  return res?.data || null;
}

/** action: extend | activate | change-plan | cancel | suspend | reactivate | complimentary */
export async function runSubscriptionAction(subscriptionId, action, payload) {
  const res = await apiClient.post(
    `/platform/subscriptions/${encodeURIComponent(String(subscriptionId))}/${action}`,
    payload
  );
  return res?.data?.subscription || null;
}

export async function deletePlatformSubscriptionPlan(planId) {
  await apiClient.delete(`/platform/subscription-plans/${encodeURIComponent(String(planId))}`);
}
