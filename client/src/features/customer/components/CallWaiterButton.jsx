import { BellRing } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';

const LABELS = {
  idle: 'Call a waiter',
  submitting: 'Calling waiter…',
  pending: 'Waiter requested',
  acknowledged: 'Waiter on the way',
};

export default function CallWaiterButton({ compact = false }) {
  const { cafe, assistance, callWaiter } = useCustomerSession();
  if (cafe?.tableService === false || cafe?.orderingPreferences?.tableService === false) {
    return null;
  }

  return (
    <div className={compact ? 'flex flex-col items-start gap-1' : 'w-full flex flex-col gap-2'}>
      <button
        type="button"
        disabled={['submitting', 'pending'].includes(assistance.status)}
        onClick={callWaiter}
        className={`inline-flex items-center justify-center gap-2 rounded-md font-sans font-semibold disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
          compact
            ? 'bg-surface text-primary px-4 py-2.5 text-[13px] leading-[18px]'
            : 'w-full bg-primary text-surface px-5 py-3 text-[14px] leading-[20px]'
        }`}
      >
        <BellRing className="w-4 h-4" aria-hidden="true" />
        <span>{LABELS[assistance.status]}</span>
      </button>
      {assistance.message && (
        <p role="status" className="font-sans text-[12px] leading-[18px] text-muted">
          {assistance.message}
        </p>
      )}
    </div>
  );
}
