import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, ChevronLeft } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { getPublicMenuItem } from '../../../services/customerService.js';
import { formatPaise } from '../../../utils/currency.js';
import { useCustomerCart } from '../data/CustomerCartContext';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import MenuImage from '../../../shared/components/MenuImage.jsx';
import DietMark from '../components/DietMark.jsx';
import QuantityStepper from '../components/QuantityStepper.jsx';
import { EASE_OUT, listContainer, listItem } from '../components/motion.js';

const DIET_TEXT = { veg: 'Vegetarian', egg: 'Contains egg', non_veg: 'Non-vegetarian' };

function FoodDetailsContent() {
  const { itemId } = useParams();
  const navigate = useNavigate();
  const { qrCredentials, menuItems } = useCustomerSession();
  const { addItem } = useCustomerCart();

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
          setErrorMessage(err?.message || 'This menu item is currently unavailable.');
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

  const totalLinePaise = ((item?.pricePaise || 0) + addOnsTotalPaise) * quantity;
  const isSoldOut = !item || item.availability !== 'Available';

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
        <div className="w-full max-w-[440px] flex flex-col" aria-label="Loading dish">
          <div className="w-full aspect-[4/3] skeleton" />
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
          <h1 className="font-display font-semibold text-[26px] text-text">Dish unavailable</h1>
          <p className="font-sans text-[14px] leading-[22px] text-muted">
            {errorMessage || 'This item could not be found on the active menu.'}
          </p>
          <Link to="/customer/menu" className="mt-2 h-12 px-6 inline-flex items-center rounded-full bg-primary text-surface font-sans font-semibold text-[14px]">
            Back to menu
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="relative w-full max-w-[440px] min-h-dvh bg-background flex flex-col">
        <div className="relative w-full aspect-[4/3] overflow-hidden bg-secondary">
          <MenuImage
            as={motion.img}
            eager
            src={item.image}
            alt={item.name}
            initial={{ scale: 1.1 }}
            animate={{ scale: 1 }}
            transition={{ duration: 0.9, ease: EASE_OUT }}
            className={`w-full h-full object-cover ${isSoldOut ? 'grayscale' : ''}`}
          />
          <div className="absolute inset-x-0 top-0 h-24 bg-gradient-to-b from-text/40 to-transparent" />
          <Link
            to="/customer/menu"
            aria-label="Back to menu"
            className="absolute left-4 top-4 w-10 h-10 rounded-full bg-surface/95 text-text shadow-card flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            <ChevronLeft className="w-5 h-5" />
          </Link>
        </div>

        <motion.main
          variants={listContainer}
          initial="initial"
          animate="animate"
          className="relative -mt-6 flex-1 rounded-t-xl bg-background px-5 pt-6 pb-6 flex flex-col gap-5"
        >
          <motion.div variants={listItem} className="flex flex-col gap-2">
            <div className="flex items-center gap-2 font-sans text-[12px] text-muted">
              {item.dietType && (
                <span className="inline-flex items-center gap-1.5">
                  <DietMark type={item.dietType} size={13} />
                  {DIET_TEXT[item.dietType]}
                </span>
              )}
              {item.dietType && item.categoryName && <span aria-hidden="true">·</span>}
              {item.categoryName && <span>{item.categoryName}</span>}
            </div>
            <div className="flex items-start justify-between gap-3">
              <h1 className="font-display font-semibold text-[28px] leading-[34px] text-text">{item.name}</h1>
              <span className="font-sans font-semibold text-[20px] leading-[34px] text-primary whitespace-nowrap tabular">
                {formatPaise(item.pricePaise)}
              </span>
            </div>
            <p className="font-sans text-[14.5px] leading-[23px] text-muted">
              {item.fullDescription || item.description}
            </p>
          </motion.div>

          {isSoldOut && (
            <motion.p variants={listItem} className="rounded-md bg-warning px-4 py-3 font-sans text-[13px] font-semibold text-danger">
              Sold out right now — check back a little later.
            </motion.p>
          )}

          {item.badges?.length > 0 && (
            <motion.div variants={listItem} className="flex flex-wrap items-center gap-2">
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
            <motion.section variants={listItem} className="flex flex-col gap-2" aria-label="Make it yours">
              <div className="flex items-baseline justify-between">
                <h2 className="font-display font-semibold text-[18px] text-text">Make it yours</h2>
                <span className="font-sans text-[12px] text-muted">Optional</span>
              </div>
              <div className="bg-surface rounded-lg shadow-card divide-y divide-border overflow-hidden">
                {item.addOns.map((addOn) => {
                  const isSelected = selectedAddOns.includes(addOn.id);
                  return (
                    <button
                      key={addOn.id}
                      type="button"
                      disabled={isSoldOut}
                      onClick={() => toggleAddOn(addOn.id)}
                      aria-pressed={isSelected}
                      className="w-full flex items-center gap-3 px-4 py-3.5 text-left hover:bg-background transition-colors focus:outline-none focus-visible:bg-background disabled:opacity-50"
                    >
                      <motion.span
                        animate={{ scale: isSelected ? [1, 1.2, 1] : 1 }}
                        transition={{ duration: 0.25 }}
                        className={`w-5 h-5 rounded-[6px] border-2 flex items-center justify-center transition-colors ${
                          isSelected ? 'bg-primary border-primary text-surface' : 'border-border bg-surface'
                        }`}
                      >
                        {isSelected && <Check className="w-3.5 h-3.5" strokeWidth={3} />}
                      </motion.span>
                      <span className="flex-1 font-sans text-[14px] text-text">{addOn.label}</span>
                      <span className="font-sans text-[14px] text-muted tabular">+ {formatPaise(addOn.pricePaise)}</span>
                    </button>
                  );
                })}
              </div>
            </motion.section>
          )}

          <motion.div variants={listItem} className="flex flex-col gap-2">
            <label htmlFor="special-instructions" className="font-display font-semibold text-[18px] text-text">
              Note for the kitchen
            </label>
            <textarea
              id="special-instructions"
              rows={2}
              maxLength={250}
              disabled={isSoldOut}
              value={specialInstructions}
              onChange={(e) => setSpecialInstructions(e.target.value)}
              placeholder="e.g. No chilli, extra hot, allergy info…"
              className="w-full bg-surface rounded-lg shadow-card p-4 font-sans text-[14px] leading-[21px] text-text placeholder:text-muted resize-none focus:outline-none focus:ring-2 focus:ring-primary disabled:opacity-50"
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
              animate={addedFeedback ? { backgroundColor: '#2F7D32' } : { backgroundColor: '#3B2A20' }}
              className="flex-1 h-12 rounded-full text-surface font-sans font-semibold text-[14px] px-5 flex items-center justify-between gap-3 shadow-lift disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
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
                  {isSoldOut ? 'Sold out' : addedFeedback ? 'Added!' : 'Add to cart'}
                </motion.span>
              </AnimatePresence>
              <span className="tabular">{formatPaise(totalLinePaise)}</span>
            </motion.button>
          </div>
        </footer>
      </div>
    </div>
  );
}

export default function CustomerFoodDetailsPage() {
  return (
    <CustomerQrGuard>
      <FoodDetailsContent />
    </CustomerQrGuard>
  );
}
