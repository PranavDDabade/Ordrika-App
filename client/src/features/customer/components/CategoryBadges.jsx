import { useEffect, useRef } from 'react';
import { useT } from '../../../i18n/I18nProvider.jsx';
import { motion } from 'framer-motion';

/**
 * Horizontally scrolling category chips. The active pill glides between chips
 * (shared layout animation) and the selected chip is scrolled into view.
 */
export default function CategoryBadges({ categories, activeCategory, onSelect, layoutGroup = 'menu-cats' }) {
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
              className={`relative px-4 py-2 rounded-full font-sans font-medium text-[13px] leading-[18px] whitespace-nowrap transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                isActive ? 'text-surface' : 'text-text bg-surface shadow-card hover:text-primary'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId={`${layoutGroup}-pill`}
                  className="absolute inset-0 rounded-full bg-primary"
                  transition={{ type: 'spring', stiffness: 420, damping: 34 }}
                />
              )}
              <span className="relative">{category.name}</span>
            </button>
          );
        })}
      </div>
    </nav>
  );
}
