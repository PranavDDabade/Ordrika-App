import { formatPaise } from '../../../utils/currency';
import { formatCycle, formatDate, formatDateTime, formatPaymentStatus } from '../../../utils/subscriptionFormat';

const STATUS_COLOR = { captured: 'text-success', failed: 'text-danger', refunded: 'text-danger', pending: 'text-primary' };

/** Subscription payments for one cafe, or for every cafe when showCafe is set. */
export default function PaymentHistoryTable({
  payments,
  isLoading = false,
  showCafe = false,
  emptyMessage = 'No payments yet.',
}) {
  const columns = [
    'Date',
    ...(showCafe ? ['Cafe'] : []),
    'Plan',
    'Amount',
    'Status',
    'Period',
    'Payment reference',
  ];
  if (isLoading) {
    return (
      <p role="status" className="p-8 text-center font-sans text-[14px] text-muted">
        Loading payments…
      </p>
    );
  }
  if (payments.length === 0) {
    return <p className="p-8 text-center font-sans text-[14px] text-muted">{emptyMessage}</p>;
  }
  return (
    <div className="w-full overflow-x-auto" tabIndex={0} role="region" aria-label="Payments table">
      <table className="w-full min-w-[760px] text-left font-sans text-[13px] leading-[20px] text-text">
        <thead className="bg-background text-[12px] text-muted">
          <tr>
            {columns.map((c) => (
              <th key={c} scope="col" className="px-4 py-3 font-normal whitespace-nowrap">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {payments.map((p) => (
            <tr key={p.id} className="border-b border-border last:border-b-0 align-top">
              <td className="px-4 py-3 whitespace-nowrap">{formatDateTime(p.paidAt || p.createdAt)}</td>
              {showCafe && (
                <td className="px-4 py-3">
                  {p.cafeName}
                  <span className="block text-[12px] text-muted">{p.ownerEmail}</span>
                </td>
              )}
              <td className="px-4 py-3">
                {p.planName}
                <span className="block text-[12px] text-muted">{formatCycle(p.billingCycle)}</span>
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                {formatPaise(p.amountPaise)}
                {p.refundedAmountPaise > 0 && (
                  <span className="block text-[12px] text-muted">{formatPaise(p.refundedAmountPaise)} refunded</span>
                )}
              </td>
              <td className="px-4 py-3">
                <span className={`font-semibold ${STATUS_COLOR[p.status] || 'text-muted'}`}>
                  {formatPaymentStatus(p.status)}
                </span>
                {p.status === 'failed' && p.failureDescription && (
                  <span className="block max-w-[200px] text-[12px] text-muted">{p.failureDescription}</span>
                )}
              </td>
              <td className="px-4 py-3 whitespace-nowrap">
                {['captured', 'refunded'].includes(p.status) && p.periodStart
                  ? `${formatDate(p.periodStart)} to ${formatDate(p.periodEnd)}`
                  : '—'}
              </td>
              <td className="px-4 py-3 font-mono text-[12px] break-all">{p.razorpayPaymentId || p.razorpayOrderId || '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
