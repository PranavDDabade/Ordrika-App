import { motion } from 'framer-motion';

/** `compact` keeps four cards small on a phone, so what follows them is on the first screen. */
export default function MetricCard({ label, value, trend, index = 0, compact = false }) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -2 }}
      transition={{ duration: 0.22, delay: index * 0.04, ease: 'easeOut' }}
      className={`bg-surface rounded-lg min-w-0 flex flex-col items-start gap-1 ${
        compact ? 'p-3 sm:p-5 sm:min-h-[128px]' : 'p-5 min-h-[128px]'
      }`}
    >
      <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
        {label}
      </p>
      <p className={`max-w-full font-heading font-bold text-text break-words xl:text-[32px] ${
          compact ? 'text-[20px] leading-[26px] sm:text-[28px] sm:leading-[40px]' : 'text-[28px] leading-[40px]'
        }`}>
        {value}
      </p>
      <p className={`font-sans font-normal text-[12px] leading-[18px] text-primary ${
          compact ? 'hidden sm:block' : ''
        }`}>
        {trend}
      </p>
    </motion.article>
  );
}
