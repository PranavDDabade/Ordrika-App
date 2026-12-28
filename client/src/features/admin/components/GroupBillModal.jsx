import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Printer } from 'lucide-react';
import Modal from '../../../components/ui/Modal.jsx';
import PaymentMethodButtons from '../../../components/staff/PaymentMethodButtons.jsx';
import { getAdminGroupBill, markAdminBillingPartyPaid } from '../../../services/adminService.js';
import { outcomeUnknown } from '../../../hooks/useOrderSending.js';
import { formatPaise } from '../../../utils/currency.js';
import { combineBillItems, printGroupBill } from '../../../utils/receipt.js';

const BUTTON =
  'inline-flex items-center justify-center gap-2 rounded-md px-4 py-2.5 font-sans font-semibold text-[13px] disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

/** One bill for everything a group ordered (render inside <AnimatePresence>). */
export default function GroupBillModal({ partyId, refreshKey = 0, onClose, onPaid }) {
  const [bill, setBill] = useState(null);
  const [error, setError] = useState('');
  // Why a payment was not recorded. Unlike `error`, it stays when the bill refreshes
  const [paymentNotice, setPaymentNotice] = useState('');
  const [isChoosingMethod, setIsChoosingMethod] = useState(false);
  const [isPaying, setIsPaying] = useState(false);
  const latestLoad = useRef(0);

  const load = useCallback(async () => {
    const thisLoad = ++latestLoad.current;
    try {
      const fresh = await getAdminGroupBill(partyId);
      if (thisLoad !== latestLoad.current) return;
      setBill(fresh);
      setError('');
    } catch (err) {
      if (thisLoad === latestLoad.current) setError(err?.message || 'Could not load this bill.');
    }
  }, [partyId]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  const pay = async (method) => {
    setIsPaying(true);
    setPaymentNotice('');
    try {
      await markAdminBillingPartyPaid(bill.tableId, partyId, method, bill.outstandingPaise);
      onPaid?.();
    } catch (err) {
      setPaymentNotice(
        outcomeUnknown(err)
          ? 'No clear answer from the server, so this payment may already be recorded. Once you are connected, check the bill again before collecting anything.'
          : err?.message || 'This payment was not recorded.'
      );
    } finally {
      setIsChoosingMethod(false);
      await load();
      setIsPaying(false);
    }
  };

  const title = bill ? `Table ${bill.tableNumber} · ${bill.billingPartyName}` : 'Group bill';
  const items = bill ? combineBillItems(bill.orders) : [];

  return (
    <Modal title={title} onClose={onClose} maxWidth="max-w-[460px]">
      {paymentNotice && (
        <p role="alert" className="rounded-md bg-warning px-3 py-2.5 font-sans font-semibold text-[13px] leading-[19px] text-text">
          {paymentNotice}
        </p>
      )}
      {error && <p role="alert" className="font-sans text-[13px] text-danger">{error}</p>}
      {!bill && !error && <p className="font-sans text-[13px] text-muted">Loading…</p>}
      {bill && (
        <>
          <p className="font-sans text-[12px] leading-[18px] text-muted">
            {bill.orders.length === 0
              ? 'Nothing on this bill.'
              : `Combined bill for ${bill.orders.length === 1 ? 'order' : `${bill.orders.length} orders:`} ${bill.orders.map((o) => `#${o.orderNumber}`).join(', ')}`}
          </p>

          <ul className="bg-background rounded-md p-4 flex flex-col gap-2 font-sans text-[14px] leading-[22px] text-text empty:hidden">
            {items.map((item) => (
              <li key={item.key} className="flex flex-col">
                <div className="flex items-start justify-between gap-3">
                  <span>
                    {item.quantity} × {item.name}
                  </span>
                  <span className="text-muted tabular">{formatPaise(item.lineTotalPaise)}</span>
                </div>
                {item.selectedAddOns.length > 0 && (
                  <span className="text-[12px] leading-[18px] text-muted">
                    + {item.selectedAddOns.map((a) => a.label).join(', ')}
                  </span>
                )}
              </li>
            ))}
          </ul>

          <dl className="flex flex-col gap-1 pt-2 border-t border-border font-sans text-[13px]">
            {[
              ['Subtotal', formatPaise(bill.subtotalPaise)],
              ...(bill.discountPaise > 0 ? [['Discount', `−${formatPaise(bill.discountPaise)}`]] : []),
              ['Tax', formatPaise(bill.taxPaise)],
              ['Paid', formatPaise(bill.paidPaise)],
            ].map(([label, value]) => (
              <div key={label} className="flex items-center justify-between text-muted">
                <dt>{label}</dt>
                <dd className="tabular">{value}</dd>
              </div>
            ))}
            <div className="flex items-center justify-between pt-1 text-text">
              <dt className="font-semibold text-[14px]">Total</dt>
              <dd className="font-heading font-bold text-[18px] tabular">{formatPaise(bill.totalPaise)}</dd>
            </div>
            {bill.outstandingPaise > 0 && (
              <div className="flex items-center justify-between font-semibold text-danger">
                <dt>{bill.isOpen ? 'To collect' : 'Not paid'}</dt>
                <dd className="tabular">{formatPaise(bill.outstandingPaise)}</dd>
              </div>
            )}
          </dl>

          {isChoosingMethod && bill.outstandingPaise > 0 && (
            <PaymentMethodButtons
              label={`How did ${bill.billingPartyName} pay ${formatPaise(bill.outstandingPaise)}?`}
              disabled={isPaying}
              onPick={pay}
            />
          )}

          {bill.orders.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => printGroupBill(bill)}
                className={`${BUTTON} flex-1 border border-border bg-surface text-text hover:bg-background`}
              >
                <Printer className="w-4 h-4" aria-hidden="true" />
                Print bill
              </button>
              {bill.isOpen && bill.outstandingPaise > 0 && !isChoosingMethod && (
                <button
                  type="button"
                  disabled={isPaying}
                  onClick={() => setIsChoosingMethod(true)}
                  className={`${BUTTON} flex-1 bg-primary text-surface`}
                >
                  <Check className="w-4 h-4" aria-hidden="true" />
                  Mark {formatPaise(bill.outstandingPaise)} paid
                </button>
              )}
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
