import { apiClient } from './apiClient.js';

export async function getSubscriptionPlans() {
  const res = await apiClient.get('/subscriptions/plans');
  return res?.data?.plans || [];
}

export async function getSubscriptionAccess() {
  const res = await apiClient.get('/subscriptions/access');
  return res?.data || null;
}

export async function getMySubscription() {
  const res = await apiClient.get('/subscriptions/my-subscription');
  return res?.data?.subscription || null;
}

export async function getPaymentHistory({ page = 1, limit = 10 } = {}) {
  const res = await apiClient.get(`/subscriptions/payment-history?page=${page}&limit=${limit}`);
  return {
    payments: res?.data?.payments || [],
    pagination: res?.data?.pagination || { page: 1, limit, total: 0, totalPages: 1 },
  };
}

export async function getSubscriptionNotifications() {
  const res = await apiClient.get('/subscriptions/notifications');
  return res?.data || { unreadCount: 0, notifications: [] };
}

export async function markSubscriptionNotificationsRead() {
  const res = await apiClient.patch('/subscriptions/notifications/read', {});
  return res?.data || { unreadCount: 0, notifications: [] };
}

/** Price and dates for a purchase, worked out by the server. */
export async function getSubscriptionQuote({ planId, billingCycle }) {
  const params = new URLSearchParams({ planId, billingCycle });
  const res = await apiClient.get(`/subscriptions/quote?${params}`);
  return res?.data?.quote || null;
}

/** Only the plan and cycle are sent: the server decides the amount. */
export async function createSubscriptionOrder({ planId, billingCycle }) {
  const res = await apiClient.post('/subscriptions/create-order', { planId, billingCycle });
  return res?.data?.checkout || null;
}

export async function verifySubscriptionPayment({
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature,
}) {
  const res = await apiClient.post('/subscriptions/verify-payment', {
    razorpay_order_id,
    razorpay_payment_id,
    razorpay_signature,
  });
  return res?.data || null;
}

/** Tells the server that checkout failed or was closed. It can never report a success. */
export async function reportPaymentOutcome({ razorpayOrderId, outcome, description }) {
  const res = await apiClient.post('/subscriptions/payment-outcome', {
    razorpay_order_id: razorpayOrderId,
    outcome,
    description,
  });
  return res?.data || null;
}

export async function cancelMySubscription({ reason } = {}) {
  const res = await apiClient.post('/subscriptions/cancel', { reason });
  return res?.data?.subscription || null;
}
