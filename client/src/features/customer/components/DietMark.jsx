import { useT } from '../../../i18n/I18nProvider.jsx';

const LABEL_KEYS = {
  veg: 'diet.vegFull',
  egg: 'diet.eggFull',
  non_veg: 'diet.nonVegFull',
};

/**
 * FSSAI-style diet symbol: a square outline with a dot (veg / egg) or a triangle (non-veg).
 */
export default function DietMark({ type, size = 14, className = '' }) {
  const t = useT();
  if (!LABEL_KEYS[type]) return null;
  const color =
    type === 'veg' ? 'text-diet-veg' : type === 'egg' ? 'text-diet-egg' : 'text-diet-nonveg';

  return (
    <span
      role="img"
      aria-label={t(LABEL_KEYS[type])}
      title={t(LABEL_KEYS[type])}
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
  { id: 'all', labelKey: 'diet.all' },
  { id: 'veg', labelKey: 'diet.veg' },
  { id: 'egg', labelKey: 'diet.egg' },
  { id: 'non_veg', labelKey: 'diet.non_veg' },
];
