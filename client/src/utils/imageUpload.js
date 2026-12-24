import { apiClient } from '../services/apiClient.js';

function loadImage(file) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('That file could not be read as an image.'));
    };
    img.src = url;
  });
}

function canvasToBlob(canvas, type, quality) {
  return new Promise((resolve) => canvas.toBlob((b) => resolve(b), type, quality));
}

/**
 * Shrinks a photo in the browser before upload (phone photos are often 3–8 MB).
 * Menu photos: max 1200px, WebP (JPEG where the browser can't write WebP).
 * Logos: max 512px, WebP or PNG so transparency is kept.
 */
export async function prepareImageForUpload(file, kind = 'menu') {
  if (!file || !/^image\//.test(file.type)) {
    throw new Error('Choose a photo (JPG, PNG or WebP).');
  }
  if (file.size > 20 * 1024 * 1024) {
    throw new Error('That photo is over 20 MB. Please choose a smaller one.');
  }
  const img = await loadImage(file);
  const maxSide = kind === 'logo' ? 512 : 1200;
  const scale = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
  const w = Math.max(1, Math.round(img.naturalWidth * scale));
  const h = Math.max(1, Math.round(img.naturalHeight * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, w, h);

  const fallbackType = kind === 'logo' ? 'image/png' : 'image/jpeg';
  for (const quality of [0.82, 0.7, 0.55]) {
    let blob = await canvasToBlob(canvas, 'image/webp', quality);
    if (!blob || blob.type !== 'image/webp') blob = await canvasToBlob(canvas, fallbackType, quality);
    if (blob && blob.size <= 1000 * 1024) return blob;
  }
  throw new Error('This image is still too large after resizing. Try a simpler photo.');
}

/** Resizes and uploads an image; resolves to { id, url } where url is /api/assets/<id>. */
export async function uploadCafeImage(file, kind = 'menu') {
  const blob = await prepareImageForUpload(file, kind);
  const res = await apiClient.post(`/admin/assets?kind=${encodeURIComponent(kind)}`, blob);
  return res?.data?.asset;
}
