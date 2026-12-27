import { useState } from 'react';
import { Printer } from 'lucide-react';
import { getAdminOrderDetails } from '../../services/adminService.js';
import { canPrintOrderBill, printReceipt } from '../../utils/receipt.js';

/** Prints the bill of a takeaway or counter order, as it stands now. Shows nothing for other orders. */
export default function PrintBillButton({ order, className }) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState('');
  if (!canPrintOrderBill(order)) return null;

  const print = async () => {
    setIsLoading(true);
    setError('');
    try {
      printReceipt(await getAdminOrderDetails(order.orderNumber));
    } catch (err) {
      setError(`Could not print the bill. ${err.message}`);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        disabled={isLoading}
        onClick={print}
        aria-label={`Print bill for order ${order.orderNumber}`}
        className={className}
      >
        <span className="inline-flex items-center justify-center gap-2">
          <Printer className="w-4 h-4" aria-hidden="true" />
          {isLoading ? 'Preparing…' : 'Print bill'}
        </span>
      </button>
      {error && (
        <p role="alert" className="w-full font-sans text-[12px] leading-[17px] text-danger">
          {error}
        </p>
      )}
    </>
  );
}
