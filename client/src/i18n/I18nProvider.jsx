import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { STRINGS } from './strings.js';

export const LANGUAGES = Object.freeze([
  { code: 'en', label: 'English', short: 'EN' },
  { code: 'hi', label: 'हिन्दी', short: 'हि' },
  { code: 'mr', label: 'मराठी', short: 'म' },
]);

const LANG_INDEX = { en: 0, hi: 1, mr: 2 };
const STORAGE_KEY = 'cafeflow.lang';

function readStoredLang() {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY);
    return LANG_INDEX[v] !== undefined ? v : null;
  } catch {
    return null;
  }
}

function interpolate(text, vars) {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (m, k) => (vars[k] !== undefined && vars[k] !== null ? String(vars[k]) : m));
}

/** Plain translate function usable outside React (e.g. in helpers given a lang). */
export function translate(lang, key, vars) {
  const entry = STRINGS[key];
  if (!entry) return interpolate(key, vars);
  const text = entry[LANG_INDEX[lang] ?? 0] || entry[0];
  return interpolate(text, vars);
}

const I18nContext = createContext({
  lang: 'en',
  setLang: () => {},
  setDefaultLang: () => {},
  t: (key, vars) => translate('en', key, vars),
});

/**
 * Guest-facing language: the guest's own pick (remembered on this phone) wins, otherwise
 * the cafe's default language, otherwise English. Menu text itself stays as the cafe wrote it.
 */
export function I18nProvider({ children }) {
  const [chosen, setChosen] = useState(() => readStoredLang());
  const [cafeDefault, setCafeDefault] = useState('en');
  const lang = chosen || cafeDefault;

  const setLang = useCallback((code) => {
    if (LANG_INDEX[code] === undefined) return;
    setChosen(code);
    try {
      window.localStorage.setItem(STORAGE_KEY, code);
    } catch {
      /* ignore */
    }
  }, []);

  const setDefaultLang = useCallback((code) => {
    setCafeDefault(LANG_INDEX[code] !== undefined ? code : 'en');
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const value = useMemo(
    () => ({ lang, setLang, setDefaultLang, t: (key, vars) => translate(lang, key, vars) }),
    [lang, setLang, setDefaultLang]
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n() {
  return useContext(I18nContext);
}

export function useT() {
  return useContext(I18nContext).t;
}
