import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { X } from 'lucide-react';
import { useT } from '../../../i18n/I18nProvider.jsx';

/**
 * Accessible bottom sheet with backdrop, spring slide-up and drag-to-dismiss.
 */
export default function BottomSheet({ open, onClose, title, subtitle, children, labelId }) {
  const t = useT();
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onClose]);

  const id = labelId || 'bottom-sheet-title';

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-end justify-center" role="dialog" aria-modal="true" aria-labelledby={id}>
          <motion.button
            type="button"
            aria-label={t('common.close')}
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
            className="absolute inset-0 bg-text/45 backdrop-blur-[2px] cursor-default"
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 340 }}
            drag="y"
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.5 }}
            onDragEnd={(_, info) => {
              if (info.offset.y > 110 || info.velocity.y > 600) onClose();
            }}
            className="relative w-full max-w-[440px] bg-surface rounded-t-xl shadow-lift px-5 pt-3 pb-safe max-h-[86dvh] overflow-y-auto"
          >
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-border" aria-hidden="true" />
            <div className="flex items-start justify-between gap-3 mb-4">
              <div className="flex flex-col gap-0.5">
                <h2 id={id} className="font-display font-semibold text-[22px] leading-[28px] text-text">
                  {title}
                </h2>
                {subtitle && (
                  <p className="font-sans text-[13px] leading-[19px] text-muted">{subtitle}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close')}
                className="p-2 -mr-2 rounded-full text-muted hover:bg-background hover:text-text transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {children}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
