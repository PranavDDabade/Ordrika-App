import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { ArrowRight, Check, Clock, Wifi } from 'lucide-react';
import { guestLabel } from '../../../i18n/guestText.js';
import welcomeCafeImg from '../../../assets/images/welcome-cafe.webp';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';
import { EASE_OUT, listContainer, listItem } from '../components/motion.js';
import CafeLogo from '../components/CafeLogo.jsx';
import LanguageSwitch from '../components/LanguageSwitch.jsx';
import { useT } from '../../../i18n/I18nProvider.jsx';

function WelcomeContent() {
  const navigate = useNavigate();
  const { cafe, table } = useCustomerSession();
  const [wifiCopied, setWifiCopied] = useState(false);
  const t = useT();

  const tableLabel = table?.number ? t('common.table', { n: table.number }) : t('common.yourTable');
  const openState = cafe?.openState || {};
  const isOpen = openState.isOpen !== false;
  const statusLabel = isOpen ? guestLabel(openState.openUntilLabel, t) || t('welcome.openNow') : t('welcome.closed');
  const hours = openState.businessHours || {};
  const wifiName = cafe?.wifi?.enabled ? cafe.wifi.networkName : null;

  const handleCopyWifi = () => {
    if (!wifiName) return;
    navigator.clipboard?.writeText?.(wifiName).catch(() => {});
    setWifiCopied(true);
    window.setTimeout(() => setWifiCopied(false), 1600);
  };

  return (
    <div className="min-h-dvh w-full bg-primary flex justify-center">
      <div className="relative w-full max-w-[440px] min-h-dvh flex flex-col overflow-hidden">
        <motion.div
          initial={{ scale: 1.12, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          transition={{ duration: 1.1, ease: EASE_OUT }}
          className="absolute inset-x-0 top-0 h-[58dvh]"
        >
          <img
            src={welcomeCafeImg}
            alt={`${cafe?.name || 'Cafe'} interior`}
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-b from-primary/30 via-primary/10 to-primary" />
        </motion.div>

        <div className="absolute right-4 top-4 z-10">
          <LanguageSwitch tone="dark" />
        </div>

        <motion.div
          variants={listContainer}
          initial="initial"
          animate="animate"
          className="relative mt-auto px-6 pt-[44dvh] pb-safe flex flex-col gap-4"
        >
          <motion.span
            variants={listItem}
            className="self-start inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-surface/15 backdrop-blur-md font-sans font-medium text-[12px] text-surface"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-secondary" aria-hidden="true" />
            {t('welcome.youreAt', { table: tableLabel })}
            {table?.area ? ` · ${table.area}` : ''}
          </motion.span>

          <motion.div variants={listItem} className="flex items-end gap-3">
            {cafe?.branding?.logoUrl && <CafeLogo cafe={cafe} size={64} className="shadow-lift" />}
            <div className="min-w-0 flex flex-col gap-1">
              <p className="font-sans font-semibold text-[12px] uppercase tracking-[0.16em] text-secondary/80">
                {t('welcome.welcomeTo')}
              </p>
              <h1 className="font-display font-semibold text-[40px] leading-[44px] text-surface">
                {cafe?.name || 'CafeFlow'}
              </h1>
            </div>
          </motion.div>

          <motion.p variants={listItem} className="font-sans text-[15px] leading-[23px] text-secondary">
            {t('welcome.defaultSubtitle')}
          </motion.p>

          <motion.div variants={listItem} className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full font-sans text-[12px] font-medium ${
                isOpen ? 'bg-surface/10 text-surface' : 'bg-warning text-danger'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              {statusLabel}
            </span>
            {wifiName && (
              <button
                type="button"
                onClick={handleCopyWifi}
                aria-label={`Copy Wi-Fi network name ${wifiName}`}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-surface/10 text-surface font-sans text-[12px] font-medium hover:bg-surface/20 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
              >
                {wifiCopied ? <Check className="w-3.5 h-3.5" /> : <Wifi className="w-3.5 h-3.5" />}
                {wifiCopied ? t('welcome.copied') : wifiName}
              </button>
            )}
          </motion.div>

          {(hours.weekday || hours.weekend) && (
            <motion.p variants={listItem} className="font-sans text-[12px] text-secondary/80">
              {t('welcome.hours', { weekday: hours.weekday || '—', weekend: hours.weekend || '—' })}
            </motion.p>
          )}

          {!isOpen && (
            <motion.p
              variants={listItem}
              className="rounded-md bg-warning px-3 py-2.5 font-sans text-[13px] leading-[19px] text-text"
            >
              {t('welcome.closedNote')}
            </motion.p>
          )}

          <motion.button
            variants={listItem}
            type="button"
            onClick={() => navigate('/customer/menu')}
            whileTap={{ scale: 0.98 }}
            className="group mt-2 mb-2 h-14 w-full rounded-full bg-secondary text-primary font-sans font-semibold text-[15px] inline-flex items-center justify-center gap-2 shadow-lift focus:outline-none focus-visible:ring-2 focus-visible:ring-surface focus-visible:ring-offset-2 focus-visible:ring-offset-primary"
          >
            {t('welcome.explore')}
            <ArrowRight className="w-5 h-5 transition-transform group-hover:translate-x-1" />
          </motion.button>

          <motion.p variants={listItem} className="text-center font-sans text-[12px] text-secondary/70">
            {t('welcome.tagline')}
          </motion.p>
          <motion.div variants={listItem} className="text-center pb-2">
            <Link
              to="/customer/privacy"
              className="inline-block px-2 py-1.5 rounded-sm font-sans text-[12px] text-secondary underline underline-offset-2 focus:outline-none focus-visible:ring-2 focus-visible:ring-secondary"
            >
              {t('privacy.link')}
            </Link>
          </motion.div>
        </motion.div>
      </div>
    </div>
  );
}

export default function CustomerWelcomePage() {
  return (
    <CustomerQrGuard>
      <WelcomeContent />
    </CustomerQrGuard>
  );
}
