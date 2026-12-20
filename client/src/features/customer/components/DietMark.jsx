const LABELS = {
  veg: 'Vegetarian',
  egg: 'Contains egg',
  non_veg: 'Non-vegetarian',
};

/**
 * FSSAI-style diet symbol: a square outline with a dot (veg / egg) or a triangle (non-veg).
 */
export default function DietMark({ type, size = 14, className = '' }) {
  if (!LABELS[type]) return null;
  const color =
    type === 'veg' ? 'text-diet-veg' : type === 'egg' ? 'text-diet-egg' : 'text-diet-nonveg';

  return (
    <span
      role="img"
      aria-label={LABELS[type]}
      title={LABELS[type]}
      className={`inline-flex shrink-0 ${color} ${className}`}
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true">
        <rect x="1" y="1" width="14" height="14" rx="2.5" fill="none" stroke="currentColor" strokeWidth="1.6" />
        {type === 'non_veg' ? (
          <path d="M8 4.2 12 11.4H4L8 4.2Z" fill="currentColor" />
        ) : (
          <circle cx="8" cy="8" r="3.4" fill="currentColor" />
        )}
      </svg>
    </span>
  );
}

export const DIET_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'veg', label: 'Veg' },
  { id: 'egg', label: 'Egg' },
  { id: 'non_veg', label: 'Non-veg' },
];
