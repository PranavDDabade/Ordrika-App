import { useRef, useState } from 'react';
import { checkCartBeforeOrder } from '../utils/cartLines.js';
import { createOrderKey } from './useStaffCart.js';

/** True when the server may have done what was asked although this device got no clear answer. */
export function outcomeUnknown(err, wasUncertain = false) {
  if (err?.isNetworkError || !err?.status || err.status >= 500 || err.status === 408) return true;
  // Refused before the server looked for the first attempt
  return wasUncertain && [401, 402, 403, 429].includes(err.status);
}

/** What the server needs to price the cart. */
export function cartItemsBody(cart) {
  return {
    items: cart.entries.map(({ itemId, quantity, selectedAddOns, specialInstructions }) => ({
      menuItemId: itemId,
      quantity,
      selectedAddOns,
      specialInstructions,
    })),
    couponCode: cart.couponCode.trim(),
  };
}

/**
 * Sends a staff cart as one order, never two: the order and its key are saved in `cart.pending`
 * before the first attempt, and stay there until the server says what became of it. `send(extra)`
 * adds `extra` to a new order; an order whose outcome is unknown is always sent again unchanged.
 */
export function useOrderSending({ cart, loadMenu, placeOrder, onPlaced, onRefused }) {
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState('');
  const sendingRef = useRef(false);

  /** Compares the cart with the menu of this moment. False, with the reason shown, if it changed. */
  const checkMenu = async () => {
    let fresh;
    try {
      fresh = await loadMenu();
    } catch (err) {
      setError(`The order was not sent. ${err?.message || 'Please try again.'}`);
      return false;
    }
    const check = checkCartBeforeOrder(cart.entries, fresh.items);
    if (check.ok) return true;
    cart.update({ entries: check.entries });
    setError(`The menu changed, so the order was not sent. ${check.details}. Please check it with the guests.`);
    return false;
  };

  const send = async (extra = {}) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setIsSending(true);
    setError('');

    let order = cart.pending;
    try {
      if (!order) {
        if (!(await checkMenu())) return;
        order = {
          idempotencyKey: createOrderKey(),
          uncertain: false,
          body: {
            ...cartItemsBody(cart),
            noteText: cart.noteText.trim(),
            hasAllergy: cart.hasAllergy,
            customerName: cart.customerName.trim(),
            ...extra,
          },
        };
        // Saved first: after a refresh or a lost connection the same order is sent, not a second one
        cart.update({ pending: order });
      }

      const placed = await placeOrder(order);
      cart.clear();
      onPlaced(placed);
    } catch (err) {
      if (outcomeUnknown(err, order.uncertain)) {
        cart.update({ pending: { ...order, uncertain: true } });
        return;
      }
      cart.update({ pending: null });
      setError(
        `The order was not placed${order.body.paymentCollected ? ' and no payment was recorded' : ''}. ${err.message}`
      );
      onRefused?.(err);
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
  };

  return {
    send,
    checkMenu,
    isSending,
    isUncertain: Boolean(cart.pending?.uncertain) && !isSending,
    isLocked: isSending || Boolean(cart.pending),
    error,
    setError,
  };
}
