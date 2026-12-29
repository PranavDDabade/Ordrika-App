import { resolveServerAssetUrl } from '../services/apiClient.js';
import avocadoToastImg from '../assets/images/dishes/avocado-toast.webp';
import icedOatLatteImg from '../assets/images/dishes/iced-oat-latte.webp';
import harvestBowlImg from '../assets/images/dishes/harvest-bowl.webp';

const SEEDED_DISH_IMAGE_MAP = Object.freeze({
  '/assets/images/dishes/avocado-toast.png': avocadoToastImg,
  '/assets/images/dishes/iced-oat-latte.png': icedOatLatteImg,
  '/assets/images/dishes/harvest-bowl.png': harvestBowlImg,
});

// Neutral plate drawing. A photo of some other dish would mislead customers.
const PLACEHOLDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120"><rect width="120" height="120" fill="#F0EFE9"/><g fill="none" stroke="#6B6B6B" stroke-width="3" stroke-linecap="round" opacity=".55"><circle cx="60" cy="60" r="24"/><circle cx="60" cy="60" r="15"/><path d="M24 40v14m6-14v14m-3-14v40M94 40c-6 4-7 14-3 20h3zv40"/></g></svg>';

export const FALLBACK_DISH_IMAGE = `data:image/svg+xml,${encodeURIComponent(PLACEHOLDER_SVG)}`;

/**
 * Maps seeded backend dish image paths to bundled Vite assets, allows valid http(s)/data
 * image URLs, and falls back safely for missing or unknown paths.
 */
export function resolveMenuImage(imageUrl) {
  if (!imageUrl || typeof imageUrl !== 'string') {
    return FALLBACK_DISH_IMAGE;
  }

  const trimmed = imageUrl.trim();
  if (!trimmed) {
    return FALLBACK_DISH_IMAGE;
  }

  if (SEEDED_DISH_IMAGE_MAP[trimmed]) {
    return SEEDED_DISH_IMAGE_MAP[trimmed];
  }

  const normalized = trimmed.replace(/^\/+/, '/');
  if (SEEDED_DISH_IMAGE_MAP[normalized]) {
    return SEEDED_DISH_IMAGE_MAP[normalized];
  }

  // Photos uploaded by the cafe (stored on the API server)
  if (/^\/api\/assets\/[0-9a-f-]{36}$/i.test(trimmed)) {
    return resolveServerAssetUrl(trimmed);
  }

  if (/^https?:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed)) {
    return trimmed;
  }

  return FALLBACK_DISH_IMAGE;
}
