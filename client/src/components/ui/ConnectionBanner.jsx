import { useCallback } from 'react';
import { useLocation } from 'react-router-dom';
import { WifiOff } from 'lucide-react';
import { translate, useI18n } from '../../i18n/I18nProvider.jsx';
import { useOnline } from '../../utils/connection.js';

const STAFF_PATHS = /^\/(admin|kitchen|waiter|platform|login|signup|subscription)/;

/** Texts shown on every screen: in the guest's language for guests, in English for staff. */
export function useScreenText() {
  const { lang } = useI18n();
  const { pathname } = useLocation();
  const shown = STAFF_PATHS.test(pathname) ? 'en' : lang;
  return useCallback((key) => translate(shown, key), [shown]);
}

/** Stays on top of every screen while the server can't be reached. */
export default function ConnectionBanner() {
  const text = useScreenText();
  const online = useOnline();
  return (
    <div role="status" className="sticky top-0 z-[70] w-full">
      {!online && (
        <p className="w-full bg-danger text-surface px-4 py-2.5 flex items-center justify-center gap-2 text-center font-sans font-semibold text-[13px] leading-[19px]">
          <WifiOff className="w-4 h-4 shrink-0" aria-hidden="true" />
          <span>{text('connection.lost')}</span>
        </p>
      )}
    </div>
  );
}
