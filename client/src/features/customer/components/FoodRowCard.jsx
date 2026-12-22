import { useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { Check } from 'lucide-react';
import MenuImage from '../../../shared/components/MenuImage.jsx';
import { formatPaise } from '../../../utils/currency.js';

export default function FoodRowCard({ item, index, quantityInCart = 0, onAdd }) {
  const [justAdded, setJustAdded] = useState(false);
  const isSoldOut = item.availability !== 'Available';

  const handleAdd = () => {
    if (isSoldOut) return;
    const added = onAdd(item);
    if (added !== false) {
      setJustAdded(true);
      window.setTimeout(() => {
        setJustAdded(false);
      }, 800);
    }
  };

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -6 }}
      transition={{ duration: 0.22, delay: Math.min(index, 8) * 0.04, ease: 'easeOut' }}
      className={`w-full bg-surface rounded-lg p-3 flex items-start gap-3 min-h-[116px] shrink-0 ${
        isSoldOut ? 'opacity-75' : ''
      }`}
    >
      <Link
        to={`/customer/menu/${item.id}`}
        aria-label={`View details for ${item.name}`}
        className="shrink-0 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <MenuImage
          src={item.image}
          alt={item.name}
          className="w-[88px] h-[88px] rounded-md object-cover block"
        />
      </Link>

      <div className="flex-1 min-w-0 flex flex-col items-start gap-1">
        <Link
          to={`/customer/menu/${item.id}`}
          className="w-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
        >
          <div className="w-full flex items-center justify-between gap-2">
            <h3 className="font-heading font-semibold text-[16px] leading-[24px] text-text hover:text-primary transition-colors truncate">
              {item.name}
            </h3>
            {isSoldOut ? (
              <span className="px-2 py-0.5 rounded-sm bg-warning font-sans font-normal text-[11px] leading-[16px] text-danger whitespace-nowrap shrink-0">
                Sold out
              </span>
            ) : quantityInCart > 0 ? (
              <span className="px-2 py-0.5 rounded-sm bg-secondary font-sans font-semibold text-[11px] leading-[16px] text-primary whitespace-nowrap shrink-0">
                {quantityInCart} in cart
              </span>
            ) : null}
          </div>
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted w-full">
            {item.description}
          </p>
        </Link>

        <div className="w-full flex items-start justify-between gap-2">
          <span className="font-sans font-semibold text-[14px] leading-[20px] text-text whitespace-nowrap">
            {formatPaise(item.pricePaise)}
          </span>

          <motion.button
            type="button"
            onClick={handleAdd}
            disabled={isSoldOut}
            whileHover={isSoldOut ? undefined : { scale: 1.03 }}
            whileTap={isSoldOut ? undefined : { scale: 0.94 }}
            transition={{ duration: 0.14 }}
            aria-label={isSoldOut ? `${item.name} is sold out` : `Add ${item.name} to cart`}
            className={`bg-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] whitespace-nowrap shrink-0 flex items-center justify-center ${
              isSoldOut ? 'text-muted cursor-not-allowed' : 'text-primary'
            }`}
          >
            <AnimatePresence mode="wait" initial={false}>
              {isSoldOut ? (
                <span key="sold-out">Unavailable</span>
              ) : justAdded ? (
                <motion.span
                  key="added"
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={{ duration: 0.14 }}
                  className="inline-flex items-center gap-1"
                >
                  <Check className="w-3.5 h-3.5" />
                  Added
                </motion.span>
              ) : (
                <motion.span
                  key="add"
                  initial={{ opacity: 0, scale: 0.85 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.85 }}
                  transition={{ duration: 0.14 }}
                >
                  Add
                </motion.span>
              )}
            </AnimatePresence>
          </motion.button>
        </div>
      </div>
    </motion.article>
  );
}
