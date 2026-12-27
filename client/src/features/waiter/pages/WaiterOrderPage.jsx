import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ChevronLeft } from 'lucide-react';
import ChangeOrderInstead from '../../../components/staff/ordering/ChangeOrderInstead.jsx';
import DishPicker, { NO_DISH_FILTER } from '../../../components/staff/ordering/DishPicker.jsx';
import OrderNotice from '../../../components/staff/ordering/OrderNotice.jsx';
import OrderReview from '../../../components/staff/ordering/OrderReview.jsx';
import PlacedOrderSummary from '../../../components/staff/ordering/PlacedOrderSummary.jsx';
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from '../../../components/staff/ordering/orderButtons.js';
import { useAuth } from '../../../context/AuthContext';
import { useOrderSending } from '../../../hooks/useOrderSending.js';
import { useStaffCart } from '../../../hooks/useStaffCart.js';
import { useStaffMenu } from '../../../hooks/useStaffMenu.js';
import * as waiterService from '../../../services/waiterService.js';
import { formatPaise } from '../../../utils/currency.js';
import BottomCartBar from '../../customer/components/BottomCartBar.jsx';

function OrderScreen({ tableId, userId }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { realtimeTick, menuTick, refreshWorkspace, watchOrder, rejectedOrders } = useOutletContext();

  const { menu, menuState, loadMenu, retryMenu } = useStaffMenu({
    fetchMenu: waiterService.getWaiterMenu,
    menuTick,
  });
  const [table, setTable] = useState(null); // { number, isClosing, bills }
  const [loadError, setLoadError] = useState('');
  const [billChoice, setBillChoice] = useState(() => searchParams.get('bill') || '');
  const [filter, setFilter] = useState(NO_DISH_FILTER);
  const [placed, setPlaced] = useState(null);

  const cart = useStaffCart({
    scopeKey: `${userId}::${tableId}`,
    menuItems: menu.items,
    taxRateBps: menu.taxRateBps,
  });
  const { pending } = cart;
  // The review has its own address, so the phone's Back button returns to the menu
  const isReview = Boolean(pending) || (searchParams.get('step') === 'review' && cart.lines.length > 0);

  const loadTable = useCallback(async () => {
    try {
      const data = await waiterService.getWaiterTableSession(tableId);
      const bills = (data.session?.billingParties || []).filter(
        (bill) => bill.id !== 'unassigned' && !bill.isPaidLocked
      );
      setTable({ number: data.table.number, isClosing: data.session?.status === 'closing', bills });
      setBillChoice((id) => (id === 'new' || bills.some((bill) => bill.id === id) ? id : ''));
      setLoadError('');
    } catch (err) {
      setLoadError(err?.message || 'Could not load this table.');
    }
  }, [tableId]);

  useEffect(() => {
    loadTable();
  }, [loadTable, realtimeTick]);

  // The kitchen may reject the order while its confirmation is still on screen
  useEffect(() => {
    setPlaced((order) =>
      order && rejectedOrders.some((r) => r.orderNumber === order.orderNumber)
        ? { ...order, status: 'rejected' }
        : order
    );
  }, [rejectedOrders]);

  const { send, isSending, isUncertain, isLocked, error, setError } = useOrderSending({
    cart,
    loadMenu,
    placeOrder: (order) => waiterService.placeWaiterOrder(tableId, order),
    onPlaced: (order) => {
      watchOrder(order.orderNumber);
      setPlaced(order);
      showStep('menu', { replace: true });
      refreshWorkspace();
    },
    onRefused: (err) => {
      if (['BILL_NOT_FOUND', 'BILLING_PARTY_PAID'].includes(err.data?.error?.code)) setBillChoice('');
      loadTable();
    },
  });

  const showStep = (step, { replace = false } = {}) => {
    setError('');
    setSearchParams(step === 'review' ? { step } : {}, { replace });
    window.scrollTo(0, 0);
  };

  const sendToKitchen = () =>
    send(
      billChoice === 'new'
        ? { newBill: { name: cart.customerName.trim() } }
        : billChoice
          ? { billingPartyId: billChoice }
          : {}
    );

  const orderMore = () => {
    setBillChoice(placed.billingPartyId || '');
    setPlaced(null);
    setFilter(NO_DISH_FILTER);
    loadTable();
  };

  const bills = table?.bills || [];
  const mustPickBill = bills.length > 0 && !billChoice;
  const hasSoldOut = cart.lines.some((line) => !line.isAvailable);
  const canSend = Boolean(table) && !table.isClosing && !mustPickBill && !hasSoldOut;

  return (
    <>
      <header className="sticky top-0 z-20 w-full bg-primary px-4 py-3 flex items-center gap-2 shrink-0">
        <button
          type="button"
          disabled={isSending}
          onClick={() => (isReview && !pending ? showStep('menu', { replace: true }) : navigate('/waiter/tables'))}
          aria-label={isReview && !pending ? 'Back to the menu' : 'Back to tables'}
          className="p-2 rounded-full text-surface disabled:opacity-50 hover:bg-surface/10 focus:outline-none focus-visible:ring-2 focus-visible:ring-surface"
        >
          <ChevronLeft className="w-5 h-5" aria-hidden="true" />
        </button>
        <div className="min-w-0">
          <h1 className="font-heading font-bold text-[20px] leading-[26px] text-surface">
            {table ? `Table ${table.number}` : 'New order'}
          </h1>
          <p className="font-sans text-[12px] leading-[17px] text-secondary">
            {placed ? `Order #${placed.orderNumber}` : isReview ? 'Check the order' : 'Take an order'}
          </p>
        </div>
      </header>

      <main className="flex-1 px-5 py-4 flex flex-col gap-4">
        {loadError && (
          <OrderNotice tone="danger">
            {loadError}{' '}
            <button type="button" onClick={loadTable} className="font-semibold underline">
              Try again
            </button>
          </OrderNotice>
        )}
        {table?.isClosing && !placed && (
          <OrderNotice>New orders are paused at this table. Allow them again under Table orders.</OrderNotice>
        )}
        {cart.menuNotice && !isLocked && !placed && <OrderNotice>{cart.menuNotice}.</OrderNotice>}

        {placed ? (
          <section aria-label="Your order" className="w-full bg-surface rounded-lg p-5 flex flex-col gap-4">
            <div className="flex flex-col items-center text-center gap-1">
              {placed.status === 'rejected' ? (
                <AlertCircle className="w-10 h-10 text-danger" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-10 h-10 text-success" aria-hidden="true" />
              )}
              <h2 className="font-heading font-bold text-[22px] leading-[30px] text-text">
                {placed.status === 'rejected'
                  ? `The kitchen rejected order #${placed.orderNumber}`
                  : `Order #${placed.orderNumber} is with the kitchen`}
              </h2>
              <p className="font-sans text-[14px] leading-[20px] text-muted">
                Table {placed.tableNumber} · {placed.billingPartyLabel}
              </p>
            </div>
            <PlacedOrderSummary order={placed} />
            <Link to="/waiter/tables" className={PRIMARY_BUTTON}>
              Back to tables
            </Link>
            <button type="button" onClick={orderMore} className={SECONDARY_BUTTON}>
              Order more
            </button>
          </section>
        ) : isReview ? (
          <>
            <OrderReview
              cart={cart}
              taxRateBps={menu.taxRateBps}
              bills={pending ? [] : bills}
              billChoice={billChoice}
              onPickBill={setBillChoice}
              locked={isLocked}
            />
            {isUncertain && (
              <OrderNotice tone="danger">
                <p className="font-semibold">We don’t know yet whether this order reached the kitchen.</p>
                <p>Send it again when you are connected. It will not be placed twice.</p>
              </OrderNotice>
            )}
            {error && <OrderNotice tone="danger">{error}</OrderNotice>}
            <button type="button" disabled={isSending || (!pending && !canSend)} onClick={sendToKitchen} className={PRIMARY_BUTTON}>
              {isSending
                ? 'Sending…'
                : isUncertain
                  ? 'Send again'
                  : mustPickBill
                    ? 'Choose a bill first'
                    : `Send to kitchen · ${formatPaise(cart.totals.totalPaise)}`}
            </button>
            {isUncertain && (
              <ChangeOrderInstead
                warning="The kitchen may already have this order. Look under Table orders first: if it is there, sending a changed order makes a second one."
                onConfirm={() => {
                  cart.update({ pending: null });
                  showStep('review', { replace: true });
                }}
              />
            )}
          </>
        ) : (
          <DishPicker
            menu={menu}
            menuState={menuState}
            onRetry={retryMenu}
            cart={cart}
            filter={filter}
            onFilter={setFilter}
            layoutGroup="waiter-cats"
          />
        )}
      </main>

      {!placed && !isReview && (
        <BottomCartBar
          totalItems={cart.totals.totalItems}
          totalPaise={cart.totals.totalPaise}
          onOpenCart={() => showStep('review')}
        />
      )}
    </>
  );
}

/** Taking an order at one table. Another table or waiter gets a cart of their own. */
export default function WaiterOrderPage() {
  const { tableId } = useParams();
  const { user } = useAuth();
  const userId = String(user?.id || user?._id || '');
  return <OrderScreen key={`${userId}:${tableId}`} tableId={tableId} userId={userId} />;
}
