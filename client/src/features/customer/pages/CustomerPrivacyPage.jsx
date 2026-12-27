import { useState } from 'react';
import { Check, Smartphone } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { readGuestDetails, writeGuestDetails } from '../../../utils/customerStorage.js';
import CustomerShell from '../components/CustomerShell.jsx';
import CustomerTopBar from '../components/CustomerTopBar.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';

const SECTIONS = ['collect', 'why', 'offers', 'who', 'keep', 'remove', 'phone'];

/** What the cafe does with a guest's details. Also shown over the checkout page. */
export function PrivacyNotice({ cafe }) {
  const t = useT();
  const cafeName = cafe?.name || t('privacy.thisCafe');
  const contact = [cafe?.phone, cafe?.address || cafe?.location].filter(Boolean).join(' · ');

  return (
    <div className="flex flex-col gap-5 pb-4">
      <p className="font-sans text-[14px] leading-[22px] text-muted">{t('privacy.intro', { cafe: cafeName })}</p>
      {SECTIONS.map((section) => (
        <section key={section} className="flex flex-col gap-1">
          <h2 className="font-display font-semibold text-[17px] leading-[24px] text-text">
            {t(`privacy.${section}Title`)}
          </h2>
          <p className="font-sans text-[14px] leading-[22px] text-text">{t(`privacy.${section}Body`)}</p>
          {section === 'remove' && contact && (
            <p className="font-sans font-semibold text-[14px] leading-[22px] text-text">
              {cafeName} · {contact}
            </p>
          )}
        </section>
      ))}
    </div>
  );
}

export default function CustomerPrivacyPage() {
  const { cafe } = useCustomerSession();
  const t = useT();
  const [hasDetails, setHasDetails] = useState(() => Boolean(readGuestDetails().name));
  const [forgotten, setForgotten] = useState(false);

  const forget = () => {
    writeGuestDetails({});
    setHasDetails(false);
    setForgotten(true);
  };

  return (
    <CustomerShell header={<CustomerTopBar backTo="/customer/welcome" />}>
      <h1 className="font-display font-semibold text-[30px] leading-[36px] text-text">{t('privacy.title')}</h1>
      <PrivacyNotice cafe={cafe} />
      {hasDetails && (
        <button
          type="button"
          onClick={forget}
          className="self-start h-12 px-5 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] inline-flex items-center gap-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-mocha focus-visible:ring-offset-2"
        >
          <Smartphone className="w-4 h-4" aria-hidden="true" />
          {t('privacy.forget')}
        </button>
      )}
      <p role="status" className="font-sans text-[14px] text-text">
        {forgotten && (
          <span className="inline-flex items-center gap-1.5">
            <Check className="w-4 h-4 text-success" aria-hidden="true" />
            {t('privacy.forgotten')}
          </span>
        )}
      </p>
    </CustomerShell>
  );
}
