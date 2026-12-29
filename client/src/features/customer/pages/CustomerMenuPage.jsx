import { guestLabel } from '../../../i18n/guestText.js';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AnimatePresence, LayoutGroup, motion } from 'framer-motion';
import { AlertCircle, ChevronRight, PlusCircle, SearchX, TicketPercent, Users, X } from 'lucide-react';
import BillingPartyModal from '../components/BillingPartyModal.jsx';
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
import { useT } from '../../../i18n/I18nProvider.jsx';
import { formatPaise } from '../../../utils/currency.js';

const POPULAR_TAB_ID = '__popular__';
const ALL_TAB_ID = '__all__';

function greetingKey() {
  const h = new Date().getHours();
  if (h < 12) return 'menu.morning';
  if (h < 17) return 'menu.afternoon';
  return 'menu.evening';
}

function orderStatusLabel(order, t) {
  if (!order) return t('stage.new');
  if (['rejected', 'cancelled', 'completed'].includes(order.status)) return t(`stage.${order.status}`);
  if (order.paymentMethod === 'razorpay' && order.paymentStatus !== 'Paid') return t('status.awaitingPayment');
  const stage = ORDER_STAGES[Math.max(0, stageIndexFor(order.status))];
  return t(`stage.${stage?.key || 'new'}`);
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
    offers,
    tableSession,
    switchBillingParty,
  } = useCustomerSession();
  const t = useT();
  const [partyModal, setPartyModal] = useState({ open: false, tab: 'current' });
  const [startingBill, setStartingBill] = useState(false);

  const { cartItems, quantityByItemId, totalItems, totalPaise, cartReviewNotice, addItem, decrementLine, dismissCartReviewNotice } =
    useCustomerCart();

  const [searchQuery, setSearchQuery] = useState('');
  const [dietFilter, setDietFilter] = useState('all');

  const hasPopular = useMemo(() => menuItems.some((item) => item.isPopular), [menuItems]);
  const hasDietInfo = useMemo(() => menuItems.some((item) => item.dietType), [menuItems]);

  const categoryTabs = useMemo(() => {
    // Categories have no photo of their own, so each one shows its first dish that has one
    const photoOf = (matches) => menuItems.find((item) => item.imageUrl && matches(item))?.image;
    const tabs = [{ id: ALL_TAB_ID, name: t('menu.all') }];
    if (hasPopular) tabs.push({ id: POPULAR_TAB_ID, name: t('menu.popular'), image: photoOf((item) => item.isPopular) });
    for (const cat of menuCategories) {
      tabs.push({ id: cat.id, name: cat.name, image: photoOf((item) => item.categoryId === cat.id) });
    }
    return tabs;
  }, [hasPopular, menuCategories, menuItems, t]);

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
  const activeTabName = categoryTabs.find((tab) => tab.id === activeCategory)?.name || t('menu.all');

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
            <p className="font-sans text-[13px] text-muted">{t(greetingKey())} 👋</p>
            <h1 className="font-display font-semibold text-[34px] leading-[40px] tracking-[-0.03em] text-text">
              {t('menu.headline')} <span className="block text-muted/80">{t('menu.headlineEnd')}</span>
            </h1>
          </div>

          {tableSession?.status === 'active' && tableSession?.billingParty && (
            <div className="w-full rounded-lg bg-surface border border-border px-3.5 py-2.5 flex items-center justify-between gap-2 shadow-card">
              <div className="min-w-0 flex items-center gap-2.5">
                <span className="w-8 h-8 rounded-full bg-secondary text-primary flex items-center justify-center shrink-0">
                  <Users className="w-4 h-4" />
                </span>
                <div className="min-w-0">
                  <p className="font-sans font-semibold text-[13px] text-text truncate">
                    {guestLabel(tableSession.billingParty.name, t)}
                    {tableSession.billingParty.isPaidLocked ? ` · ${t('party.paid')}` : ''}
                  </p>
                  <p className="font-sans text-[11px] text-muted truncate">
                    {tableSession.billingParty.isPaidLocked
                      ? t('party.settled')
                      : `${t('group.code')}: ${tableSession.billingParty.joinCode || '—'} · ${t('party.inGroup', {
                          n: tableSession.billingParty.participantCount || 1,
                        })}`}
                  </p>
                </div>
              </div>
              {tableSession.billingParty.isPaidLocked ? (
                <button
                  type="button"
                  disabled={startingBill}
                  onClick={async () => {
                    setStartingBill(true);
                    await switchBillingParty({ mode: 'new_bill', kind: 'group' });
                    setStartingBill(false);
                  }}
                  className="shrink-0 px-3 py-1.5 rounded-full bg-primary text-surface font-sans font-semibold text-[12px] inline-flex items-center gap-1 disabled:opacity-50"
                >
                  <PlusCircle className="w-3.5 h-3.5" />
                  {startingBill ? t('party.starting') : t('party.tabNew')}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setPartyModal({ open: true, tab: 'current' })}
                  className="shrink-0 px-3 py-1.5 rounded-full bg-secondary text-primary font-sans font-semibold text-[12px]"
                >
                  {t('party.open')}
                </button>
              )}
            </div>
          )}

          <BillingPartyModal
            open={partyModal.open}
            initialTab={partyModal.tab}
            onClose={() => setPartyModal((prev) => ({ ...prev, open: false }))}
          />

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
                        {t('common.order', { n: session.orderNumber })} · {orderStatusLabel(order, t)}
                      </span>
                      {declined && order?.statusReason ? (
                        <span className="font-sans text-[12px] text-muted truncate">{order.statusReason}</span>
                      ) : (
                        <span className="font-sans text-[12px] text-muted">
                          {declined ? t('menu.tapDetails') : done ? t('menu.tapReceipt') : t('menu.tapTrack')}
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
                ? t('menu.pausedOrdering')
                : t('menu.closedBrowse')}
            </div>
          )}

          {offers?.length > 0 && (
            <div className="-mx-5 px-5 overflow-x-auto scrollbar-none" aria-label={t('menu.offers')}>
              <div className="flex gap-2.5 w-max">
                {offers.map((offer, idx) => (
                  <motion.div
                    key={offer.code}
                    initial={{ opacity: 0, x: 16 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ delay: 0.05 * idx }}
                    className="w-[230px] rounded-lg bg-surface shadow-card px-3.5 py-3 flex items-start gap-3 border border-dashed border-mocha/50"
                  >
                    <span className="w-9 h-9 shrink-0 rounded-full bg-secondary text-primary flex items-center justify-center">
                      <TicketPercent className="w-[18px] h-[18px]" />
                    </span>
                    <div className="min-w-0 flex flex-col">
                      <span className="font-sans font-semibold text-[14px] leading-[19px] text-text">{offer.label}</span>
                      <span className="font-sans text-[12px] leading-[17px] text-muted truncate">
                        {offer.description ||
                          (offer.minOrderPaise > 0 ? t('menu.offerMin', { amount: formatPaise(offer.minOrderPaise) }) : '')}
                      </span>
                      <span className="mt-1 self-start px-2 py-0.5 rounded-sm bg-background font-sans font-semibold text-[11px] tracking-[0.06em] text-mocha-deep">
                        {t('menu.useCode', { code: offer.code })}
                      </span>
                    </div>
                  </motion.div>
                ))}
              </div>
            </div>
          )}

          {waitMinutes > 0 && (
            <p className="font-sans text-[12px] leading-[18px] text-muted -mt-1">
              {t('wait.usual', { n: waitMinutes })}
            </p>
          )}

          {cartReviewNotice && (
            <div className="w-full rounded-lg bg-warning px-4 py-3 flex items-start gap-2 font-sans text-[13px] leading-[19px] text-text">
              <span className="flex-1">{cartReviewNotice}</span>
              <Link to="/customer/cart" className="font-semibold text-primary underline shrink-0">
                {t('menu.review')}
              </Link>
              <button type="button" onClick={dismissCartReviewNotice} aria-label={t('common.dismiss')} className="text-muted">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <MenuSearch value={searchQuery} onChange={setSearchQuery} />

          <CategoryBadges categories={categoryTabs} activeCategory={activeCategory} onSelect={setActiveCategory} withPhotos />

          {hasDietInfo && (
            <LayoutGroup id="diet-filter">
              <div className="flex items-center gap-1 p-1 rounded-full bg-surface shadow-card self-start" role="radiogroup" aria-label={t('aria.diet')}>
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
                      <span className="relative">{t(f.labelKey)}</span>
                    </button>
                  );
                })}
              </div>
            </LayoutGroup>
          )}

          {activeCategory === ALL_TAB_ID && !searchQuery && <SeasonalPromoCard />}

          <div className="flex items-baseline justify-between pt-1">
            <h2 className="font-display font-semibold text-[20px] leading-[26px] text-text">
              {searchQuery ? t('menu.searchResults') : activeCategory === ALL_TAB_ID ? t('menu.madeForTable') : activeTabName}
            </h2>
            {!menuLoading && (
              <span className="font-sans text-[12px] text-muted tabular">
                {filteredItems.length === 1 ? t('menu.dish') : t('menu.dishes', { n: filteredItems.length })}
              </span>
            )}
          </div>

          <div className="w-full">
            {menuLoading && menuItems.length === 0 ? (
              <div className="grid grid-cols-2 gap-3" aria-label={t('aria.loading')}>
                {[1, 2, 3, 4].map((n) => (
                  <div key={n} className="bg-surface rounded-[24px] p-3 flex flex-col gap-2.5 shadow-card">
                    <div className="w-4/5 aspect-square mx-auto rounded-full skeleton" />
                    <div className="h-4 w-3/4 rounded-sm skeleton" />
                    <div className="h-4 w-1/3 rounded-sm skeleton" />
                  </div>
                ))}
              </div>
            ) : menuError && menuItems.length === 0 ? (
              <div className="w-full bg-warning rounded-lg p-5 flex flex-col items-start gap-2">
                <p className="font-sans font-semibold text-[15px] text-text">{t('menu.loadFailed')}</p>
                <p className="font-sans text-[13px] leading-[20px] text-muted">{menuError}</p>
                <button
                  type="button"
                  onClick={() => refreshMenu()}
                  className="mt-1 h-10 px-5 rounded-full bg-primary text-surface font-sans font-semibold text-[13px]"
                >
                  {t('common.tryAgain')}
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3">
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
                      className="col-span-2 bg-surface rounded-[24px] p-8 text-center flex flex-col items-center gap-2 shadow-card"
                    >
                      <SearchX className="w-8 h-8 text-mocha" />
                      <p className="font-sans font-semibold text-[15px] text-text">{t('menu.noMatch')}</p>
                      <p className="font-sans text-[13px] text-muted">
                        {searchQuery.trim() ? t('menu.noMatchSearch') : t('menu.noMatchHint')}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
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
