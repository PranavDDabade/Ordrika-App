import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Check } from 'lucide-react';
import DeviceStatusBar from '../../../shared/components/DeviceStatusBar';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { getPublicMenuItem } from '../../../services/customerService.js';
import { formatPaise } from '../../../utils/currency.js';
import { useCustomerCart } from '../data/CustomerCartContext';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';

function FoodDetailsContent() {
  const { itemId } = useParams();
  const navigate = useNavigate();
  const { qrCredentials, table, menuItems } = useCustomerSession();
  const { addItem } = useCustomerCart();

  const cachedItem = useMemo(
    () =>
      (menuItems || []).find(
        (entry) => entry.id === itemId || entry.slug === itemId
      ) || null,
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
        if (!active) return;
        if (!cachedItem) {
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

  const addOnsTotalPaise = useMemo(() => {
    return (item?.addOns || [])
      .filter((a) => selectedAddOns.includes(a.id))
      .reduce((sum, a) => sum + a.pricePaise, 0);
  }, [item?.addOns, selectedAddOns]);

  const totalLinePaise = ((item?.pricePaise || 0) + addOnsTotalPaise) * quantity;
  const isSoldOut = !item || item.availability !== 'Available';

  const toggleAddOn = (addOnId) => {
    if (isSoldOut) return;
    setSelectedAddOns((prev) =>
      prev.includes(addOnId)
        ? prev.filter((id) => id !== addOnId)
        : [...prev, addOnId]
    );
  };

  const handleAddToCart = () => {
    if (!item || isSoldOut) return;
    const ok = addItem(item, {
      quantity,
      selectedAddOns,
      specialInstructions,
    });
    if (!ok) return;
    setAddedFeedback(true);
    window.setTimeout(() => {
      setAddedFeedback(false);
      navigate('/customer/menu');
    }, 650);
  };

  const tableUpper = table?.number ? `TABLE ${table.number}` : 'TABLE';

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <DeviceStatusBar />

        <header className="w-full px-6 pt-3 pb-4 flex flex-col items-start gap-2 shrink-0">
          <div className="flex items-center gap-2 font-sans font-normal text-[12px] leading-[18px] text-text whitespace-pre">
            <Link
              to="/customer/menu"
              className="hover:text-primary hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
            >
              Back to menu
            </Link>
            <span className="text-muted">/</span>
            <span className="text-primary">{tableUpper}</span>
          </div>

          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            Fresh from our kitchen
          </h1>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col items-start gap-4">
          {loading ? (
            <div className="w-full flex flex-col gap-3">
              <div className="w-full aspect-[3/2] max-h-[220px] rounded-lg bg-border/80 animate-pulse" />
              <div className="w-2/3 h-6 rounded-sm bg-border/80 animate-pulse" />
              <div className="w-full h-16 rounded-sm bg-border/80 animate-pulse" />
            </div>
          ) : errorMessage || !item ? (
            <div className="w-full bg-surface rounded-lg p-6 flex flex-col items-start gap-3">
              <h2 className="font-heading font-semibold text-[18px] leading-[24px] text-text">
                Item unavailable
              </h2>
              <p className="font-sans text-[14px] leading-[22px] text-muted">
                {errorMessage || 'This item could not be found on the active menu.'}
              </p>
              <Link
                to="/customer/menu"
                className="bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px]"
              >
                Back to menu
              </Link>
            </div>
          ) : (
            <>
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.25 }}
                className="w-full overflow-hidden rounded-lg"
              >
                <img
                  src={item.image}
                  alt={item.name}
                  className="w-full aspect-[3/2] max-h-[220px] object-cover block"
                />
              </motion.div>

              <div className="w-full flex items-baseline justify-between gap-3">
                <div className="flex flex-col gap-0.5 min-w-0">
                  {item.categoryName && (
                    <span className="font-sans text-[12px] leading-[18px] text-muted">
                      {item.categoryName}
                    </span>
                  )}
                  <h2 className="font-heading font-bold text-[20px] leading-[28px] text-text">
                    {item.name}
                  </h2>
                </div>
                <span className="font-heading font-bold text-[20px] leading-[28px] text-primary whitespace-nowrap">
                  {formatPaise(item.pricePaise)}
                </span>
              </div>

              {isSoldOut && (
                <div className="w-full rounded-md bg-warning p-3 font-sans text-[13px] leading-[18px] text-danger font-semibold">
                  Currently sold out — cannot be added to cart.
                </div>
              )}

              <p className="font-sans font-normal text-[14px] leading-[22px] text-muted">
                {item.fullDescription || item.description}
              </p>

              {item.badges?.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {item.badges.map((badge) => (
                    <span
                      key={badge.label}
                      className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] ${
                        badge.tone === 'secondary'
                          ? 'bg-secondary text-primary'
                          : 'bg-warning text-text'
                      }`}
                    >
                      {badge.label}
                    </span>
                  ))}
                </div>
              )}

              {item.addOns?.length > 0 && (
                <section className="w-full flex flex-col gap-2" aria-label="Make it yours">
                  <h3 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
                    Make it yours
                  </h3>

                  {item.addOns.map((addOn) => {
                    const isSelected = selectedAddOns.includes(addOn.id);
                    return (
                      <button
                        key={addOn.id}
                        type="button"
                        disabled={isSoldOut}
                        onClick={() => toggleAddOn(addOn.id)}
                        aria-pressed={isSelected}
                        className={`w-full flex items-center justify-between gap-3 py-1.5 px-2 -mx-2 rounded-sm text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50 ${
                          isSelected ? 'bg-secondary/60 text-primary' : 'hover:bg-surface/60 text-text'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2 font-sans font-normal text-[14px] leading-[22px]">
                          {isSelected && <Check className="w-4 h-4 text-primary shrink-0" />}
                          <span>{addOn.label}</span>
                        </span>
                        <span className="font-sans font-normal text-[14px] leading-[22px] whitespace-nowrap">
                          + {formatPaise(addOn.pricePaise)}
                        </span>
                      </button>
                    );
                  })}
                </section>
              )}

              <div className="w-full flex flex-col gap-2">
                <label
                  htmlFor="special-instructions"
                  className="font-heading font-semibold text-[14px] leading-[20px] text-text"
                >
                  Special instructions
                </label>
                <input
                  id="special-instructions"
                  type="text"
                  maxLength={250}
                  disabled={isSoldOut}
                  value={specialInstructions}
                  onChange={(e) => setSpecialInstructions(e.target.value)}
                  placeholder="e.g. No chili, please"
                  className="w-full bg-surface rounded-md p-4 font-sans font-normal text-[14px] leading-[22px] text-text placeholder:text-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-50"
                />
              </div>
            </>
          )}
        </main>

        {!loading && item && (
          <footer className="sticky bottom-0 z-20 w-full bg-surface px-6 py-5 flex flex-col gap-3 shrink-0">
            <div className="flex items-center gap-6">
              <span className="font-sans font-normal text-[12px] leading-[18px] text-muted">
                Quantity
              </span>
              <div className="inline-flex items-center gap-4 font-sans font-semibold text-[14px] leading-[20px] text-text">
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                  disabled={quantity <= 1 || isSoldOut}
                  aria-label="Decrease quantity"
                  className="w-7 h-7 rounded-sm flex items-center justify-center text-muted hover:text-text disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  −
                </button>
                <span className="min-w-[16px] text-center">{quantity}</span>
                <button
                  type="button"
                  onClick={() => setQuantity((q) => Math.min(50, q + 1))}
                  disabled={quantity >= 50 || isSoldOut}
                  aria-label="Increase quantity"
                  className="w-7 h-7 rounded-sm flex items-center justify-center text-muted hover:text-text disabled:opacity-40 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                >
                  +
                </button>
              </div>
            </div>

            <motion.button
              type="button"
              disabled={isSoldOut}
              onClick={handleAddToCart}
              whileHover={isSoldOut ? undefined : { scale: 1.01 }}
              whileTap={isSoldOut ? undefined : { scale: 0.98 }}
              transition={{ duration: 0.14 }}
              className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] flex items-center justify-center gap-12 min-[375px]:gap-[88px] disabled:opacity-50 disabled:cursor-not-allowed focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              <span>
                {isSoldOut ? 'Sold out' : addedFeedback ? 'Added to cart' : 'Add to cart'}
              </span>
              <span>{formatPaise(totalLinePaise)}</span>
            </motion.button>
          </footer>
        )}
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
