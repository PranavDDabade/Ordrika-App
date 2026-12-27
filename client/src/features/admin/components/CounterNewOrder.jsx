import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import { AlertCircle, CheckCircle2, ChevronLeft } from 'lucide-react';
import PaymentMethodButtons, { PAYMENT_METHOD_NAMES } from '../../../components/staff/PaymentMethodButtons.jsx';
import PrintBillButton from '../../../components/staff/PrintBillButton.jsx';
import ChangeOrderInstead from '../../../components/staff/ordering/ChangeOrderInstead.jsx';
import DishPicker, { NO_DISH_FILTER } from '../../../components/staff/ordering/DishPicker.jsx';
import OrderNotice from '../../../components/staff/ordering/OrderNotice.jsx';
import OrderReview from '../../../components/staff/ordering/OrderReview.jsx';
import PlacedOrderSummary, { OrderTotals } from '../../../components/staff/ordering/PlacedOrderSummary.jsx';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../../../components/staff/ordering/orderButtons.js';
import Modal from '../../../components/ui/Modal.jsx';
import { cartItemsBody, useOrderSending } from '../../../hooks/useOrderSending.js';
import { useStaffCart } from '../../../hooks/useStaffCart.js';
import { useStaffMenu } from '../../../hooks/useStaffMenu.js';
import { getCounterMenu, getCounterTotal, placeCounterOrder } from '../../../services/adminService.js';
import { formatPaise } from '../../../utils/currency.js';
import { ORDER_TYPE_NAMES } from '../../../utils/orderDisplay.js';
import BottomCartBar from '../../customer/components/BottomCartBar.jsx';

function placedHeadline(order) {
  if (order.status === 'rejected') return `The kitchen rejected order #${order.orderNumber}`;
  if (order.status === 'completed') return `Order #${order.orderNumber} is paid and handed over`;
  return `Order #${order.orderNumber} is with the kitchen`;
}

function PlacedOrder({ order, onNewOrder, onShowOpen }) {
  const payment = order.counterPayments?.find((entry) => entry.kind !== 'refund');
  const isRejected = order.status === 'rejected';
  const name = order.customerDetails?.name;
  return (
    <section aria-label="Order placed" className="w-full bg-surface rounded-lg p-5 flex flex-col gap-4">
      <div className="flex flex-col items-center text-center gap-1">
        {isRejected ? (
          <AlertCircle className="w-10 h-10 text-danger" aria-hidden="true" />
        ) : (
          <CheckCircle2 className="w-10 h-10 text-success" aria-hidden="true" />
        )}
        <h2 className="font-heading font-bold text-[20px] leading-[28px] text-text">{placedHeadline(order)}</h2>
        <p className="font-sans text-[14px] leading-[20px] text-muted">
          {ORDER_TYPE_NAMES[order.orderType]}
          {name && name !== 'Guest' && ` · ${name}`}
        </p>
      </div>
      <PlacedOrderSummary order={order} />
      <p
        className={`rounded-md px-3 py-2.5 font-sans font-semibold text-[14px] text-center ${
          payment ? 'bg-background text-success' : 'bg-warning text-text'
        }`}
      >
        {payment
          ? `Paid · ${PAYMENT_METHOD_NAMES[payment.method] || payment.method}`
          : `Not paid yet · ${formatPaise(order.totalPaise)} to collect`}
      </p>
      <button type="button" onClick={onNewOrder} className={PRIMARY_BUTTON}>
        New order
      </button>
      <PrintBillButton order={order} className={SECONDARY_BUTTON} />
      {order.status !== 'completed' && (
        <button type="button" onClick={onShowOpen} className={SECONDARY_BUTTON}>
          See open orders
        </button>
      )}
    </section>
  );
}

/**
 * Taking an order without a table: the menu with the order beside it, or one after the other on a
 * phone. The cart also keeps `orderType` and `handedOver`, so a refresh loses neither.
 */
export default function CounterNewOrder({ userId, menuTick, rejectedNumbers, onPlaced, onShowOpen }) {
  const [searchParams, setSearchParams] = useSearchParams();
  const [filter, setFilter] = useState(NO_DISH_FILTER);
  const [placed, setPlaced] = useState(null);
  const [isPricing, setIsPricing] = useState(false);
  const [quote, setQuote] = useState(null); // the total to collect, while the payment dialog is open

  const { menu, menuState, loadMenu, retryMenu } = useStaffMenu({ fetchMenu: getCounterMenu, menuTick });
  const cart = useStaffCart({
    scopeKey: `${userId}::counter`,
    menuItems: menu.items,
    taxRateBps: menu.taxRateBps,
  });
  const { pending } = cart;
  const orderType = cart.orderType || 'takeaway';
  const handedOver = cart.handedOver === true;
  const hasDishes = cart.entries.length > 0;

  const { send, checkMenu, isSending, isUncertain, isLocked, error, setError } = useOrderSending({
    cart,
    loadMenu,
    placeOrder: placeCounterOrder,
    onPlaced: (order) => {
      setPlaced(order);
      showStep('menu', { replace: true });
      onPlaced();
      loadMenu().catch(() => {}); // what is left of each dish
    },
  });

  const showStep = (step, { replace = false } = {}) => {
    setSearchParams(step === 'review' ? { step } : {}, { replace });
    window.scrollTo(0, 0);
  };

  // The next customer's first dish puts the confirmation away
  useEffect(() => {
    if (hasDishes) setPlaced(null);
  }, [hasDishes]);

  const place = async (payment = {}) => {
    await send({ orderType, ...payment });
    setQuote(null);
  };

  const takePayment = async () => {
    if (isPricing) return;
    setIsPricing(true);
    setError('');
    try {
      if (await checkMenu()) setQuote(await getCounterTotal(cartItemsBody(cart)));
    } catch (err) {
      setError(`Could not check the total. ${err.message}`);
    } finally {
      setIsPricing(false);
    }
  };

  const hasSoldOut = cart.lines.some((line) => !line.isAvailable);
  const isBusy = isSending || isPricing;
  // On a phone only one of the two columns shows; the order has its own address for the Back button
  const showsOrder = Boolean(pending) || Boolean(placed) || (searchParams.get('step') === 'review' && hasDishes);
  const paid = pending?.body?.paymentCollected ? pending.body : null;

  return (
    <div className="w-full grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_minmax(320px,380px)] gap-6 items-start">
      <div className={`${showsOrder ? 'hidden md:flex' : 'flex'} min-w-0 overflow-x-clip flex-col gap-4 pb-24 md:pb-0`}>
        <DishPicker
          menu={menu}
          menuState={menuState}
          onRetry={retryMenu}
          cart={cart}
          filter={filter}
          onFilter={setFilter}
          layoutGroup="counter-cats"
          listClassName="grid grid-cols-1 xl:grid-cols-2 gap-2"
        />
      </div>

      <div
        className={`${showsOrder ? 'flex' : 'hidden md:flex'} min-w-0 flex-col gap-4 md:sticky md:top-4 md:max-h-[max(26rem,calc(100dvh-17rem))]`}
      >
        {placed && !pending ? (
          <PlacedOrder
            order={rejectedNumbers.includes(placed.orderNumber) ? { ...placed, status: 'rejected' } : placed}
            onNewOrder={() => {
              setPlaced(null);
              setFilter(NO_DISH_FILTER);
            }}
            onShowOpen={onShowOpen}
          />
        ) : !hasDishes && !pending ? (
          <>
            {error && <OrderNotice tone="danger">{error}</OrderNotice>}
            <p className="w-full bg-surface rounded-lg px-5 py-10 text-center font-sans text-[14px] text-muted">
              Add dishes to start an order.
            </p>
          </>
        ) : (
          <>
            {/* Beside the menu only this part scrolls, so the buttons below always stay in view */}
            <div className="flex flex-col gap-4 md:min-h-0 md:overflow-y-auto md:rounded-lg">
              {!pending && (
                <button
                  type="button"
                  onClick={() => showStep('menu', { replace: true })}
                  className="md:hidden self-start inline-flex items-center gap-1 rounded-sm py-1 pr-2 font-sans font-semibold text-[14px] text-primary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  <ChevronLeft className="w-4 h-4" aria-hidden="true" />
                  Add more dishes
                </button>
              )}
              {cart.menuNotice && !isLocked && <OrderNotice>{cart.menuNotice}.</OrderNotice>}

              <section aria-label="Kind of order" className="w-full bg-surface rounded-lg p-4 flex flex-col gap-3">
                <div role="group" aria-label="Kind of order" className="grid grid-cols-2 gap-2">
                  {Object.entries(ORDER_TYPE_NAMES).map(([type, name]) => (
                    <button
                      key={type}
                      type="button"
                      disabled={isLocked}
                      aria-pressed={orderType === type}
                      onClick={() => cart.update({ orderType: type })}
                      className={`rounded-md border px-3 py-3 font-sans font-semibold text-[14px] disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                        orderType === type
                          ? 'border-primary bg-primary text-surface'
                          : 'border-border bg-background text-text'
                      }`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
                <label className="flex items-start gap-3 rounded-md bg-background px-3 py-3 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={handedOver}
                    disabled={isLocked}
                    onChange={(e) => cart.update({ handedOver: e.target.checked })}
                    className="w-5 h-5 accent-primary shrink-0"
                  />
                  <span className="flex flex-col">
                    <span className="font-sans font-semibold text-[14px] leading-[20px] text-text">Hand over now</span>
                    <span className="font-sans text-[12px] leading-[17px] text-muted">
                      Nothing to cook: the kitchen does not get this order.
                    </span>
                  </span>
                </label>
              </section>

              <OrderReview
                cart={cart}
                taxRateBps={menu.taxRateBps}
                locked={isLocked}
                couponHint="The coupon is checked and taken off before you take the payment."
              />
            </div>

            {isUncertain && (
              <OrderNotice tone="danger">
                <p className="font-semibold">We don’t know yet whether this order was placed.</p>
                <p>
                  {paid &&
                    `It says ${formatPaise(paid.amountPaise)} was paid (${PAYMENT_METHOD_NAMES[paid.paymentMethod]}). Don’t take the money again. `}
                  Send it again when you are connected. It will not be placed twice.
                </p>
              </OrderNotice>
            )}
            {error && <OrderNotice tone="danger">{error}</OrderNotice>}

            {pending ? (
              <button type="button" disabled={isSending} onClick={() => send()} className={PRIMARY_BUTTON}>
                {isSending ? 'Sending…' : 'Send again'}
              </button>
            ) : (
              <div className="flex flex-col gap-3">
                <button
                  type="button"
                  disabled={isBusy || hasSoldOut}
                  onClick={takePayment}
                  className={PRIMARY_BUTTON}
                >
                  {isPricing
                    ? 'Checking the total…'
                    : `Take payment${cart.couponCode.trim() ? '' : ` · ${formatPaise(cart.totals.totalPaise)}`}`}
                </button>
                {!handedOver && (
                  <button
                    type="button"
                    disabled={isBusy || hasSoldOut}
                    onClick={() => place()}
                    className={SECONDARY_BUTTON}
                  >
                    {isSending ? 'Sending…' : 'Pay later, send to kitchen'}
                  </button>
                )}
              </div>
            )}
            {isUncertain && (
              <ChangeOrderInstead
                warning="This order may already be placed. Look under Open orders first, and in Live orders if it was handed over at once. If it is there, sending a changed order makes a second one."
                onConfirm={() => {
                  cart.update({ pending: null });
                  showStep('review', { replace: true });
                }}
              />
            )}
          </>
        )}
      </div>

      {!showsOrder && (
        <div className="md:hidden fixed inset-x-0 bottom-0 z-30 pb-3 pointer-events-none">
          <BottomCartBar
            totalItems={cart.totals.totalItems}
            totalPaise={cart.totals.totalPaise}
            onOpenCart={() => showStep('review')}
          />
        </div>
      )}

      <AnimatePresence>
        {quote && (
          <Modal title="Take payment" onClose={() => !isSending && setQuote(null)}>
            <OrderTotals {...quote} />
            <PaymentMethodButtons
              label={
                isSending
                  ? 'Placing the order…'
                  : `Collect ${formatPaise(quote.totalPaise)}, then tap how it was paid. This places the order.`
              }
              disabled={isSending}
              onPick={(paymentMethod) =>
                place({
                  paymentCollected: true,
                  paymentMethod,
                  amountPaise: quote.totalPaise,
                  ...(handedOver ? { handedOver: true } : {}),
                })
              }
            />
          </Modal>
        )}
      </AnimatePresence>
    </div>
  );
}
