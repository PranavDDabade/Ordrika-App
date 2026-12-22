import { motion } from 'framer-motion';
import { pageVariants } from './motion.js';

/**
 * Mobile-first page frame for every customer screen: centered column, gentle
 * page-enter motion, and an optional sticky footer that respects the iOS home bar.
 */
export default function CustomerShell({
  children,
  footer = null,
  header = null,
  as: Component = 'div',
  className = '',
  ...rest
}) {
  return (
    <div className="min-h-dvh w-full bg-background flex justify-center">
      <Component
        className={`relative w-full max-w-[440px] min-h-dvh bg-background flex flex-col ${className}`}
        {...rest}
      >
        {header}
        <motion.main
          variants={pageVariants}
          initial="initial"
          animate="animate"
          className="flex-1 px-5 pb-6 flex flex-col gap-4"
        >
          {children}
        </motion.main>
        {footer && (
          <footer className="sticky bottom-0 z-30 w-full px-5 pt-3 pb-safe bg-gradient-to-t from-background via-background/95 to-background/0">
            {footer}
          </footer>
        )}
      </Component>
    </div>
  );
}
