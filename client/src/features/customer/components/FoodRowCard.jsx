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
 * Menu row: photo, diet mark, name, description and price. The Add button morphs into a
 * quantity stepper once the plain (no add-on) version of the dish is in the cart.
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
      className={`w-full bg-surface rounded-lg p-3 flex gap-3 shadow-card ${isSoldOut ? 'opacity-80' : ''}`}
    >
      <Link
        to={detailsHref}
        aria-label={t('food.viewAria', { name: item.name })}
        className="relative shrink-0 w-[96px] h-[96px] rounded-md overflow-hidden bg-secondary focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        <MenuImage
          as={motion.img}
          src={item.image}
          alt=""
          whileHover={{ scale: 1.06 }}
          transition={{ duration: 0.4 }}
          className={`w-full h-full object-cover ${isSoldOut ? 'grayscale' : ''}`}
        />
        {item.isPopular && !isSoldOut && (
          <span className="absolute left-1.5 top-1.5 px-1.5 py-0.5 rounded-full bg-surface/95 font-sans font-semibold text-[10px] leading-[14px] text-mocha-deep">
            {t('food.popular')}
          </span>
        )}
        {isSoldOut && (
          <span className="absolute inset-x-0 bottom-0 py-1 bg-text/70 text-center font-sans font-semibold text-[11px] text-surface">
            {t('food.soldOut')}
          </span>
        )}
      </Link>

      <div className="flex-1 min-w-0 flex flex-col">
        <Link
          to={detailsHref}
          className="min-w-0 flex flex-col gap-1 rounded-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
        >
          <div className="flex items-start gap-1.5">
            <DietMark type={item.dietType} className="mt-[4px]" />
            <h3 className="font-sans font-semibold text-[15px] leading-[21px] text-text line-clamp-2">
              {item.name}
            </h3>
          </div>
          {item.description && (
            <p className="font-sans text-[12.5px] leading-[18px] text-muted line-clamp-2">
              {item.description}
            </p>
          )}
        </Link>

        <div className="mt-auto pt-2 flex items-end justify-between gap-2">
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

          <AnimatePresence mode="popLayout" initial={false}>
            {isSoldOut ? (
              <motion.span
                key="soldout"
                className="px-3 py-2 rounded-full bg-background font-sans text-[12px] font-medium text-muted"
              >
                {t('food.unavailable')}
              </motion.span>
            ) : baseQuantity > 0 ? (
              <motion.div
                key="stepper"
                initial={{ scale: 0.7, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.7, opacity: 0 }}
                transition={springSnappy}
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
                className="h-8 pl-2.5 pr-3.5 rounded-full bg-secondary text-primary font-sans font-semibold text-[13px] inline-flex items-center gap-1 hover:bg-primary hover:text-surface transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <Plus className="w-4 h-4" strokeWidth={2.5} />
                {t('food.add')}
              </motion.button>
            )}
          </AnimatePresence>
        </div>
      </div>
    </motion.article>
  );
});

export default FoodRowCard;
