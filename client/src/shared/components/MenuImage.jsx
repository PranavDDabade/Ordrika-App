import { useState } from 'react';
import { FALLBACK_DISH_IMAGE } from '../../utils/menuImageResolver.js';

/** Dish photo that loads only when needed and never shows a broken image icon. */
export default function MenuImage({ src, alt, className, eager = false }) {
  const [failedSrc, setFailedSrc] = useState(null);
  return (
    <img
      src={src && src !== failedSrc ? src : FALLBACK_DISH_IMAGE}
      alt={alt}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onError={() => setFailedSrc(src)}
      className={className}
    />
  );
}
