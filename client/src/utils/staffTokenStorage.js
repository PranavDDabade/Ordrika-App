import { getDefaultRouteForRole } from './roleRouting.js';

const KEY = 'cafeflow_staff_token';
const AREAS = ['admin', 'kitchen', 'waiter', 'platform'];
const areaKey = (area) => `${KEY}:${area}`;
const areaOf = (path) => AREAS.find((area) => String(path).split('/')[1] === area);

/**
 * A tab keeps its own sign-in. The browser also remembers one for each area (admin, kitchen,
 * waiter, platform), so a new tab or a restarted browser needs no password, and one computer can
 * have the kitchen and the admin panel open side by side. Pages outside the areas, such as the
 * sign-in page, use the latest one.
 */
export function readStoredToken(path = window.location.pathname) {
  try {
    const own = window.sessionStorage.getItem(KEY);
    if (own) return own;
    const area = areaOf(path);
    const remembered = window.localStorage.getItem(area ? areaKey(area) : KEY);
    if (remembered) window.sessionStorage.setItem(KEY, remembered);
    return remembered;
  } catch {
    return null;
  }
}

export function writeStoredToken(token, role) {
  try {
    window.sessionStorage.setItem(KEY, token);
    window.localStorage.setItem(KEY, token);
    const area = areaOf(getDefaultRouteForRole(role));
    if (area) window.localStorage.setItem(areaKey(area), token);
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}

/** Forgets this tab's sign-in everywhere in the browser, and nobody else's. */
export function clearStoredToken() {
  try {
    const own = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    for (const key of [KEY, ...AREAS.map(areaKey)]) {
      if (window.localStorage.getItem(key) === own) window.localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota / private mode restrictions
  }
}
