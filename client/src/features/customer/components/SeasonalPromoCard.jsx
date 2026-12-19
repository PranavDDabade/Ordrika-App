import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';

export default function SeasonalPromoCard({ promo }) {
  const { seasonalPromo } = useCustomerSession();
  const activePromo = promo || seasonalPromo;

  if (!activePromo?.title) {
    return null;
  }

  return (
    <section
      aria-label="Seasonal promotion"
      className="w-full bg-primary rounded-lg p-3 flex flex-col items-start gap-1 shrink-0"
    >
      <h3 className="font-heading font-semibold text-[16px] leading-[24px] text-surface">
        {activePromo.title}
      </h3>
      {activePromo.subtitle && (
        <p className="font-sans font-normal text-[12px] leading-[18px] text-surface">
          {activePromo.subtitle}
        </p>
      )}
    </section>
  );
}
