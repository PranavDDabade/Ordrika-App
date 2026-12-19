import { motion } from 'framer-motion';

export default function MetricCard({ label, value, trend, index = 0 }) {
  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      whileHover={{ y: -2 }}
      transition={{ duration: 0.22, delay: index * 0.04, ease: 'easeOut' }}
      className="bg-surface rounded-lg p-5 min-h-[128px] flex flex-col items-start gap-1"
    >
      <p className="font-sans font-normal text-[12px] leading-[18px] text-muted whitespace-nowrap">
        {label}
      </p>
      <p className="font-heading font-bold text-[32px] leading-[40px] text-text whitespace-nowrap">
        {value}
      </p>
      <p className="font-sans font-normal text-[12px] leading-[18px] text-primary whitespace-nowrap">
        {trend}
      </p>
    </motion.article>
  );
}
