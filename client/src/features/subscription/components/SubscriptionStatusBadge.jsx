const TONES = {
  Trial: 'bg-secondary text-primary',
  Active: 'bg-success/10 text-success',
  'Past due': 'bg-warning text-danger',
  'Grace period': 'bg-warning text-danger',
  Pending: 'bg-warning text-text',
  'Payment failed': 'bg-danger/10 text-danger',
  Cancelled: 'bg-background text-muted',
  Expired: 'bg-danger/10 text-danger',
  Suspended: 'bg-danger/10 text-danger',
};

export default function SubscriptionStatusBadge({ status }) {
  return (
    <span
      className={`inline-block px-2.5 py-1 rounded-sm font-sans font-semibold text-[12px] leading-[16px] whitespace-nowrap ${
        TONES[status] || 'bg-background text-text'
      }`}
    >
      {status || 'Unknown'}
    </span>
  );
}
