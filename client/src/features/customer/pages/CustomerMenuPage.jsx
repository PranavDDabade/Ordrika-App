import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence } from 'framer-motion';
import DeviceStatusBar from '../../../shared/components/DeviceStatusBar';
import CafeHeader from '../components/CafeHeader';
import MenuSearch from '../components/MenuSearch';
import CategoryBadges from '../components/CategoryBadges';
import SeasonalPromoCard from '../components/SeasonalPromoCard';
import FoodRowCard from '../components/FoodRowCard';
import BottomCartBar from '../components/BottomCartBar';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { useCustomerCart } from '../data/CustomerCartContext';

const POPULAR_TAB_ID = '__popular__';
const ALL_TAB_ID = '__all__';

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
    activeOrderSession,
    clearOrderSession,
  } = useCustomerSession();

  const {
    quantityByItemId,
    totalItems,
    totalPaise,
    cartReviewNotice,
    addItem,
  } = useCustomerCart();

  const [searchQuery, setSearchQuery] = useState('');

  const hasPopular = useMemo(
    () => menuItems.some((item) => item.isPopular),
    [menuItems]
  );

  const categoryTabs = useMemo(() => {
    const tabs = [];
    if (hasPopular) {
      tabs.push({ id: POPULAR_TAB_ID, name: 'Popular' });
    } else {
      tabs.push({ id: ALL_TAB_ID, name: 'All' });
    }
    for (const cat of menuCategories) {
      tabs.push({ id: cat.id, name: cat.name });
    }
    return tabs;
  }, [hasPopular, menuCategories]);

  const [activeCategory, setActiveCategory] = useState(() =>
    hasPopular ? POPULAR_TAB_ID : ALL_TAB_ID
  );

  useEffect(() => {
    if (qrCredentials?.cafeSlug && menuItems.length === 0 && !menuLoading && !menuError) {
      refreshMenu(qrCredentials.cafeSlug);
    }
  }, [qrCredentials?.cafeSlug, menuItems.length, menuLoading, menuError, refreshMenu]);

  useEffect(() => {
    const exists = categoryTabs.some((t) => t.id === activeCategory);
    if (!exists && categoryTabs.length > 0) {
      setActiveCategory(categoryTabs[0].id);
    }
  }, [categoryTabs, activeCategory]);

  const filteredItems = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return menuItems.filter((item) => {
      let matchesCategory = true;
      if (activeCategory === POPULAR_TAB_ID) {
        matchesCategory = Boolean(item.isPopular);
      } else if (activeCategory !== ALL_TAB_ID) {
        matchesCategory = item.categoryId === activeCategory;
      }

      if (!matchesCategory) return false;
      if (!query) return true;
      return (
        item.name.toLowerCase().includes(query) ||
        item.description.toLowerCase().includes(query) ||
        item.categoryName.toLowerCase().includes(query)
      );
    });
  }, [activeCategory, menuItems, searchQuery]);

  const isClosed = cafe?.openState && cafe.openState.isOpen === false;
  const activeOrder = activeOrderSession?.order || null;
  const isOrderDeclined =
    activeOrder && (activeOrder.status === 'rejected' || activeOrder.status === 'cancelled');

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <DeviceStatusBar />
        <CafeHeader />

        <main className="flex-1 px-6 pb-4 flex flex-col items-start gap-2">
          {activeOrder && (
            <div
              className={`w-full rounded-md p-3 flex items-start justify-between gap-3 font-sans text-[12px] leading-[18px] ${
                isOrderDeclined
                  ? 'bg-warning border border-danger/25 text-text'
                  : 'bg-secondary text-primary'
              }`}
            >
              <div className="min-w-0">
                <p className={`font-semibold ${isOrderDeclined ? 'text-danger' : 'text-primary'}`}>
                  {activeOrder.status === 'rejected'
                    ? `Order #${activeOrder.orderNumber} was rejected`
                    : activeOrder.status === 'cancelled'
                      ? `Order #${activeOrder.orderNumber} was cancelled`
                      : `Order #${activeOrder.orderNumber} · ${activeOrder.status}`}
                </p>
                {isOrderDeclined && activeOrder.statusReason && (
                  <p className="text-muted mt-0.5">{activeOrder.statusReason}</p>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <Link
                  to="/customer/order-tracking"
                  className="font-semibold text-primary underline"
                >
                  {isOrderDeclined ? 'Details' : 'Track'}
                </Link>
                {['completed', 'cancelled', 'rejected'].includes(activeOrder.status) && (
                  <button
                    type="button"
                    onClick={clearOrderSession}
                    className="font-semibold text-muted hover:text-text"
                  >
                    Dismiss
                  </button>
                )}
              </div>
            </div>
          )}

          {isClosed && (
            <div className="w-full rounded-md bg-warning p-3 font-sans text-[12px] leading-[18px] text-text">
              {cafe.openState.acceptingOrders === false
                ? 'Ordering is temporarily paused by the cafe.'
                : 'This cafe is currently outside business hours.'}
            </div>
          )}

          {cartReviewNotice && (
            <div className="w-full rounded-md bg-warning p-3 flex items-center justify-between gap-2 font-sans text-[12px] leading-[18px] text-text">
              <span>{cartReviewNotice}</span>
              <Link to="/customer/cart" className="font-semibold text-primary underline shrink-0">
                Review
              </Link>
            </div>
          )}

          <MenuSearch value={searchQuery} onChange={setSearchQuery} />

          <CategoryBadges
            categories={categoryTabs}
            activeCategory={activeCategory}
            onSelect={setActiveCategory}
          />

          <SeasonalPromoCard />

          <h2 className="font-heading font-bold text-[20px] leading-[28px] text-text">
            Made for your table
          </h2>

          <div className="w-full flex flex-col gap-2">
            {menuLoading && menuItems.length === 0 ? (
              <div className="w-full flex flex-col gap-2" aria-label="Loading menu">
                {[1, 2, 3].map((n) => (
                  <div key={n} className="w-full bg-surface rounded-lg p-3 flex items-center gap-3">
                    <div className="w-[88px] h-[88px] rounded-md bg-border/80 animate-pulse shrink-0" />
                    <div className="flex-1 h-16 rounded-md bg-border/80 animate-pulse" />
                  </div>
                ))}
              </div>
            ) : menuError && menuItems.length === 0 ? (
              <div className="w-full bg-warning rounded-lg p-5 flex flex-col items-start gap-2">
                <p className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                  Unable to load menu
                </p>
                <p className="font-sans font-normal text-[13px] leading-[20px] text-muted">
                  {menuError}
                </p>
                <button
                  type="button"
                  onClick={() => refreshMenu()}
                  className="bg-surface text-text rounded-md px-4 py-2 font-sans font-semibold text-[13px] leading-[18px]"
                >
                  Try again
                </button>
              </div>
            ) : (
              <AnimatePresence mode="popLayout">
                {filteredItems.length > 0 ? (
                  filteredItems.map((item, index) => (
                    <FoodRowCard
                      key={item.id}
                      item={item}
                      index={index}
                      quantityInCart={quantityByItemId[item.id] || 0}
                      onAdd={(selected) => addItem(selected)}
                    />
                  ))
                ) : (
                  <div
                    key="empty-state"
                    className="w-full bg-surface rounded-lg p-6 text-center flex flex-col items-center gap-2"
                  >
                    <p className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                      No matching items
                    </p>
                    <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                      Try another search term or switch categories.
                    </p>
                  </div>
                )}
              </AnimatePresence>
            )}
          </div>
        </main>

        <BottomCartBar
          totalItems={totalItems}
          totalPaise={totalPaise}
          onOpenCart={() => navigate('/customer/cart')}
        />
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
