import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Languages } from 'lucide-react';
import { LANGUAGES, useI18n } from '../../../i18n/I18nProvider.jsx';

/** Compact language picker (English / हिन्दी / मराठी) for guest pages. */
export default function LanguageSwitch({ tone = 'light' }) {
  const { lang, setLang, t } = useI18n();
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const current = LANGUAGES.find((l) => l.code === lang) || LANGUAGES[0];

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (ref.current && !ref.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const buttonTone =
    tone === 'dark'
      ? 'bg-surface/15 text-surface hover:bg-surface/25 backdrop-blur-md'
      : 'bg-surface text-primary shadow-card hover:bg-secondary';

  return (
    <div ref={ref} className="relative">
      <motion.button
        type="button"
        whileTap={{ scale: 0.92 }}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-label={`${t('common.language')}: ${current.label}`}
        className={`h-10 min-w-10 px-2.5 rounded-full inline-flex items-center justify-center gap-1 font-sans font-semibold text-[12px] transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary ${buttonTone}`}
      >
        <Languages className="w-4 h-4" />
        <span>{current.short}</span>
      </motion.button>
      <AnimatePresence>
        {open && (
          <motion.ul
            role="listbox"
            aria-label={t('common.language')}
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.96 }}
            transition={{ duration: 0.16 }}
            className="absolute right-0 top-12 z-50 w-40 rounded-lg bg-surface shadow-lift p-1.5 origin-top-right"
          >
            {LANGUAGES.map((l) => (
              <li key={l.code}>
                <button
                  type="button"
                  role="option"
                  aria-selected={l.code === lang}
                  onClick={() => {
                    setLang(l.code);
                    setOpen(false);
                  }}
                  className={`w-full px-3 py-2.5 rounded-md flex items-center justify-between font-sans text-[14px] text-left transition-colors ${
                    l.code === lang ? 'bg-secondary text-primary font-semibold' : 'text-text hover:bg-background'
                  }`}
                >
                  {l.label}
                  {l.code === lang && <Check className="w-4 h-4" />}
                </button>
              </li>
            ))}
          </motion.ul>
        )}
      </AnimatePresence>
    </div>
  );
}
