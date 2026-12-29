/** Shared motion presets so every customer screen moves with the same rhythm. */
export const EASE_OUT = [0.22, 1, 0.36, 1];

export const springSoft = { type: 'spring', stiffness: 380, damping: 30, mass: 0.8 };
export const springSnappy = { type: 'spring', stiffness: 600, damping: 32 };

export const pageVariants = {
  initial: { opacity: 0, y: 14 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.42, ease: EASE_OUT } },
};

export const listContainer = {
  initial: {},
  animate: { transition: { staggerChildren: 0.05, delayChildren: 0.06 } },
};

/** Slides in from the right (1) or left (-1); 0 rises from below like `listItem`. */
export const slideFrom = (side) => ({
  initial: { opacity: 0, x: side * 90, y: side ? 0 : 12 },
  animate: { opacity: 1, x: 0, y: 0, transition: { type: 'spring', stiffness: 120, damping: 17 } },
});

export const listItem = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.36, ease: EASE_OUT } },
  exit: { opacity: 0, scale: 0.97, transition: { duration: 0.18 } },
};
