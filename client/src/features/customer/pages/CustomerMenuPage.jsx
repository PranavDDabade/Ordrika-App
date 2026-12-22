import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { AlertCircle, ChevronRight, SearchX, X } from 'lucide-react';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import MenuSearch from '../components/MenuSearch.jsx';
import CategoryBadges from '../components/CategoryBadges.jsx';
import SeasonalPromoCard from '../components/SeasonalPromoCard.jsx';
import FoodRowCard from '../components/FoodRowCard.jsx';
import BottomCartBar from '../components/BottomCartBar.jsx';
import BillLink from '../components/BillLink.jsx';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import DietMark, { DIET_FILTERS } from '../components/DietMark.jsx';
import { stageIndexFor, ORDER_STAGES } from '../components/OrderProgress.jsx';
import { pageVariants } from '../components/motion.js';
import { isOrderTerminal, useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { useCustomerCart } from '../data/CustomerCartContext';

const POPULAR_TAB_ID = '__popular__';
const ALL_TAB_ID = '__all__';

function greetingForNow() {
  const h = new Date().getHours();
  if (h < 12) return 'Good morning';
  if (h < 17) return 'Good afternoon';
  return 'Good evening';
}

function orderStatusLabel(order) {
  if (!order) return 'Received';
  if (order.status === 'rejected') return 'Rejected';
  if (order.status === 'cancelled') return 'Cancelled';
  if (order.status === 'completed') return 'Completed';
  if (order.paymentMethod === 'razorpay' && order.paymentStatus !== 'Paid') return 'Awaiting payment';
  return ORDER_STAGES[Math.max(0, stageIndexFor(order.status))]?.label || 'Received';
}

function MenuContent() {
  const navigate = useNavigate();
  const {
    cafe,
    qrCredentials,
    menuCategories,
    menuItems,
    menuLoading,
    menuError,
    refreshMenu,
    orderSessions,
    focusOrder,
    clearOrderSession,
  } = useCustomerSession();

  const { cartItems, quantityByItemId, totalItems, totalPaise, cartReviewNotice, addItem, decrementLine, dismissCartReviewNotice } =
    useCustomerCart();

  const [searchQuery, setSearchQuery] = useState('');
  const [dietFilter, setDietFilter] = useState('all');

  const hasPopular = useMemo(() => menuItems.some((item) => item.isPopular), [menuItems]);
  const hasDietInfo = useMemo(() => menuItems.some((item) => item.dietType), [menuItems]);

  const categoryTabs = useMemo(() => {
    const tabs = [{ id: ALL_TAB_ID, name: 'All' }];
    if (hasPopular) tabs.push({ id: POPULAR_TAB_ID, name: 'Popular' });
    for (const cat of menuCategories) tabs.push({ id: cat.id, name: cat.name });
    return tabs;
  }, [hasPopular, menuCategories]);

  const [activeCategory, setActiveCategory] = useState(ALL_TAB_ID);

  useEffect(() => {
    if (qrCredentials?.cafeSlug && menuItems.length === 0 && !menuLoading && !menuError) {
      refreshMenu(qrCredentials.cafeSlug);
    }
  }, [qrCredentials?.cafeSlug, menuItems.length, menuLoading, menuError, refreshMenu]);

  useEffect(() => {
    if (!categoryTabs.some((t) => t.id === activeCategory)) {
      setActiveCategory(ALL_TAB_ID);
    }
  }, [categoryTabs, activeCategory]);

  // Quantity of the plain (no add-ons, no note) cart line per dish, driven by the stepper
  const baseQuantityByItemId = useMemo(() => {
    const map = {};
    for (const line of cartItems) {
      if (line.lineId === line.itemId) map[line.itemId] = line.quantity;
    }
    return map;
  }, [cartItems]);

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      if (dietFilter !== 'all' && item.dietType !== dietFilter) return false;
      // A search always covers the whole menu, whichever tab is open
      if (query) {
        return (
          item.name.toLowerCase().includes(query) ||
          item.description.toLowerCase().includes(query) ||
          item.categoryName.toLowerCase().includes(query)
        );
      }
      if (activeCategory === POPULAR_TAB_ID) return Boolean(item.isPopular);
      if (activeCategory === ALL_TAB_ID) return true;
      return item.categoryId === activeCategory;
    });
  }, [activeCategory, dietFilter, menuItems, searchQuery]);

  const isClosed = cafe?.openState?.canOrder === false;
  const waitMinutes = isClosed ? null : cafe?.estimatedWaitMinutes;
  const visibleOrders = orderSessions.slice(0, 3);
  const activeTabName = categoryTabs.find((t) => t.id === activeCategory)?.name || 'All';

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="relative w-full max-w-[440px] min-h-dvh bg-background flex flex-col">
        <CustomerTopBar />

        <motion.main
          variants={pageVariants}
          initial="initial"
          animate="animate"
          className="flex-1 px-5 pb-4 flex flex-col gap-4"
        >
          <div className="flex flex-col gap-0.5 pt-1">
            <p className="font-sans text-[13px] text-muted">{greetingForNow()} 👋</p>
            <h1 className="font-display font-semibold text-[30px] leading-[36px] text-text">
              What sounds good?
            </h1>
          </div>

          <AnimatePresence initial={false}>
            {visibleOrders.map((session) => {
              const order = session.order;
              const declined = order && ['rejected', 'cancelled'].includes(order.status);
              const done = isOrderTerminal(order);
              return (
                <motion.div
                  key={session.orderNumber}
                  layout
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  className="overflow-hidden"
                >
                  <div
                    className={`w-full rounded-lg px-4 py-3 flex items-center gap-3 ${
                      declined ? 'bg-warning ring-1 ring-danger/25' : 'bg-secondary'
                    }`}
                  >
                    {declined ? (
                      <AlertCircle className="w-5 h-5 text-danger shrink-0" />
                    ) : (
                      <span className="relative w-2.5 h-2.5 shrink-0" aria-hidden="true">
                        {!done && <span className="absolute inset-0 rounded-full bg-primary animate-pulse-ring" />}
                        <span className="absolute inset-0 rounded-full bg-primary" />
                      </span>
                    )}
                    <Link
                      to="/customer/order-tracking"
                      onClick={() => focusOrder(session.orderNumber)}
                      className="flex-1 min-w-0 flex flex-col focus:outline-none"
                    >
                      <span className={`font-sans font-semibold text-[13px] ${declined ? 'text-danger' : 'text-primary'}`}>
                        Order #{session.orderNumber} · {orderStatusLabel(order)}
                      </span>
                      {declined && order?.statusReason ? (
                        <span className="font-sans text-[12px] text-muted truncate">{order.statusReason}</span>
                      ) : (
                        <span className="font-sans text-[12px] text-muted">
                          {declined ? 'Tap for details' : done ? 'Tap to view receipt' : 'Tap to track live'}
                        </span>
                      )}
                    </Link>
                    {done ? (
                      <button
                        type="button"
                        onClick={() => clearOrderSession(session.orderNumber)}
                        aria-label={`Dismiss order ${session.orderNumber}`}
                        className="p-1.5 rounded-full text-muted hover:bg-surface hover:text-text"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    ) : (
                      <ChevronRight className="w-4 h-4 text-primary shrink-0" />
                    )}
                  </div>
                </motion.div>
              );
            })}
          </AnimatePresence>

          <BillLink />

          {isClosed && (
            <div className="w-full rounded-lg bg-warning px-4 py-3 font-sans text-[13px] leading-[19px] text-text">
              {cafe.openState.acceptingOrders === false
                ? 'Ordering is paused by the cafe for a moment.'
                : 'The cafe is closed right now. You can browse the menu, but orders are not accepted.'}
            </div>
          )}

          {waitMinutes > 0 && (
            <p className="font-sans text-[12px] leading-[18px] text-muted -mt-1">
              Orders are usually ready in about {waitMinutes} min right now.
            </p>
          )}

          {cartReviewNotice && (
            <div className="w-full rounded-lg bg-warning px-4 py-3 flex items-start gap-2 font-sans text-[13px] leading-[19px] text-text">
              <span className="flex-1">{cartReviewNotice}</span>
              <Link to="/customer/cart" className="font-semibold text-primary underline shrink-0">
                Review
              </Link>
              <button type="button" onClick={dismissCartReviewNotice} aria-label="Dismiss notice" className="text-muted">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <MenuSearch value={searchQuery} onChange={setSearchQuery} />

          <CategoryBadges categories={categoryTabs} activeCategory={activeCategory} onSelect={setActiveCategory} />

          {hasDietInfo && (
            <LayoutGroup id="diet-filter">
              <div className="flex items-center gap-1 p-1 rounded-full bg-surface shadow-card self-start" role="radiogroup" aria-label="Diet filter">
                {DIET_FILTERS.map((f) => {
                  const active = dietFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => setDietFilter(f.id)}
                      className={`relative px-3 py-1.5 rounded-full font-sans font-medium text-[12px] inline-flex items-center gap-1.5 transition-colors ${
                        active ? 'text-primary' : 'text-muted hover:text-text'
                      }`}
                    >
                      {active && (
                        <motion.span layoutId="diet-pill" className="absolute inset-0 rounded-full bg-secondary" transition={{ type: 'spring', stiffness: 420, damping: 34 }} />
                      )}
                      {f.id !== 'all' && <DietMark type={f.id} size={12} className="relative" />}
                      <span className="relative">{f.label}</span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
          )}

          {activeCategory === ALL_TAB_ID && !searchQuery && <SeasonalPromoCard />}

          <div className="flex items-baseline justify-between pt-1">
            <h2 className="font-display font-semibold text-[20px] leading-[26px] text-text">
              {searchQuery ? 'Search results' : activeTabName === 'All' ? 'Made for your table' : activeTabName}
            </h2>
            {!menuLoading && (
              <span className="font-sans text-[12px] text-muted tabular">
                {filteredItems.length} {filteredItems.length === 1 ? 'dish' : 'dishes'}
              </span>
            )}
          </div>

          <div className="w-full flex flex-col gap-3">
            {menuLoading && menuItems.length === 0 ? (
              <div className="w-full flex flex-col gap-3" aria-label="Loading menu">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="w-full bg-surface rounded-lg p-3 flex gap-3 shadow-card">
                    <div className="w-[96px] h-[96px] rounded-md skeleton shrink-0" />
                    <div className="flex-1 flex flex-col gap-2 py-1">
                      <div className="h-4 w-2/3 rounded-sm skeleton" />
                      <div className="h-3 w-full rounded-sm skeleton" />
                      <div className="mt-auto h-8 w-20 self-end rounded-full skeleton" />
                    </div>
                  </div>
                ))}
              </div>
            ) : menuError && menuItems.length === 0 ? (
              <div className="w-full bg-warning rounded-lg p-5 flex flex-col items-start gap-2">
                <p className="font-sans font-semibold text-[15px] text-text">We couldn’t load the menu</p>
                <p className="font-sans text-[13px] leading-[20px] text-muted">{menuError}</p>
                <button
                  type="button"
                  onClick={() => refreshMenu()}
                  className="mt-1 h-10 px-5 rounded-full bg-primary text-surface font-sans font-semibold text-[13px]"
                >
                  Try again
                </button>
              </div>
            ) : (
              <AnimatePresence mode="popLayout" initial={false}>
                {filteredItems.length > 0 ? (
                  filteredItems.map((item) => (
                    <FoodRowCard
                      key={item.id}
                      item={item}
                      baseQuantity={baseQuantityByItemId[item.id] || 0}
                      totalInCart={quantityByItemId[item.id] || 0}
                      onAdd={(selected) => addItem(selected)}
                      onDecrement={(lineId) => decrementLine(lineId)}
                    />
                  ))
                ) : (
                  <motion.div
                    key="empty-state"
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0 }}
                    className="w-full bg-surface rounded-lg p-8 text-center flex flex-col items-center gap-2 shadow-card"
                  >
                    <SearchX className="w-8 h-8 text-mocha" />
                    <p className="font-sans font-semibold text-[15px] text-text">Nothing matches that</p>
                    <p className="font-sans text-[13px] text-muted">{searchQuery.trim()
                        ? 'We searched the whole menu. Try another word or diet filter.'
                        : 'Try another category or diet filter.'}</p>
                  </motion.div>
                )}
              </AnimatePresence>
            )}
          </div>
        </motion.main>

        <BottomCartBar totalItems={totalItems} totalPaise={totalPaise} onOpenCart={() => navigate('/customer/cart')} />
      </div>
    </div>
  );
}

export default function CustomerMenuPage() {
  return (
    <CustomerQrGuard>
      <MenuContent />
    </CustomerQrGuard>
  );
}
