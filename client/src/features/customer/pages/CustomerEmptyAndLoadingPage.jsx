import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import DeviceStatusBar from '../../../shared/components/DeviceStatusBar';
import { CAFE_INFO } from '../data/menuData';

export default function CustomerEmptyAndLoadingPage() {
  const navigate = useNavigate();
  const [retrying, setRetrying] = useState(false);

  const handleRetry = () => {
    setRetrying(true);
    window.setTimeout(() => setRetrying(false), 1200);
  };

  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <div className="w-full max-w-[430px] min-h-dvh bg-background flex flex-col">
        <DeviceStatusBar />

        <header className="w-full px-6 pt-3 pb-4 flex flex-col items-start gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-primary whitespace-pre">
            {`${CAFE_INFO.name}  /  ${CAFE_INFO.table}`}
          </p>
          <h1 className="font-heading font-bold text-[28px] leading-[36px] text-text">
            A fresh start.
          </h1>
        </header>

        <main className="flex-1 px-6 pb-6 flex flex-col gap-4">
          <motion.section
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22 }}
            aria-label="Empty state"
            className="w-full bg-surface rounded-lg p-5 flex flex-col items-start gap-2"
          >
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
              Nothing here. Yet.
            </h2>
            <p className="font-sans font-normal text-[13px] leading-[20px] text-muted">
              Your next favorite is waiting on the menu. Add a little something to
              get started.
            </p>
            <motion.button
              type="button"
              onClick={() => navigate('/customer/menu')}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              className="mt-1 bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              Browse the menu
            </motion.button>
          </motion.section>

          <section className="w-full flex flex-col gap-2" aria-label="Loading state">
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
              Refreshing your menu
            </h2>
            <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
              Fetching today’s freshly made favorites…
            </p>

            <div className="w-full bg-surface rounded-lg p-3 flex items-center gap-3">
              <div className="w-16 h-16 rounded-md bg-border/80 animate-pulse shrink-0" />
              <div className="flex-1 h-16 rounded-md bg-border/80 animate-pulse" />
            </div>
          </section>

          <section
            aria-label="Offline alert"
            className="w-full bg-warning rounded-lg p-5 flex flex-col items-start gap-2"
          >
            <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
              You’re temporarily offline
            </h2>
            <p className="font-sans font-normal text-[13px] leading-[20px] text-muted">
              Your cart is safe. Reconnect to place your order.
            </p>
            <motion.button
              type="button"
              onClick={handleRetry}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.97 }}
              className="mt-1 bg-surface text-text rounded-md px-5 py-2.5 font-sans font-semibold text-[13px] leading-[18px] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
            >
              {retrying ? 'Reconnecting…' : 'Try again'}
            </motion.button>
          </section>
        </main>

        <footer className="sticky bottom-0 z-20 w-full bg-surface p-6 flex flex-col gap-2 shrink-0">
          <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
            CafeFlow · Ordering made effortless
          </p>

          <motion.button
            type="button"
            onClick={() => navigate('/customer/menu')}
            whileHover={{ scale: 1.01 }}
            whileTap={{ scale: 0.98 }}
            transition={{ duration: 0.14 }}
            className="w-full bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] text-center focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          >
            Back to menu
          </motion.button>
        </footer>
      </div>
    </div>
  );
}
