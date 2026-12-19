import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import DeviceStatusBar from '../../../shared/components/DeviceStatusBar';
import welcomeCafeImg from '../../../assets/images/welcome-cafe.jpg';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import CustomerQrGuard from '../components/CustomerQrGuard.jsx';

function WelcomeContent() {
  const navigate = useNavigate();
  const { cafe, table } = useCustomerSession();
  const [wifiCopied, setWifiCopied] = useState(false);

  const cafeUpper = (cafe?.name || 'CafeFlow').toUpperCase();
  const tableUpper = table?.number ? `TABLE ${table.number}` : 'TABLE';
  const tableLabel = table?.label || (table?.number ? `Table ${table.number}` : 'your table');
  const openState = cafe?.openState || {};
  const isOpen = openState.isOpen !== false;
  const statusLabel = isOpen
    ? openState.openUntilLabel || openState.businessHours?.weekday || 'Open now'
    : 'Currently closed';

  const wifiName = cafe?.wifi?.enabled ? cafe.wifi.networkName : null;

  const handleCopyWifi = () => {
    if (!wifiName) return;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(wifiName).catch(() => {});
    }
    setWifiCopied(true);
    window.setTimeout(() => setWifiCopied(false), 1500);
  };

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <DeviceStatusBar />

        <header className="w-full px-6 pt-3 pb-5 flex flex-col items-start gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-primary whitespace-pre">
            {`${cafeUpper}  /  ${tableUpper}`}
          </p>
          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            {cafe?.welcomeMessage?.headline || 'Good food. Great moments.'}
          </h1>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col items-start gap-4">
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.28, ease: 'easeOut' }}
            className="w-full overflow-hidden rounded-lg"
          >
            <img
              src={welcomeCafeImg}
              alt={`${cafe?.name || 'Cafe'} sunlit interior`}
              className="w-full aspect-[3/2] max-h-[220px] object-cover block"
            />
          </motion.div>

          <span className="px-3 py-1 rounded-sm bg-secondary text-primary font-sans font-normal text-[12px] leading-[18px]">
            You&apos;re seated at {tableLabel}
            {table?.area ? ` · ${table.area}` : ''}
          </span>

          <h2 className="font-heading font-bold text-[24px] leading-[30px] text-text">
            A little pause,
            <br />
            a lot of flavor.
          </h2>

          <p className="font-sans font-normal text-[14px] leading-[22px] text-muted">
            {cafe?.welcomeMessage?.subtitle ||
              'Seasonal plates, thoughtfully brewed coffee, and something sweet. Made fresh, just for you.'}
          </p>

          <div className="flex flex-wrap items-center gap-4 font-sans font-normal text-[12px] leading-[18px]">
            <span className={isOpen ? 'text-text' : 'text-danger font-semibold'}>
              {statusLabel}
            </span>
            {wifiName && (
              <button
                type="button"
                onClick={handleCopyWifi}
                aria-label={`Copy guest Wi-Fi password ${wifiName}`}
                className="text-muted hover:text-text transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary rounded-sm"
              >
                {wifiCopied ? `Wi-Fi: ${wifiName} (Copied)` : `Wi-Fi: ${wifiName}`}
              </button>
            )}
          </div>

          {!isOpen && (
            <div className="w-full rounded-md bg-warning p-3 font-sans text-[12px] leading-[18px] text-text">
              This cafe is currently closed or paused for new orders. You can still browse the menu.
            </div>
          )}
        </main>

        <footer className="sticky bottom-0 z-20 w-full bg-surface p-6 flex flex-col items-start gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            No app. No waiting. Just scan, order, enjoy.
          </p>

          <motion.button
            type="button"
            onClick={() => navigate('/customer/menu')}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="w-full bg-accent text-text rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Explore the menu
          </motion.button>
        </footer>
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
