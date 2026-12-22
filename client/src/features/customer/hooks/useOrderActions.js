import { useState } from 'react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import * as customerService from '../../../services/customerService.js';
import { useCustomerCart } from '../data/CustomerCartContext';

/** What a customer can still do with an order they have placed. */
export function useOrderActions(orderSession) {
  const { updateActiveOrderSnapshot, menuItems } = useCustomerSession();
  const { addItem } = useCustomerCart();
  const [busyAction, setBusyAction] = useState('');
  const [actionError, setActionError] = useState('');

  const run = async (name, request) => {
    if (!orderSession || busyAction) return null;
    setBusyAction(name);
    setActionError('');
    try {
      const result = await request(orderSession);
      if (result?.order) updateActiveOrderSnapshot(result.order);
      return result;
    } catch (err) {
      setActionError(err?.message || 'Something went wrong. Please try again.');
      return null;
    } finally {
      setBusyAction('');
    }
  };

  const cancelOrder = () => run('cancel', customerService.cancelPublicOrder);

  /** Cancels and puts the same dishes back in the cart, so the order can be changed. */
  const editOrder = async () => {
    const items = orderSession?.order?.items || [];
    const result = await run('edit', customerService.cancelPublicOrder);
    if (!result) return null;
    for (const item of items) {
      const menuItem = menuItems.find((m) => m.id === item.menuItemId);
      if (menuItem) {
        addItem(menuItem, {
          quantity: item.quantity,
          selectedAddOns: (item.selectedAddOns || []).map((a) => a.id),
          specialInstructions: item.specialInstructions,
        });
      }
    }
    return result;
  };

  return {
    busyAction,
    actionError,
    cancelOrder,
    editOrder,
    switchToCounter: () => run('counter', customerService.switchOrderToCounter),
    refreshPayment: () => run('refresh', customerService.refreshOrderPayment),
  };
}
