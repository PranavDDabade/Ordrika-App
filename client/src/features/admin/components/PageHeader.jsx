import { useState } from 'react';
import { motion } from 'framer-motion';

export default function PageHeader({
  title = 'Overview',
  subtitle = '',
  actionLabel = 'Download report',
  feedbackLabel = 'Report exported',
  disabled = false,
  onAction,
}) {
  const [showFeedback, setShowFeedback] = useState(false);

  const handleClick = async () => {
    if (disabled) return;
    if (onAction) {
      await onAction();
    }
    if (feedbackLabel) {
      setShowFeedback(true);
      window.setTimeout(() => setShowFeedback(false), 1600);
    }
  };

  return (
    <div className="w-full flex flex-wrap items-start justify-between gap-4 sm:gap-6">
      <div className="flex flex-col items-start gap-1">
        <h1 className="font-heading font-bold text-[24px] sm:text-[28px] leading-[32px] sm:leading-[36px] text-text">
          {title}
        </h1>
        {subtitle && (
          <p className="font-sans font-normal text-[14px] leading-[22px] text-muted">
            {subtitle}
          </p>
        )}
      </div>

      {actionLabel && (
        <motion.button
          type="button"
          disabled={disabled}
          onClick={handleClick}
          whileHover={disabled ? undefined : { scale: 1.02 }}
          whileTap={disabled ? undefined : { scale: 0.97 }}
          transition={{ duration: 0.14 }}
          className="bg-primary text-surface rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] whitespace-nowrap shrink-0 disabled:opacity-60 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background"
        >
          {showFeedback && feedbackLabel ? feedbackLabel : actionLabel}
        </motion.button>
      )}
    </div>
  );
}
