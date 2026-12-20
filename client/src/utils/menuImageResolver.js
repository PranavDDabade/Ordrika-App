import avocadoToastImg from '../assets/images/dishes/avocado-toast.webp';
import icedOatLatteImg from '../assets/images/dishes/iced-oat-latte.webp';
import harvestBowlImg from '../assets/images/dishes/harvest-bowl.webp';

const SEEDED_DISH_IMAGE_MAP = Object.freeze({
  '/assets/images/dishes/avocado-toast.png': avocadoToastImg,
  '/assets/images/dishes/iced-oat-latte.png': icedOatLatteImg,
  '/assets/images/dishes/harvest-bowl.png': harvestBowlImg,
});

export const FALLBACK_DISH_IMAGE = avocadoToastImg;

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

  if (/^https?:\/\//i.test(trimmed) || /^data:image\//i.test(trimmed)) {
    return trimmed;
  }

  return FALLBACK_DISH_IMAGE;
}
