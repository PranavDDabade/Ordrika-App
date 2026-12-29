import { forwardRef } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Plus } from 'lucide-react';
import { formatPaise } from '../../../utils/currency.js';
import MenuImage from '../../../shared/components/MenuImage.jsx';
import DietMark from './DietMark.jsx';
import QuantityStepper from './QuantityStepper.jsx';
import { listItem, springSnappy } from './motion.js';
import { useT } from '../../../i18n/I18nProvider.jsx';

/**
 * Menu card for the two-column grid: round photo, name, one line of description and price. The
 * plus button morphs into a quantity stepper once the plain (no add-on) version is in the cart.
 */
const FoodRowCard = forwardRef(function FoodRowCard(
  { item, baseQuantity = 0, totalInCart = 0, onAdd, onDecrement },
  ref
) {
  const t = useT();
  const isSoldOut = item.availability !== 'Available';
  const detailsHref = `/customer/menu/${item.id}`;
  const customizedOnly = totalInCart > baseQuantity;

  return (
    <motion.article
      ref={ref}
      layout
      variants={listItem}
      initial="initial"
      animate="animate"
      exit="exit"
      className={`min-w-0 bg-surface rounded-[24px] p-3 flex flex-col shadow-card ${isSoldOut ? 'opacity-80' : ''}`}
    >
      <Link
        to={detailsHref}
        aria-label={t('food.viewAria', { name: item.name })}
        className="relative flex flex-col gap-1 rounded-[18px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <span className="w-[86%] aspect-square mx-auto mt-1 mb-2 rounded-full overflow-hidden bg-secondary shadow-card">
          <MenuImage
            as={motion.img}
            src={item.image}
            alt=""
            whileHover={{ scale: 1.06 }}
            transition={{ duration: 0.4 }}
            className={`w-full h-full object-cover ${isSoldOut ? 'grayscale' : ''}`}
          />
        </span>
        {isSoldOut ? (
          <span className="absolute left-0 top-0 px-2 py-0.5 rounded-full bg-text font-sans font-semibold text-[11px] leading-[16px] text-surface">
            {t('food.soldOut')}
          </span>
        ) : item.isPopular ? (
          <span className="absolute left-0 top-0 px-2 py-0.5 rounded-full bg-surface shadow-card font-sans font-semibold text-[11px] leading-[16px] text-text">
            {t('food.popular')}
          </span>
        ) : null}
        <span className="flex items-start gap-1.5">
          <h3 className="flex-1 min-w-0 font-sans font-semibold text-[14px] leading-[19px] text-text line-clamp-2 break-words">
            {item.name}
          </h3>
          <DietMark type={item.dietType} className="mt-[3px]" />
        </span>
        {item.description && (
          <span className="font-sans text-[12px] leading-[17px] text-muted line-clamp-1">{item.description}</span>
        )}
      </Link>

      {/* Wraps on narrow phones, where a long price and the stepper don't fit side by side */}
      <div className="mt-auto pt-2 min-h-[52px] flex flex-wrap items-center justify-between gap-x-1 gap-y-1.5">
        <div className="flex flex-col">
          <span className="font-sans font-semibold text-[15px] leading-[20px] text-text tabular">
            {formatPaise(item.pricePaise)}
          </span>
          {customizedOnly ? (
            <span className="font-sans text-[11px] leading-[15px] text-mocha-deep">
              {t('food.inCart', { n: totalInCart })}
            </span>
          ) : item.lowStock && !isSoldOut ? (
            <span className="font-sans font-medium text-[11px] leading-[15px] text-danger">
              {t('food.fewLeft', { n: item.lowStock })}
            </span>
          ) : null}
        </div>

        {!isSoldOut && (
          <AnimatePresence mode="popLayout" initial={false}>
            {baseQuantity > 0 ? (
              <motion.div
                key="stepper"
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.7, opacity: 0 }}
                transition={springSnappy}
                className="ml-auto"
              >
                <QuantityStepper
                  size="sm"
                  value={baseQuantity}
                  label={item.name}
                  onIncrement={() => onAdd(item)}
                  onDecrement={() => onDecrement(item.id)}
                />
              </motion.div>
            ) : (
              <motion.button
                key="add"
                type="button"
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.7, opacity: 0 }}
                transition={springSnappy}
                whileTap={{ scale: 0.9 }}
                onClick={() => onAdd(item)}
                aria-label={t('food.addAria', { name: item.name })}
                className="ml-auto w-11 h-11 rounded-full bg-primary text-surface flex items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
              >
                <Plus className="w-5 h-5" strokeWidth={2.25} />
              </motion.button>
            )}
          </AnimatePresence>
        )}
      </div>
    </motion.article>
  );
});

export default FoodRowCard;
