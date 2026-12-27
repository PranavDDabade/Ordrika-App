import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams, useSearchParams } from 'react-router-dom';
import { AlertCircle, CheckCircle2, ChevronLeft } from 'lucide-react';
import { useAuth } from '../../../context/AuthContext';
import { createOrderKey, useStaffCart } from '../../../hooks/useStaffCart.js';
import { normalizePublicMenuItem } from '../../../services/customerService.js';
import * as waiterService from '../../../services/waiterService.js';
import { checkCartBeforeOrder } from '../../../utils/cartLines.js';
import { formatPaise } from '../../../utils/currency.js';
import BottomCartBar from '../../customer/components/BottomCartBar.jsx';
import CategoryBadges from '../../customer/components/CategoryBadges.jsx';
import MenuSearch from '../../customer/components/MenuSearch.jsx';
import OrderDishSheet from '../components/OrderDishSheet.jsx';
import OrderMenuRow from '../components/OrderMenuRow.jsx';
import OrderReview from '../components/OrderReview.jsx';

const ALL = '__all__';
const POPULAR = '__popular__';
const EMPTY_MENU = { items: [], categories: [], taxRateBps: 0 };

const PRIMARY =
  'w-full min-h-[52px] inline-flex items-center justify-center rounded-full bg-primary text-surface px-5 py-3 font-sans font-semibold text-[15px] text-center disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2';
const SECONDARY =
  'w-full min-h-[48px] rounded-full bg-surface border border-border text-text px-5 py-3 font-sans font-semibold text-[14px] text-center disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

/** True when the server may have placed the order although this phone got no clear answer. */
function outcomeUnknown(err, wasUncertain) {
  if (err?.isNetworkError || !err?.status || err.status >= 500 || err.status === 408) return true;
  // Refused before the server looked for the first attempt
  return wasUncertain && [401, 402, 403, 429].includes(err.status);
}

function Notice({ tone = 'warning', children }) {
  return (
    <div
      role={tone === 'danger' ? 'alert' : 'status'}
      className="w-full rounded-md bg-warning px-3.5 py-3 flex items-start gap-2 font-sans text-[13px] leading-[19px] text-text"
    >
      <AlertCircle className={`w-4 h-4 mt-0.5 shrink-0 ${tone === 'danger' ? 'text-danger' : ''}`} aria-hidden="true" />
      <div className="min-w-0">{children}</div>
    </div>
  );
}

function OrderScreen({ tableId, userId }) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { realtimeTick, menuTick, refreshWorkspace, watchOrder, rejectedOrders } = useOutletContext();

  const [menu, setMenu] = useState(EMPTY_MENU);
  const [menuState, setMenuState] = useState('loading'); // 'loading' | 'ready' | 'error'
  const [table, setTable] = useState(null); // { number, isClosing, bills }
  const [loadError, setLoadError] = useState('');
  const [billChoice, setBillChoice] = useState(() => searchParams.get('bill') || '');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState(ALL);
  const [openItem, setOpenItem] = useState(null);
  const [isSending, setIsSending] = useState(false);
  const [confirmUnlock, setConfirmUnlock] = useState(false);
  const [error, setError] = useState('');
  const [placed, setPlaced] = useState(null);
  const sendingRef = useRef(false);

  const cart = useStaffCart({
    scopeKey: `${userId}::${tableId}`,
    menuItems: menu.items,
    taxRateBps: menu.taxRateBps,
  });
  const { pending } = cart;
  // The review has its own address, so the phone's Back button returns to the menu
  const isReview = Boolean(pending) || (searchParams.get('step') === 'review' && cart.lines.length > 0);

  const loadMenu = useCallback(async () => {
    const data = await waiterService.getWaiterMenu();
    const next = { ...data, items: data.items.map(normalizePublicMenuItem) };
    setMenu(next);
    setMenuState('ready');
    return next;
  }, []);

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
    loadMenu().catch(() => setMenuState((s) => (s === 'ready' ? s : 'error')));
  }, [loadMenu, menuTick]);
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

  const tabs = useMemo(
    () => [
      { id: ALL, name: 'All' },
      ...(menu.items.some((item) => item.isPopular) ? [{ id: POPULAR, name: 'Popular' }] : []),
      ...menu.categories.map(({ id, name }) => ({ id, name })),
    ],
    [menu]
  );
  const activeTab = tabs.some((tab) => tab.id === category) ? category : ALL;

  const visibleItems = useMemo(() => {
    const words = query.trim().toLowerCase();
    return menu.items.filter((item) => {
      if (words) return `${item.name} ${item.categoryName}`.toLowerCase().includes(words);
      if (activeTab === ALL) return true;
      return activeTab === POPULAR ? item.isPopular : item.categoryId === activeTab;
    });
  }, [menu.items, query, activeTab]);

  const plainQuantity = useMemo(
    () => Object.fromEntries(cart.entries.filter((e) => e.lineId === e.itemId).map((e) => [e.itemId, e.quantity])),
    [cart.entries]
  );

  const showStep = (step, { replace = false } = {}) => {
    setError('');
    setSearchParams(step === 'review' ? { step } : {}, { replace });
    window.scrollTo(0, 0);
  };

  const send = async () => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    setIsSending(true);
    setConfirmUnlock(false);
    setError('');

    let order = pending;
    try {
      if (!order) {
        let fresh;
        try {
          fresh = await loadMenu();
        } catch (err) {
          setError(`The order was not sent. ${err?.message || 'Please try again.'}`);
          return;
        }
        const check = checkCartBeforeOrder(cart.entries, fresh.items);
        if (!check.ok) {
          cart.update({ entries: check.entries });
          setError(`The menu changed, so the order was not sent. ${check.details}. Please check it with the guests.`);
          return;
        }
        order = {
          idempotencyKey: createOrderKey(),
          uncertain: false,
          body: {
            items: cart.entries.map(({ itemId, quantity, selectedAddOns, specialInstructions }) => ({
              menuItemId: itemId,
              quantity,
              selectedAddOns,
              specialInstructions,
            })),
            noteText: cart.noteText.trim(),
            hasAllergy: cart.hasAllergy,
            customerName: cart.customerName.trim(),
            couponCode: cart.couponCode.trim(),
            ...(billChoice === 'new'
              ? { newBill: { name: cart.customerName.trim() } }
              : billChoice
                ? { billingPartyId: billChoice }
                : {}),
          },
        };
        // Saved first: after a refresh or a lost connection the same order is sent, not a second one
        cart.update({ pending: order });
      }

      const result = await waiterService.placeWaiterOrder(tableId, order);
      watchOrder(result.orderNumber);
      cart.clear();
      setPlaced(result);
      showStep('menu', { replace: true });
      refreshWorkspace();
    } catch (err) {
      if (outcomeUnknown(err, order.uncertain)) {
        cart.update({ pending: { ...order, uncertain: true } });
        return;
      }
      cart.update({ pending: null });
      setError(`The order was not placed. ${err.message}`);
      if (['BILL_NOT_FOUND', 'BILLING_PARTY_PAID'].includes(err.data?.error?.code)) setBillChoice('');
      loadTable();
    } finally {
      sendingRef.current = false;
      setIsSending(false);
    }
  };

  const orderMore = () => {
    setBillChoice(placed.billingPartyId || '');
    setPlaced(null);
    setQuery('');
    setCategory(ALL);
    loadTable();
  };

  const bills = table?.bills || [];
  const isLocked = isSending || Boolean(pending);
  const isUncertain = Boolean(pending?.uncertain) && !isSending;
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
          <Notice tone="danger">
            {loadError}{' '}
            <button type="button" onClick={loadTable} className="font-semibold underline">
              Try again
            </button>
          </Notice>
        )}
        {table?.isClosing && !placed && (
          <Notice>New orders are paused at this table. Allow them again under Table orders.</Notice>
        )}
        {cart.menuNotice && !isLocked && !placed && <Notice>{cart.menuNotice}.</Notice>}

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
            <ul className="font-sans text-[14px] leading-[22px] text-text">
              {placed.items.map((item, i) => (
                <li key={i}>
                  {item.quantity} × {item.name}
                  {item.selectedAddOns.length > 0 && (
                    <span className="text-muted"> + {item.selectedAddOns.map((a) => a.label).join(', ')}</span>
                  )}
                </li>
              ))}
            </ul>
            <dl className="border-t border-border pt-3 font-sans text-[13px] leading-[20px] text-muted tabular">
              <div className="flex justify-between">
                <dt>Subtotal</dt>
                <dd>{formatPaise(placed.subtotalPaise)}</dd>
              </div>
              {placed.discountPaise > 0 && (
                <div className="flex justify-between text-success">
                  <dt>Coupon {placed.couponCode}</dt>
                  <dd>−{formatPaise(placed.discountPaise)}</dd>
                </div>
              )}
              <div className="flex justify-between">
                <dt>Tax</dt>
                <dd>{formatPaise(placed.taxPaise)}</dd>
              </div>
              <div className="flex justify-between font-semibold text-[16px] leading-[26px] text-text">
                <dt>Total</dt>
                <dd>{formatPaise(placed.totalPaise)}</dd>
              </div>
            </dl>
            <Link to="/waiter/tables" className={PRIMARY}>
              Back to tables
            </Link>
            <button type="button" onClick={orderMore} className={SECONDARY}>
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
              <Notice tone="danger">
                <p className="font-semibold">We don’t know yet whether this order reached the kitchen.</p>
                <p>Send it again when you are connected. It will not be placed twice.</p>
              </Notice>
            )}
            {error && <Notice tone="danger">{error}</Notice>}
            <button type="button" disabled={isSending || (!pending && !canSend)} onClick={send} className={PRIMARY}>
              {isSending
                ? 'Sending…'
                : isUncertain
                  ? 'Send again'
                  : mustPickBill
                    ? 'Choose a bill first'
                    : `Send to kitchen · ${formatPaise(cart.totals.totalPaise)}`}
            </button>
            {isUncertain &&
              (confirmUnlock ? (
                <div className="w-full bg-surface rounded-lg p-4 flex flex-col gap-3 font-sans text-[13px] leading-[19px] text-text">
                  <p>
                    The kitchen may already have this order. Look under Table orders first: if it is there, sending a
                    changed order makes a second one.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      cart.update({ pending: null });
                      setConfirmUnlock(false);
                      showStep('review', { replace: true });
                    }}
                    className={SECONDARY}
                  >
                    I checked, change the order
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmUnlock(true)}
                  className="self-center font-sans text-[13px] text-muted underline"
                >
                  Change the order instead
                </button>
              ))}
          </>
        ) : (
          <>
            <MenuSearch value={query} onChange={setQuery} />
            <CategoryBadges categories={tabs} activeCategory={activeTab} onSelect={setCategory} layoutGroup="waiter-cats" />
            {menuState === 'loading' ? (
              <div aria-label="Loading the menu" className="flex flex-col gap-2">
                {[1, 2, 3, 4, 5].map((n) => (
                  <div key={n} className="h-[68px] rounded-lg skeleton" />
                ))}
              </div>
            ) : menuState === 'error' ? (
              <Notice tone="danger">
                Could not load the menu.{' '}
                <button
                  type="button"
                  onClick={() => {
                    setMenuState('loading');
                    loadMenu().catch(() => setMenuState('error'));
                  }}
                  className="font-semibold underline"
                >
                  Try again
                </button>
              </Notice>
            ) : visibleItems.length === 0 ? (
              <p className="font-sans text-[14px] text-muted text-center py-8">No dishes found.</p>
            ) : (
              <ul aria-label="Dishes" className="flex flex-col gap-2">
                {visibleItems.map((item) => (
                  <OrderMenuRow
                    key={item.id}
                    item={item}
                    plainQuantity={plainQuantity[item.id] || 0}
                    totalQuantity={cart.quantityByItemId[item.id] || 0}
                    onAdd={cart.addItem}
                    onRemove={cart.decrement}
                    onOpen={setOpenItem}
                  />
                ))}
              </ul>
            )}
          </>
        )}
      </main>

      {!placed && !isReview && (
        <BottomCartBar
          totalItems={cart.totals.totalItems}
          totalPaise={cart.totals.totalPaise}
          onOpenCart={() => showStep('review')}
        />
      )}
      <OrderDishSheet
        item={openItem}
        quantityInCart={cart.quantityByItemId[openItem?.id] || 0}
        onClose={() => setOpenItem(null)}
        onAdd={cart.addItem}
      />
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
