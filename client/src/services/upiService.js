import { apiClient } from './apiClient.js';

/** Staff side of direct UPI payments. `area` is 'admin' or 'waiter' (waiters see their own tables). */
export async function listUpiPayments(area, { status = 'claimed', limit } = {}) {
  const sp = new URLSearchParams({ status });
  if (limit) sp.set('limit', String(limit));
  const res = await apiClient.get(`/${area}/upi-payments?${sp.toString()}`);
  return res?.data?.upiPayments || [];
}

export async function confirmUpiPayment(area, paymentId) {
  const res = await apiClient.post(`/${area}/upi-payments/${encodeURIComponent(paymentId)}/confirm`, {});
  return res?.data?.upiPayment || null;
}

export async function rejectUpiPayment(area, paymentId, reason) {
  const res = await apiClient.post(`/${area}/upi-payments/${encodeURIComponent(paymentId)}/reject`, {
    reason: reason || undefined,
  });
  return res?.data?.upiPayment || null;
}
