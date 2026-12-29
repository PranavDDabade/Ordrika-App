import { useEffect, useRef } from 'react';
import { useT } from '../../../i18n/I18nProvider.jsx';
import { motion } from 'framer-motion';
import { LayoutGrid } from 'lucide-react';
import MenuImage from '../../../shared/components/MenuImage.jsx';

/**
 * Horizontally scrolling category chips. The active pill glides between chips
 * (shared layout animation) and the selected chip is scrolled into view.
 * With `withPhotos` each chip is a tall tile showing `category.image` as a round photo.
 */
export default function CategoryBadges({ categories, activeCategory, onSelect, layoutGroup = 'menu-cats', withPhotos = false }) {
  const t = useT();
  const refs = useRef({});

  useEffect(() => {
    const el = refs.current[activeCategory];
    if (el?.scrollIntoView) {
      el.scrollIntoView({ behavior: 'smooth', inline: 'center', block: 'nearest' });
    }
  }, [activeCategory]);

  return (
    <nav aria-label={t('aria.categories')} className="-mx-5 px-5 overflow-x-auto scrollbar-none">
      <div className="flex items-center gap-2 w-max py-1">
        {categories.map((category) => {
          const isActive = category.id === activeCategory;
          return (
            <button
              key={category.id}
              ref={(el) => {
                refs.current[category.id] = el;
              }}
              type="button"
              onClick={() => onSelect(category.id)}
              aria-pressed={isActive}
              className={`relative ${
                withPhotos
                  ? 'w-[76px] self-stretch px-1.5 pt-1.5 pb-2.5 rounded-[38px] flex flex-col items-center gap-1.5 text-[12px] leading-[15px]'
                  : 'px-4 py-2 rounded-full text-[13px] leading-[18px] whitespace-nowrap'
              } font-sans font-medium transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                isActive ? 'text-surface' : 'text-text bg-surface shadow-card hover:text-primary'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId={`${layoutGroup}-pill`}
                  className={`absolute inset-0 bg-primary ${withPhotos ? 'rounded-[38px]' : 'rounded-full'}`}
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
              )}
              {withPhotos && (
                <span className="relative w-16 h-16 shrink-0 rounded-full overflow-hidden bg-secondary text-primary flex items-center justify-center">
                  {category.image ? (
                    <MenuImage src={category.image} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <LayoutGrid className="w-5 h-5" aria-hidden="true" />
                  )}
                </span>
              )}
              <span className={`relative ${withPhotos ? 'w-full my-auto text-center line-clamp-2 break-words' : ''}`}>
                {category.name}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
