import { motion } from 'framer-motion';
import { Check } from 'lucide-react';

export default function AssistanceAlertCard({
  request,
  isAcknowledging = false,
  onAcknowledge,
}) {
  return (
    <motion.section
      layout
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.2 }}
      aria-label={`Assistance request from Table ${request.table}`}
      className={`w-full rounded-lg p-4 flex flex-col items-start gap-2 transition-colors ${
        request.acknowledged ? 'bg-secondary/70' : 'bg-warning'
      }`}
    >
      <h2 className="font-heading font-semibold text-[16px] leading-[24px] text-text">
        {request.title}
      </h2>

      <p className="font-sans font-normal text-[12px] leading-[18px] text-muted">
        {request.subtitle}
      </p>

      <motion.button
        type="button"
        onClick={() => onAcknowledge(request.id)}
        disabled={request.acknowledged || isAcknowledging}
        whileHover={{ scale: request.acknowledged || isAcknowledging ? 1 : 1.02 }}
        whileTap={{ scale: request.acknowledged || isAcknowledging ? 1 : 0.97 }}
        transition={{ duration: 0.14 }}
        className="mt-1 bg-surface text-primary rounded-md px-5 py-3 font-sans font-semibold text-[14px] leading-[20px] inline-flex items-center gap-1.5 disabled:opacity-75 focus:outline-none focus-visible:ring-2 focus-visible:ring-primary"
      >
        {request.acknowledged ? (
          <>
            <Check className="w-4 h-4" />
            <span>Acknowledged</span>
          </>
        ) : isAcknowledging ? (
          <span>Acknowledging…</span>
        ) : (
          <span>Acknowledge request</span>
        )}
      </motion.button>
    </motion.section>
  );
}
