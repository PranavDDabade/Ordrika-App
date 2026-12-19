import { motion } from 'framer-motion';

export default function CategoryBadges({ categories, activeCategory, onSelect }) {
  return (
    <nav aria-label="Menu categories" className="w-full flex items-start gap-2 flex-wrap shrink-0">
      {categories.map((category) => {
        const key = typeof category === 'string' ? category : category.id;
        const label = typeof category === 'string' ? category : category.name;
        const isActive = key === activeCategory;
        return (
          <motion.button
            key={key}
            type="button"
            onClick={() => onSelect(key)}
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.96 }}
            transition={{ duration: 0.15 }}
            aria-pressed={isActive}
            className={`px-3 py-1 rounded-sm font-sans font-normal text-[12px] leading-[18px] whitespace-nowrap transition-colors ${
              isActive
                ? 'bg-secondary text-primary'
                : 'bg-warning text-text'
            }`}
          >
            {label}
          </motion.button>
        );
      })}
    </nav>
  );
}
