import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useStaffSocket } from '../hooks/useStaffSocket.js';
import {
  DEFAULT_THEME_ID,
  applyThemeToDocument,
  resetDocumentTheme,
  resolveGuestThemeColors,
  resolveThemeColors,
} from './themes.js';

/** Sent by the admin Branding panel after a save, so staff screens recolour at once. */
export const BRANDING_EVENT = 'cafeflow:branding-updated';
const BRANDING_CHANNEL = 'cafeflow:branding';
const STAFF_PATHS = ['/admin', '/subscription', '/kitchen', '/waiter'];

const STORAGE_KEY = 'cafeflow.customer.branding';

/** Broadcasts a saved branding update to this tab and any other open Ordrika tabs in the browser. */
export function publishBrandingUpdate(branding, { cafeId = '', cafeSlug = '' } = {}) {
  if (!branding) return;
  window.dispatchEvent(new CustomEvent(BRANDING_EVENT, { detail: branding }));
  if (typeof BroadcastChannel === 'function') {
    try {
      const channel = new BroadcastChannel(BRANDING_CHANNEL);
      channel.postMessage({ branding, cafeId: String(cafeId || ''), cafeSlug: String(cafeSlug || '') });
      channel.close();
    } catch {
      /* BroadcastChannel unavailable in restricted browser contexts */
    }
  }
}

/** Subscribes to same-browser cross-tab branding broadcasts. */
export function subscribeBrandingBroadcast(onMessage) {
  if (typeof BroadcastChannel !== 'function') return () => {};
  try {
    const channel = new BroadcastChannel(BRANDING_CHANNEL);
    channel.onmessage = (event) => {
      if (event?.data?.branding) {
        onMessage(event.data);
      }
    };
    return () => {
      try {
        channel.close();
      } catch {
        /* ignore close errors */
      }
    };
  } catch {
    return () => {};
  }
}

/** Last cafe branding seen on this device, so the theme shows before the menu loads. */
export function readCachedBranding() {
  try {
    return JSON.parse(window.sessionStorage.getItem(STORAGE_KEY) || 'null');
  } catch {
    return null;
  }
}

/**
 * Paints the guest pages in the cafe's palette while `enabled`, and restores the default
 * Ordrika palette when it stops being enabled (so pages that use no theme get the default).
 */
export function useCafeTheme(branding, enabled) {
  const effective = enabled ? branding || readCachedBranding() || { themeId: DEFAULT_THEME_ID } : null;
  const key = effective
    ? `${effective.themeId}|${effective.customColors?.primary || ''}|${effective.customColors?.accent || ''}`
    : '';

  // Guest pages use the clean sans-serif for titles too (see --font-display in index.css)
  useEffect(() => {
    if (!enabled) return undefined;
    document.documentElement.setAttribute('data-guest-site', '');
    return () => document.documentElement.removeAttribute('data-guest-site');
  }, [enabled]);

  useEffect(() => {
    if (!effective) return undefined;
    applyThemeToDocument(resolveGuestThemeColors(effective));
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
  const { user, isAuthenticated } = useAuth();
  const { pathname } = useLocation();
  const [saved, setSaved] = useState(null);
  const cafeId = user?.cafe?.id || user?.cafeId || '';

  useEffect(() => setSaved(null), [cafeId]);
  useEffect(() => {
    const onUpdate = (event) => event.detail && setSaved(event.detail);
    window.addEventListener(BRANDING_EVENT, onUpdate);
    const unsubscribeBroadcast = subscribeBrandingBroadcast((msg) => {
      if (msg.cafeId && cafeId && msg.cafeId !== String(cafeId)) return;
      setSaved(msg.branding);
      window.dispatchEvent(new CustomEvent(BRANDING_EVENT, { detail: msg.branding }));
    });
    return () => {
      window.removeEventListener(BRANDING_EVENT, onUpdate);
      unsubscribeBroadcast();
    };
  }, [cafeId]);

  const onStaffScreen = STAFF_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));

  useStaffSocket({
    events: ['cafe:settings_updated'],
    enabled: Boolean(isAuthenticated && onStaffScreen),
    onEvent: (batch) => {
      const withBranding = [...batch].reverse().find((item) => item?.payload?.branding);
      if (withBranding?.payload?.branding) {
        const nextBranding = withBranding.payload.branding;
        setSaved(nextBranding);
        window.dispatchEvent(new CustomEvent(BRANDING_EVENT, { detail: nextBranding }));
      }
    },
  });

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
