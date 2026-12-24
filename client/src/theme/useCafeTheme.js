import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { applyThemeToDocument, resetDocumentTheme, resolveThemeColors } from './themes.js';

/** Sent by the admin Branding panel after a save, so staff screens recolour at once. */
export const BRANDING_EVENT = 'cafeflow:branding-updated';
const STAFF_PATHS = ['/admin', '/subscription', '/kitchen', '/waiter'];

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
 * Paints the document in the cafe's palette while `enabled`, and restores the default
 * CafeFlow palette when it stops being enabled (so pages that use no theme get the default).
 */
export function useCafeTheme(branding, enabled) {
  const effective = enabled ? branding || readCachedBranding() : null;
  const key = effective
    ? `${effective.themeId}|${effective.customColors?.primary || ''}|${effective.customColors?.accent || ''}`
    : '';

  useEffect(() => {
    if (!effective) return undefined;
    applyThemeToDocument(resolveThemeColors(effective));
    if (branding) {
      try {
        window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(branding));
      } catch {
        /* storage blocked: theme still applies for this visit */
      }
    }
    return () => resetDocumentTheme();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/**
 * Admin, kitchen and waiter screens wear the signed-in staff member's cafe palette.
 * Branding comes with the login session and updates live when the owner saves new colours.
 */
export function useStaffCafeTheme() {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [saved, setSaved] = useState(null);
  const cafeId = user?.cafe?.id || user?.cafeId || '';

  useEffect(() => setSaved(null), [cafeId]);
  useEffect(() => {
    const onUpdate = (event) => event.detail && setSaved(event.detail);
    window.addEventListener(BRANDING_EVENT, onUpdate);
    return () => window.removeEventListener(BRANDING_EVENT, onUpdate);
  }, []);

  const onStaffScreen = STAFF_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
  const branding = saved || user?.cafe?.branding || null;
  const effective = onStaffScreen && branding ? branding : null;
  const key = effective
    ? `${effective.themeId}|${effective.customColors?.primary || ''}|${effective.customColors?.accent || ''}`
    : '';

  useEffect(() => {
    if (!effective) return undefined;
    applyThemeToDocument(resolveThemeColors(effective));
    return () => resetDocumentTheme();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}

/** Mount once inside the router and auth provider. */
export function StaffThemeSync() {
  useStaffCafeTheme();
  return null;
}
