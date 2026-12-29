import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronLeft, Plus, ShoppingBag } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { getPublicMenuItem } from '../../../services/customerService.js';
import { formatPaise } from '../../../utils/currency.js';
import { useCustomerCart } from '../data/CustomerCartContext';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import MenuImage from '../../../shared/components/MenuImage.jsx';
import DietMark from '../components/DietMark.jsx';
import QuantityStepper from '../components/QuantityStepper.jsx';
import { EASE_OUT, listContainer, listItem } from '../components/motion.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

const DIET_TEXT_KEYS = { veg: 'diet.vegFull', egg: 'diet.eggFull', non_veg: 'diet.nonVegFull' };

const ROUND_BUTTON =
  'relative w-11 h-11 rounded-full bg-surface text-text shadow-card flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary';

function FoodDetailsContent({ itemId }) {
  const navigate = useNavigate();
  const { qrCredentials, menuItems } = useCustomerSession();
  const { addItem, totalItems } = useCustomerCart();
  const t = useT();

  const cachedItem = useMemo(
    () => (menuItems || []).find((entry) => entry.id === itemId || entry.slug === itemId) || null,
    [itemId, menuItems]
  );

  const [item, setItem] = useState(cachedItem);
  const [loading, setLoading] = useState(!cachedItem);
  const [errorMessage, setErrorMessage] = useState('');
  const [selectedAddOns, setSelectedAddOns] = useState([]);
  const [specialInstructions, setSpecialInstructions] = useState('');
  const [quantity, setQuantity] = useState(1);
  const [addedFeedback, setAddedFeedback] = useState(false);

  useEffect(() => {
    let active = true;
    const slug = qrCredentials?.cafeSlug;
    const targetId = itemId || menuItems[0]?.id;

    if (!slug || !targetId) {
      setLoading(false);
      return undefined;
    }

    setLoading(!cachedItem);
    setErrorMessage('');

    getPublicMenuItem({ cafeSlug: slug, itemId: targetId })
      .then((fetched) => {
        if (!active) return;
        setItem(fetched);
        setSelectedAddOns([]);
      })
      .catch((err) => {
        if (active && !cachedItem) {
          setErrorMessage(err?.message || t('food.notFound'));
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [qrCredentials?.cafeSlug, itemId]); // eslint-disable-line react-hooks/exhaustive-deps

  const addOnsTotalPaise = useMemo(
    () =>
      (item?.addOns || [])
        .filter((a) => selectedAddOns.includes(a.id))
        .reduce((sum, a) => sum + a.pricePaise, 0),
    [item?.addOns, selectedAddOns]
  );

  const unitPricePaise = (item?.pricePaise || 0) + addOnsTotalPaise;
  const totalLinePaise = unitPricePaise * quantity;
  const isSoldOut = !item || item.availability !== 'Available';

  // The dishes before and after this one in its category, shown at the edges of the screen
  const neighbours = useMemo(() => {
    const dishes = (menuItems || []).filter((entry) => entry.categoryId === item?.categoryId);
    const index = dishes.findIndex((entry) => entry.id === item?.id);
    return index < 0 ? [] : [dishes[index - 1], dishes[index + 1]];
  }, [menuItems, item?.categoryId, item?.id]);

  const toggleAddOn = (addOnId) => {
    if (isSoldOut) return;
    setSelectedAddOns((prev) =>
      prev.includes(addOnId) ? prev.filter((id) => id !== addOnId) : [...prev, addOnId]
    );
  };

  const handleAddToCart = () => {
    if (!item || isSoldOut || addedFeedback) return;
    const ok = addItem(item, { quantity, selectedAddOns, specialInstructions });
    if (!ok) return;
    setAddedFeedback(true);
    window.setTimeout(() => navigate('/customer/menu'), 700);
  };

  if (loading) {
    return (
      <div className="min-h-dvh w-full bg-background flex justify-center">
        <div className="w-full max-w-[440px] flex flex-col" aria-label={t('aria.loading')}>
          <div className="w-[70%] max-w-[300px] aspect-square mx-auto mt-16 rounded-full skeleton" />
          <div className="px-5 py-6 flex flex-col gap-3">
            <div className="h-7 w-2/3 rounded-sm skeleton" />
            <div className="h-4 w-full rounded-sm skeleton" />
            <div className="h-4 w-4/5 rounded-sm skeleton" />
          </div>
        </div>
      </div>
    );
  }

  if (errorMessage || !item) {
    return (
      <div className="min-h-dvh w-full bg-background flex justify-center">
        <div className="w-full max-w-[440px] px-5 py-16 flex flex-col items-center text-center gap-3">
          <h1 className="font-display font-semibold text-[26px] text-text">{t('food.dishUnavailable')}</h1>
          <p className="font-sans text-[14px] leading-[22px] text-muted">
            {errorMessage || t('food.notFound')}
          </p>
          <Link to="/customer/menu" className="mt-2 h-12 px-6 inline-flex items-center rounded-full bg-primary text-surface font-sans font-semibold text-[14px]">
            {t('common.backToMenu')}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="relative w-full max-w-[440px] min-h-dvh bg-background flex flex-col">
        <header className="relative z-10 w-full px-5 pt-4 flex items-center justify-between">
          <Link to="/customer/menu" aria-label={t('common.backToMenu')} className={ROUND_BUTTON}>
            <ChevronLeft className="w-5 h-5" />
          </Link>
          <Link to="/customer/cart" aria-label={t('cart.view')} className={ROUND_BUTTON}>
            <ShoppingBag className="w-[18px] h-[18px]" />
            {totalItems > 0 && (
              <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-primary text-surface font-sans font-bold text-[10px] leading-[18px] text-center">
                {totalItems}
              </span>
            )}
          </Link>
        </header>

        <div className="relative w-full py-4 flex justify-center overflow-x-clip">
          {neighbours.map(
            (dish, side) =>
              dish && (
                <Link
                  key={dish.id}
                  replace
                  to={`/customer/menu/${dish.id}`}
                  aria-label={t('food.viewAria', { name: dish.name })}
                  className={`absolute top-1/2 -translate-y-1/2 w-[112px] h-[112px] p-3 rounded-full bg-surface shadow-plate focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                    side === 0 ? '-left-[78px]' : '-right-[78px]'
                  }`}
                >
                  <MenuImage src={dish.image} alt="" className="w-full h-full rounded-full object-cover" />
                </Link>
              )
          )}
          {/* The plate: a white rim around the round dish photo */}
          <motion.div
            initial={{ scale: 0.86, rotate: -10, opacity: 0 }}
            animate={{ scale: 1, rotate: 0, opacity: 1 }}
            transition={{ duration: 0.6, ease: EASE_OUT }}
            className="relative w-[70%] max-w-[300px] aspect-square p-[9%] rounded-full bg-surface shadow-plate"
          >
            <span aria-hidden="true" className="absolute inset-[6%] rounded-full ring-1 ring-border" />
            <MenuImage
              eager
              src={item.image}
              alt={item.name}
              className={`relative w-full h-full rounded-full object-cover ${isSoldOut ? 'grayscale' : ''}`}
            />
          </motion.div>
        </div>

        <motion.main
          variants={listContainer}
          initial="initial"
          animate="animate"
          className="relative flex-1 px-5 pt-2 pb-6 flex flex-col gap-5"
        >
          <motion.div variants={listItem} className="flex flex-col items-center gap-2 text-center">
            <div className="flex items-center gap-2 font-sans text-[12px] text-muted">
              {item.dietType && (
                <span className="inline-flex items-center gap-1.5">
                  <DietMark type={item.dietType} size={13} />
                  {t(DIET_TEXT_KEYS[item.dietType])}
                </span>
              )}
              {item.dietType && item.categoryName && <span aria-hidden="true">·</span>}
              {item.categoryName && <span>{item.categoryName}</span>}
            </div>
            <h1 className="font-display font-semibold text-[26px] leading-[32px] tracking-[-0.02em] text-text">{item.name}</h1>
            <p className="max-w-[340px] font-sans text-[14px] leading-[22px] text-muted">
              {item.fullDescription || item.description}
            </p>
            {/* One portion with the chosen extras; the button below shows the total for the quantity */}
            <motion.span
              key={unitPricePaise}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="font-display font-semibold text-[34px] leading-[42px] tracking-[-0.03em] text-text tabular"
            >
              {formatPaise(unitPricePaise)}
            </motion.span>
          </motion.div>

          {isSoldOut && (
            <motion.p variants={listItem} className="rounded-md bg-warning px-4 py-3 font-sans text-[13px] font-semibold text-danger">
              {t('food.soldOutNote')}
            </motion.p>
          )}

          {!isSoldOut && item.lowStock && (
            <motion.p variants={listItem} className="self-start rounded-full bg-warning px-3 py-1 font-sans text-[12px] font-semibold text-danger">
              {t('food.fewLeft', { n: item.lowStock })}
            </motion.p>
          )}

          {item.badges?.length > 0 && (
            <motion.div variants={listItem} className="flex flex-wrap items-center justify-center gap-2">
              {item.badges.map((badge) => (
                <span
                  key={badge.label}
                  className={`px-3 py-1 rounded-full font-sans font-medium text-[12px] ${
                    badge.tone === 'warning' ? 'bg-warning text-text' : 'bg-secondary text-primary'
                  }`}
                >
                  {badge.label}
                </span>
              ))}
            </motion.div>
          )}

          {item.addOns?.length > 0 && (
            <motion.section variants={listItem} className="flex flex-col gap-2" aria-label={t('food.makeItYours')}>
              <div className="flex items-baseline justify-between">
                <h2 className="font-display font-semibold text-[18px] text-text">{t('food.makeItYours')}</h2>
                <span className="font-sans text-[12px] text-muted">{t('common.optional')}</span>
              </div>
              <div className="grid grid-cols-3 gap-x-2 gap-y-4 pt-2">
                {item.addOns.map((addOn) => {
                  const isSelected = selectedAddOns.includes(addOn.id);
                  return (
                    <button
                      key={addOn.id}
                      type="button"
                      disabled={isSoldOut}
                      onClick={() => toggleAddOn(addOn.id)}
                      aria-pressed={isSelected}
                      className="group min-w-0 flex flex-col items-center gap-1 text-center focus:outline-none disabled:opacity-50"
                    >
                      <motion.span
                        animate={{ scale: isSelected ? [1, 1.1, 1] : 1 }}
                        transition={{ duration: 0.25 }}
                        className={`w-16 h-16 mb-1 rounded-full flex items-center justify-center shadow-card transition-colors group-focus-visible:ring-2 group-focus-visible:ring-primary group-focus-visible:ring-offset-2 ${
                          isSelected ? 'bg-primary text-surface' : 'bg-surface text-text'
                        }`}
                      >
                        {isSelected ? <Check className="w-6 h-6" strokeWidth={2.5} /> : <Plus className="w-6 h-6" strokeWidth={1.75} />}
                      </motion.span>
                      <span className="w-full font-sans font-medium text-[13px] leading-[17px] text-text break-words">{addOn.label}</span>
                      <span className="font-sans text-[12px] leading-[16px] text-muted tabular">+ {formatPaise(addOn.pricePaise)}</span>
                    </button>
                  );
                })}
              </div>
            </motion.section>
          )}

          <motion.div variants={listItem} className="flex flex-col gap-2">
            <label htmlFor="special-instructions" className="font-display font-semibold text-[18px] text-text">
              {t('food.kitchenNote')}
            </label>
            <textarea
              id="special-instructions"
              rows={2}
              maxLength={250}
              disabled={isSoldOut}
              value={specialInstructions}
              onChange={(e) => setSpecialInstructions(e.target.value)}
              placeholder={t('food.kitchenNotePlaceholder')}
              className="w-full bg-surface rounded-[20px] shadow-card p-4 font-sans text-[14px] leading-[21px] text-text placeholder:text-muted resize-none focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
            />
            <span className="self-end font-sans text-[11px] text-muted tabular">{specialInstructions.length}/250</span>
          </motion.div>
        </motion.main>

        <footer className="sticky bottom-0 z-30 w-full px-5 pt-3 pb-safe bg-gradient-to-t from-background via-background/95 to-background/0">
          <div className="flex items-center gap-3">
            <QuantityStepper
              tone="soft"
              value={quantity}
              min={1}
              label={item.name}
              onIncrement={() => setQuantity((q) => Math.min(50, q + 1))}
              onDecrement={() => setQuantity((q) => Math.max(1, q - 1))}
            />
            <motion.button
              type="button"
              disabled={isSoldOut}
              onClick={handleAddToCart}
              whileTap={{ scale: 0.98 }}
              className={`flex-1 h-12 rounded-full transition-colors duration-300 ${addedFeedback ? 'bg-success' : 'bg-primary'} text-surface font-sans font-semibold text-[14px] px-4 flex items-center justify-center gap-2 shadow-lift disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2`}
            >
              <AnimatePresence mode="wait" initial={false}>
                <motion.span
                  key={addedFeedback ? 'added' : 'add'}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  className="inline-flex items-center gap-1.5"
                >
                  {addedFeedback && <Check className="w-4 h-4" strokeWidth={3} />}
                  {isSoldOut ? t('food.soldOut') : addedFeedback ? t('food.added') : t('food.addToCart')}
                </motion.span>
              </AnimatePresence>
              <span aria-hidden="true">·</span>
              <span className="tabular">{formatPaise(totalLinePaise)}</span>
            </motion.button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default function CustomerFoodDetailsPage() {
  const { itemId } = useParams();
  return (
    <CustomerQrGuard>
      {/* A fresh page per dish, so extras, quantity and the note never carry over to the next one */}
      <FoodDetailsContent key={itemId} itemId={itemId} />
    </CustomerQrGuard>
  );
}
