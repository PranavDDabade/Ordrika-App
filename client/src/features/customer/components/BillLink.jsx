import { Link } from 'react-router-dom';
import { ChevronRight, Receipt } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';

/** Whether this cafe lets guests order freely and settle one bill after the meal. */
export function useIsPayAfterMeal() {
  const { cafe } = useCustomerSession();
  return cafe?.orderingPreferences?.payBeforeCooking !== true;
}

/**
 * "View table bill" card for pay-after-meal cafes. Shown once this phone has placed an
 * order that goes on the bill (pay at counter, not cancelled or rejected).
 */
export default function BillLink({ className = '' }) {
  const { qrStatus, orderSessions } = useCustomerSession();
  const payAfterMeal = useIsPayAfterMeal();
  const t = useT();

  const hasBillOrder = orderSessions.some(
    (s) =>
      s.order?.paymentMethod === 'pay_at_counter' &&
      s.order?.paymentStatus === 'Pending' &&
      !['cancelled', 'rejected'].includes(s.order?.status)
  );
  if (!payAfterMeal || qrStatus !== 'valid' || !hasBillOrder) return null;

  return (
    <Link
      to="/customer/bill"
      className={`w-full rounded-lg bg-surface px-4 py-3 flex items-center gap-3 shadow-card transition-colors hover:bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
    >
      <span className="w-9 h-9 shrink-0 rounded-full bg-secondary text-primary flex items-center justify-center">
        <Receipt className="w-4 h-4" />
      </span>
      <span className="flex-1 min-w-0 flex flex-col">
        <span className="font-sans font-semibold text-[14px] leading-[20px] text-text">
          {t('billLink.title')}
        </span>
        <span className="font-sans text-[12px] leading-[17px] text-muted">
          {t('billLink.body')}
        </span>
      </span>
      <ChevronRight className="w-4 h-4 text-primary shrink-0" />
    </Link>
  );
}
