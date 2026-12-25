import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import * as customerService from '../../../services/customerService.js';
import { cafeUpi } from '../utils/paymentOptions.js';
import UpiPayPanel from './UpiPayPanel.jsx';

/**
 * Pay-in-advance cafes with their own UPI ID: lets the guest pay this order by UPI and shows
 * whether the staff found the payment. Pay-at-end cafes take UPI on the table bill instead.
 */
export default function OrderUpiPayment({ orderSession }) {
  const { cafe, updateActiveOrderSnapshot } = useCustomerSession();
  const upi = cafeUpi(cafe);
  const order = orderSession?.order;
  if (!upi || !order || cafe?.orderingPreferences?.payBeforeCooking !== true) return null;
  if (order.paymentMethod !== 'pay_at_counter' || ['cancelled', 'rejected'].includes(order.status)) return null;

  const claim = order.upi || { status: 'none' };
  // Only for guests who picked "Pay by UPI"; a counter order is paid with the staff
  if (!claim.chosen && claim.status === 'none') return null;
  // Paid some other way (cash at the counter): nothing to show
  if (order.paymentStatus === 'Paid' && claim.status !== 'confirmed') return null;

  const submit = async (reference) => {
    const result = await customerService.claimOrderUpi({ ...orderSession, reference });
    if (result?.order) updateActiveOrderSnapshot(result.order);
  };

  return (
    <UpiPayPanel
      upi={upi}
      amountPaise={order.totalPaise}
      note={`${cafe?.name ? `${cafe.name} ` : ''}T${order.tableNumber} #${order.orderNumber}`}
      claim={claim}
      onSubmit={submit}
    />
  );
}
