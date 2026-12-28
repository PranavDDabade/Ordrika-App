import { formatPaise } from './currency.js';

const LEVEL_RANK = { off: 0, basic: 1, on: 2, advanced: 2 };

/** Display helper only: the server checks plan features again on every request. */
export function hasFeature(access, key, level = 'basic') {
  const current = access?.entitlements?.find((e) => e.key === key)?.level || 'off';
  return current !== 'off' && (LEVEL_RANK[current] || 0) >= (LEVEL_RANK[level] || 1);
}

/** ₹499 for whole rupees, ₹499.50 otherwise. */
export function formatPlanPrice(paise) {
  return formatPaise(paise).replace(/\.00$/, '');
}

export function formatDate(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function formatDateTime(iso) {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return '—';
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatCycle(cycle) {
  if (cycle === 'monthly') return 'Monthly';
  if (cycle === 'yearly') return 'Yearly';
  return '—';
}

export function pluralDays(days) {
  return `${days} day${days === 1 ? '' : 's'}`;
}

/** Reminder text for the last days of a trial, a paid period or a cancelled subscription. */
export function endingMessage(access) {
  if (access?.accessLevel === 'grace') {
    const left = access.graceDaysRemaining <= 1 ? 'less than 1 day' : pluralDays(access.graceDaysRemaining);
    return `${access.planName === 'Free trial' ? 'Your free trial' : 'Your subscription'} has ended. Everything keeps working for ${left}.`;
  }
  if (!access?.hasAccess) return '';
  const days = access.daysRemaining;
  const when = days <= 1 ? 'within 1 day' : `in ${pluralDays(days)}`;
  if (access.isTrial) return `Your free trial expires ${when}.`;
  if (access.statusCode === 'CANCELLED') return `Your cancelled subscription ends ${when}.`;
  return `Your subscription expires ${when}.`;
}

const PAYMENT_LABELS = {
  created: 'Not completed',
  pending: 'Confirming',
  captured: 'Paid',
  failed: 'Failed',
  cancelled: 'Cancelled',
  refunded: 'Refunded',
  complimentary: 'Complimentary',
};

export function formatPaymentStatus(status) {
  return PAYMENT_LABELS[status] || '—';
}
