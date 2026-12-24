import { useEffect } from 'react';
import { applyThemeToDocument, resetDocumentTheme, resolveThemeColors } from './themes.js';

const STORAGE_KEY = 'cafeflow.customer.branding';

/** Last cafe branding seen on this device, so the theme shows before the menu loads. */
export function readCachedBranding() {
  try {
    return JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    return null;
  }
}

/**
 * Paints the document in the cafe's palette while `enabled` (guest pages) and restores the
 * default CafeFlow palette everywhere else (staff screens, home page).
 */
export function useCafeTheme(branding, enabled) {
  const effective = enabled ? branding || readCachedBranding() : null;
  const key = effective
    ? `${effective.themeId}|${effective.customColors?.primary || ''}|${effective.customColors?.accent || ''}`
    : '';

  useEffect(() => {
    if (!effective) {
      resetDocumentTheme();
      return;
    }
    applyThemeToDocument(resolveThemeColors(effective));
    if (branding) {
      try {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(branding));
      } catch {
        /* storage blocked: theme still applies for this visit */
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
