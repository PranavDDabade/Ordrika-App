import { motion } from 'framer-motion';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import SteamingCup from './SteamingCup.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';

export default function SeasonalPromoCard({ promo }) {
  const { seasonalPromo } = useCustomerSession();
  const t = useT();
  const activePromo = promo || seasonalPromo;

  if (!activePromo?.title) {
    return null;
  }

  return (
    <motion.section
      aria-label="Seasonal promotion"
      initial={{ opacity: 0, scale: 0.98 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, delay: 0.1 }}
      className="relative w-full overflow-hidden rounded-lg bg-primary px-5 py-4 flex items-center gap-4"
    >
      <span
        aria-hidden="true"
        className="absolute -right-10 -top-12 w-40 h-40 rounded-full bg-mocha/25"
      />
      <span
        aria-hidden="true"
        className="absolute right-10 -bottom-16 w-28 h-28 rounded-full bg-mocha/15"
      />
      <div className="relative flex-1 min-w-0 flex flex-col gap-1">
        <span className="font-sans font-semibold text-[11px] uppercase tracking-[0.14em] text-secondary/80">
          {t('promo.special')}
        </span>
        <h3 className="font-display font-semibold text-[20px] leading-[26px] text-surface">
          {activePromo.title}
        </h3>
        {activePromo.subtitle && (
          <p className="font-sans text-[13px] leading-[19px] text-secondary">{activePromo.subtitle}</p>
        )}
      </div>
      <SteamingCup size={64} className="relative shrink-0" />
    </motion.section>
  );
}
