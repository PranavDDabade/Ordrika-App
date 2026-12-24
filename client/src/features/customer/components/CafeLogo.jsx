import { useState } from 'react';
import { resolveServerAssetUrl } from '../../../services/apiClient.js';

/** The cafe's uploaded logo, or its initials on the brand colour when there is none. */
export default function CafeLogo({ cafe, size = 40, className = '' }) {
  const [failed, setFailed] = useState(false);
  const url = resolveServerAssetUrl(cafe?.branding?.logoUrl || '');
  const initials = String(cafe?.name || 'CF')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w[0] || ''))
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join('');

  if (url && !failed) {
    return (
      <img
        src={url}
        alt={`${cafe?.name || 'Cafe'} logo`}
        width={size}
        height={size}
        onError={() => setFailed(true)}
        className={`shrink-0 rounded-md object-contain bg-surface ${className}`}
        style={{ width: size, height: size }}
      />
    );
  }
  return (
    <span
      aria-hidden="true"
      className={`shrink-0 rounded-md bg-primary text-surface font-display font-semibold flex items-center justify-center ${className}`}
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
    >
      {initials || 'CF'}
    </span>
  );
}
