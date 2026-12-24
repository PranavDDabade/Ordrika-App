import crypto from 'node:crypto';
import mongoose from 'mongoose';
import { Asset, ASSET_CONTENT_TYPES, ASSET_KINDS, MAX_ASSET_BYTES } from '../models/Asset.js';
import { Cafe } from '../models/Cafe.js';
import { createAdminError, recordAdminAudit, toObjectId } from './admin/adminHelpers.js';

/** Curated palettes; full colour values live in the client (client/src/theme/themes.js). */
export const THEME_IDS = Object.freeze([
  'roastery',
  'matcha',
  'masala-chai',
  'indigo',
  'charcoal-brass',
  'rosewater',
  'custom',
]);
export const LANGUAGE_CODES = Object.freeze(['en', 'hi', 'mr']);

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function assetUrl(assetId) {
  return assetId ? `/api/assets/${assetId.toString()}` : '';
}

export function formatBranding(cafe) {
  const b = cafe?.branding || {};
  return {
    logoUrl: assetUrl(b.logoAssetId),
    themeId: THEME_IDS.includes(b.themeId) ? b.themeId : 'roastery',
    customColors: {
      primary: b.customColors?.primary || '',
      accent: b.customColors?.accent || '',
    },
    defaultLanguage: LANGUAGE_CODES.includes(b.defaultLanguage) ? b.defaultLanguage : 'en',
  };
}

/** Checks the file's magic bytes so a renamed file can't pose as an image. */
function sniffImageType(buffer) {
  if (buffer.length >= 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.length >= 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return 'image/jpeg';
  }
  if (buffer.length >= 8 && buffer.readUInt32BE(0) === 0x89504e47 && buffer.readUInt32BE(4) === 0x0d0a1a0a) {
    return 'image/png';
  }
  return null;
}

/** Sanity limit on how many images one cafe can keep. */
const MAX_ASSETS_PER_CAFE = 500;

export async function uploadCafeAsset({ cafeId, user, kind, contentType, buffer }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  if (!ASSET_KINDS.includes(kind)) {
    throw createAdminError(`Upload kind must be one of: ${ASSET_KINDS.join(', ')}.`, 400);
  }
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    throw createAdminError('Upload an image file (WebP, JPEG or PNG).', 400);
  }
  if (buffer.length > MAX_ASSET_BYTES) {
    throw createAdminError('Image is larger than 1 MB. Please choose a smaller photo.', 413);
  }
  const declared = String(contentType || '').split(';')[0].trim().toLowerCase();
  const sniffed = sniffImageType(buffer);
  if (!sniffed || !ASSET_CONTENT_TYPES.includes(declared) || sniffed !== declared) {
    throw createAdminError('Only WebP, JPEG or PNG images are allowed.', 415);
  }

  const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
  const existing = await Asset.findOne({ cafeId: cafeObjectId, sha256, kind }).select('_id');
  if (existing) {
    return { asset: { id: existing._id.toString(), url: assetUrl(existing._id) } };
  }

  const count = await Asset.countDocuments({ cafeId: cafeObjectId });
  if (count >= MAX_ASSETS_PER_CAFE) {
    throw createAdminError('Image storage limit reached for this cafe.', 409);
  }

  const created = await Asset.create({
    cafeId: cafeObjectId,
    kind,
    contentType: sniffed,
    size: buffer.length,
    sha256,
    data: buffer,
    uploadedBy: user?._id || null,
  });

  return { asset: { id: created._id.toString(), url: assetUrl(created._id) } };
}

export async function getPublicAsset(assetId) {
  if (!mongoose.Types.ObjectId.isValid(String(assetId || ''))) {
    return null;
  }
  return Asset.findById(assetId).select('+data contentType size sha256 updatedAt');
}

export async function updateCafeBranding({ cafeId, user, body = {} }) {
  const cafeObjectId = toObjectId(cafeId, 'cafeId');
  const cafe = await Cafe.findById(cafeObjectId);
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }
  if (!cafe.branding) cafe.branding = {};

  if (body.themeId !== undefined) {
    if (!THEME_IDS.includes(body.themeId)) {
      throw createAdminError(`Unknown theme "${body.themeId}".`, 400);
    }
    cafe.branding.themeId = body.themeId;
  }

  if (body.customColors !== undefined) {
    const colors = body.customColors || {};
    for (const key of ['primary', 'accent']) {
      const v = typeof colors[key] === 'string' ? colors[key].trim() : '';
      if (v && !HEX_COLOR.test(v)) {
        throw createAdminError(`customColors.${key} must be a hex colour like #3B2A20.`, 400);
      }
    }
    cafe.branding.customColors = {
      primary: (colors.primary || '').trim().toUpperCase(),
      accent: (colors.accent || '').trim().toUpperCase(),
    };
  }

  if (cafe.branding.themeId === 'custom' && !HEX_COLOR.test(cafe.branding.customColors?.primary || '')) {
    throw createAdminError('A custom theme needs a primary brand colour.', 400);
  }

  if (body.logoAssetId !== undefined) {
    if (body.logoAssetId === null || body.logoAssetId === '') {
      cafe.branding.logoAssetId = null;
    } else {
      const assetObjectId = toObjectId(body.logoAssetId, 'logoAssetId');
      const asset = await Asset.findOne({ _id: assetObjectId, cafeId: cafeObjectId, kind: 'logo' }).select('_id');
      if (!asset) {
        throw createAdminError('Logo image not found. Upload it again.', 400);
      }
      cafe.branding.logoAssetId = asset._id;
    }
  }

  if (body.defaultLanguage !== undefined) {
    if (!LANGUAGE_CODES.includes(body.defaultLanguage)) {
      throw createAdminError(`defaultLanguage must be one of: ${LANGUAGE_CODES.join(', ')}.`, 400);
    }
    cafe.branding.defaultLanguage = body.defaultLanguage;
  }

  cafe.markModified('branding');
  await cafe.save();

  await recordAdminAudit({
    cafeId,
    workspaceName: cafe.name,
    user,
    action: 'admin.settings.branding_updated',
    event: 'Updated cafe branding',
  });

  return { branding: formatBranding(cafe) };
}
