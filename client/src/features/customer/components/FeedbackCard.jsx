import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Star } from 'lucide-react';
import { useCustomerSession } from '../../../context/CustomerSessionContext.jsx';
import { submitOrderFeedback } from '../../../services/customerService.js';
import { useT } from '../../../i18n/I18nProvider.jsx';


/**
 * Post-meal rating (1–5 stars + optional note). Shown once an order is served.
 * Every guest on the bill gives their own.
 */
export default function FeedbackCard({ session }) {
  const { updateActiveOrderSnapshot, participantToken } = useCustomerSession();
  const t = useT();
  const order = session?.order;
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState(0);
  const [comment, setComment] = useState('');
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');

  if (!order || !['served', 'completed'].includes(order.status)) return null;

  const alreadyRated = Boolean(order.feedbackSubmitted);
  const shown = hover || rating;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!rating || status === 'submitting') return;
    setStatus('submitting');
    setError('');
    try {
      await submitOrderFeedback({
        cafeSlug: session.cafeSlug,
        orderNumber: session.orderNumber,
        trackingToken: session.trackingToken,
        participantToken: session.participantToken || participantToken,
        rating,
        comment: comment.trim(),
      });
      setStatus('done');
      updateActiveOrderSnapshot({
        cafeSlug: session.cafeSlug,
        orderNumber: session.orderNumber,
        feedbackSubmitted: true,
      });
    } catch (err) {
      if (err?.status === 409) {
        // This guest already rated it, e.g. from another tab
        setStatus('done');
        updateActiveOrderSnapshot({
          cafeSlug: session.cafeSlug,
          orderNumber: session.orderNumber,
          feedbackSubmitted: true,
        });
        return;
      }
      setStatus('idle');
      setError(err?.message || t('feedback.error'));
    }
  };

  return (
    <motion.section
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      aria-label={t('aria.rate')}
      className="w-full bg-surface rounded-lg p-5 shadow-card"
    >
      <AnimatePresence mode="wait" initial={false}>
        {alreadyRated || status === 'done' ? (
          <motion.div
            key="thanks"
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            className="flex items-center gap-3"
          >
            <span className="w-10 h-10 rounded-full bg-secondary text-primary flex items-center justify-center">
              <Check className="w-5 h-5" />
            </span>
            <div className="flex flex-col">
              <p className="font-sans font-semibold text-[14px] text-text">{t('feedback.thanks')}</p>
              <p className="font-sans text-[12px] text-muted">
                {rating ? t('feedback.rated', { n: rating }) : t('feedback.passedOn')}
              </p>
            </div>
          </motion.div>
        ) : (
          <motion.form key="form" onSubmit={handleSubmit} className="flex flex-col gap-3" exit={{ opacity: 0 }}>
            <div className="flex flex-col gap-0.5">
              <h3 className="font-display font-semibold text-[18px] leading-[24px] text-text">
                {t('feedback.title')}
              </h3>
              <p className="font-sans text-[12px] leading-[18px] text-muted">
                {t('feedback.subtitle')}
              </p>
            </div>
            <div className="flex items-center gap-3">
              <div className="flex items-center gap-1" role="radiogroup" aria-label={t('aria.rating')}>
                {[1, 2, 3, 4, 5].map((n) => (
                  <motion.button
                    key={n}
                    type="button"
                    role="radio"
                    aria-checked={rating === n}
                    aria-label={t('feedback.stars', { n })}
                    whileTap={{ scale: 0.8 }}
                    animate={{ scale: shown >= n ? 1.08 : 1 }}
                    transition={{ type: 'spring', stiffness: 500, damping: 15 }}
                    onMouseEnter={() => setHover(n)}
                    onMouseLeave={() => setHover(0)}
                    onClick={() => setRating(n)}
                    className="p-1 rounded-md focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                  >
                    <Star
                      className={`w-7 h-7 transition-colors ${
                        shown >= n ? 'fill-mocha text-mocha' : 'text-border'
                      }`}
                    />
                  </motion.button>
                ))}
              </div>
              <span className="font-sans text-[13px] font-medium text-mocha-deep">{shown ? t(`feedback.r${shown}`) : ''}</span>
            </div>
            <AnimatePresence>
              {rating > 0 && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden flex flex-col gap-3"
                >
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={comment}
                    onChange={(e) => setComment(e.target.value)}
                    placeholder={t('feedback.placeholder')}
                    className="w-full bg-background rounded-md p-3 font-sans text-[14px] leading-[20px] text-text placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-primary resize-none"
                  />
                  <motion.button
                    type="submit"
                    whileTap={{ scale: 0.98 }}
                    disabled={status === 'submitting'}
                    className="h-11 rounded-full bg-primary text-surface font-sans font-semibold text-[14px] disabled:opacity-60"
                  >
                    {status === 'submitting' ? t('common.sending') : t('feedback.send')}
                  </motion.button>
                </motion.div>
              )}
            </AnimatePresence>
            {error && <p className="font-sans text-[12px] text-danger" role="alert">{error}</p>}
          </motion.form>
        )}
      </AnimatePresence>
    </motion.section>
  );
}
