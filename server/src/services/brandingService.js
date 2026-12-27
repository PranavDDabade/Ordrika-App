import crypto from 'node:crypto';
import { prisma } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { ASSET_CONTENT_TYPES, ASSET_KINDS, MAX_ASSET_BYTES } from '../models/Asset.js';
import { createAdminError, recordAdminAudit, toObjectId } from './admin/adminHelpers.js';
import { emitCafeSettingsUpdated } from '../socket/socketEvents.js';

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
  return assetId ? `/api/assets/${String(assetId)}` : '';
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

const MAX_ASSETS_PER_CAFE = 500;

export async function uploadCafeAsset({ cafeId, user, kind, contentType, buffer }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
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
  const existing = await prisma.asset.findFirst({
    where: { cafeId: cafeUuid, sha256, kind },
    select: { id: true },
  });
  if (existing) {
    return { asset: { id: existing.id, url: assetUrl(existing.id) } };
  }

  const count = await prisma.asset.count({ where: { cafeId: cafeUuid } });
  if (count >= MAX_ASSETS_PER_CAFE) {
    throw createAdminError('Image storage limit reached for this cafe.', 409);
  }

  const created = await prisma.asset.create({
    data: {
      cafeId: cafeUuid,
      kind,
      contentType: sniffed,
      size: buffer.length,
      sha256,
      data: buffer,
      uploadedBy: user?.id || user?._id || null,
    },
    select: { id: true },
  });

  return { asset: { id: created.id, url: assetUrl(created.id) } };
}

export async function getPublicAsset(assetId) {
  if (!isValidId(String(assetId || ''))) {
    return null;
  }
  const asset = await prisma.asset.findUnique({
    where: { id: String(assetId).trim() },
    select: { id: true, data: true, contentType: true, size: true, sha256: true, updatedAt: true },
  });
  if (!asset) return null;
  return {
    ...asset,
    data: Buffer.isBuffer(asset.data) ? asset.data : Buffer.from(asset.data),
  };
}

export async function updateCafeBranding({ cafeId, user, body = {} }) {
  const cafeUuid = toObjectId(cafeId, 'cafeId');
  const cafe = await prisma.cafe.findUnique({ where: { id: cafeUuid } });
  if (!cafe) {
    throw createAdminError('Cafe not found.', 404);
  }

  const branding = {
    logoAssetId: null,
    themeId: 'roastery',
    customColors: { primary: '', accent: '' },
    defaultLanguage: 'en',
    ...(cafe.branding || {}),
  };

  if (body.themeId !== undefined) {
    if (!THEME_IDS.includes(body.themeId)) {
      throw createAdminError(`Unknown theme "${body.themeId}".`, 400);
    }
    branding.themeId = body.themeId;
  }

  if (body.customColors !== undefined) {
    const colors = body.customColors || {};
    for (const key of ['primary', 'accent']) {
      const v = typeof colors[key] === 'string' ? colors[key].trim() : '';
      if (v && !HEX_COLOR.test(v)) {
        throw createAdminError(`customColors.${key} must be a hex colour like #3B2A20.`, 400);
      }
    }
    branding.customColors = {
      primary: (colors.primary || '').trim().toUpperCase(),
      accent: (colors.accent || '').trim().toUpperCase(),
    };
  }

  if (branding.themeId === 'custom' && !HEX_COLOR.test(branding.customColors?.primary || '')) {
    throw createAdminError('A custom theme needs a primary brand colour.', 400);
  }

  if (body.logoAssetId !== undefined) {
    if (body.logoAssetId === null || body.logoAssetId === '') {
      branding.logoAssetId = null;
    } else {
      const assetUuid = toObjectId(body.logoAssetId, 'logoAssetId');
      const asset = await prisma.asset.findFirst({
        where: { id: assetUuid, cafeId: cafeUuid, kind: 'logo' },
        select: { id: true },
      });
      if (!asset) {
        throw createAdminError('Logo image not found. Upload it again.', 400);
      }
      branding.logoAssetId = asset.id;
    }
  }

  if (body.defaultLanguage !== undefined) {
    if (!LANGUAGE_CODES.includes(body.defaultLanguage)) {
      throw createAdminError(`defaultLanguage must be one of: ${LANGUAGE_CODES.join(', ')}.`, 400);
    }
    branding.defaultLanguage = body.defaultLanguage;
  }

  const updated = await prisma.cafe.update({
    where: { id: cafeUuid },
    data: { branding },
  });

  const formattedBranding = formatBranding(updated);
  emitCafeSettingsUpdated({ cafeId: updated.id, branding: formattedBranding });

  await recordAdminAudit({
    cafeId: cafeUuid,
    workspaceName: updated.name,
    user,
    action: 'admin.settings.branding_updated',
    event: 'Updated cafe branding',
  });

  return { branding: formattedBranding };
}
