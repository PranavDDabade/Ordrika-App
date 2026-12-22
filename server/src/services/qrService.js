import { Cafe } from '../models/Cafe.js';
import { Table } from '../models/Table.js';
import { getEnv } from '../config/env.js';
import { resolveIanaTimezone } from '../utils/timezone.js';

function createQrError(message, statusCode) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

export function isPredictableDevQrToken(rawToken) {
  const normalized = String(rawToken || '').trim().toLowerCase();
  if (!normalized) return false;
  if (normalized.startsWith('dev-qr-')) return true;
  // Production QR tokens must be at least 32 chars (128+ bits hex/random)
  if (normalized.length < 32) return true;
  return false;
}

export function extractQrToken(req) {
  const raw =
    req.query?.qrToken ||
    req.query?.token ||
    req.query?.qr ||
    req.body?.qrToken ||
    req.body?.token ||
    req.headers?.['x-qr-token'];

  return typeof raw === 'string' ? raw.trim() : '';
}

function normalizeTimeToMinutes(timeStr) {
  const match = String(timeStr || '')
    .trim()
    .toLowerCase()
    .match(/^(\d{1,2}):(\d{2})\s*(am|pm)$/);
  if (!match) return null;
  let hours = Number(match[1]);
  const minutes = Number(match[2]);
  const period = match[3];
  if (period === 'pm' && hours !== 12) hours += 12;
  if (period === 'am' && hours === 12) hours = 0;
  return hours * 60 + minutes;
}

const PREVIOUS_WEEKDAY = Object.freeze({
  Mon: 'Sun',
  Tue: 'Mon',
  Wed: 'Tue',
  Thu: 'Wed',
  Fri: 'Thu',
  Sat: 'Fri',
  Sun: 'Sat',
});

/**
 * Parses the configured range for a weekday. Unreadable ranges return {} and are treated as open,
 * so a typo in settings never silently stops a cafe from selling.
 */
function parseHoursRange(businessHours, weekday) {
  const isWeekend = weekday === 'Sat' || weekday === 'Sun';
  const raw = String((isWeekend ? businessHours?.weekend : businessHours?.weekday) || '').trim();
  if (/^closed$/i.test(raw)) return { closed: true };

  const segments = raw.split(/[–-]/);
  if (segments.length !== 2) return {};
  const openMin = normalizeTimeToMinutes(segments[0]);
  const closeMin = normalizeTimeToMinutes(segments[1]);
  if (openMin === null || closeMin === null) return {};
  return { openMin, closeMin };
}

export function getCafeOpenState(cafe, now = new Date()) {
  const acceptingOrders = cafe.preferences?.acceptNewOrders !== false;
  const tz = resolveIanaTimezone(cafe.timezone);

  let isWithinHours = true;
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const weekday = parts.find((p) => p.type === 'weekday')?.value || 'Mon';
    const hour = Number(parts.find((p) => p.type === 'hour')?.value || 0);
    const minute = Number(parts.find((p) => p.type === 'minute')?.value || 0);
    const currentMinutes = (hour === 24 ? 0 : hour) * 60 + minute;

    const today = parseHoursRange(cafe.businessHours, weekday);
    const yesterday = parseHoursRange(cafe.businessHours, PREVIOUS_WEEKDAY[weekday]);

    if (today.closed) {
      isWithinHours = false;
    } else if (today.openMin !== undefined) {
      const { openMin, closeMin } = today;
      isWithinHours =
        openMin <= closeMin
          ? currentMinutes >= openMin && currentMinutes <= closeMin
          : currentMinutes >= openMin; // closes after midnight
    }

    // Late-night cafes: still open from yesterday's shift (e.g. 6:00 pm – 2:00 am)
    if (
      yesterday.openMin !== undefined &&
      yesterday.closeMin < yesterday.openMin &&
      currentMinutes <= yesterday.closeMin
    ) {
      isWithinHours = true;
    }
  } catch {
    isWithinHours = true;
  }

  return {
    isOpen: acceptingOrders && isWithinHours,
    acceptingOrders,
    isWithinHours,
    // Whether an order submitted right now would be accepted by the server
    canOrder:
      acceptingOrders &&
      (isWithinHours || cafe.preferences?.acceptOrdersOutsideHours === true),
    openUntilLabel: cafe.openUntilLabel || '',
    businessHours: cafe.businessHours || { weekday: '', weekend: '' },
    timezone: cafe.timezone || '',
  };
}

export async function resolveCafeBySlug(cafeSlug) {
  const normalizedSlug = String(cafeSlug || '').trim().toLowerCase();
  if (!normalizedSlug || !/^[a-z0-9-]+$/.test(normalizedSlug)) {
    throw createQrError('Cafe not found.', 404);
  }

  const cafe = await Cafe.findOne({ slug: normalizedSlug });
  if (!cafe) {
    throw createQrError('Cafe not found.', 404);
  }
  if (cafe.status === 'Suspended') {
    throw createQrError('This cafe is currently suspended.', 403);
  }

  return cafe;
}

/**
 * Resolves a table strictly via its SHA-256 QR token hash scoped to the requested cafeSlug.
 * Rejects missing, invalid, cross-cafe, or revoked QR tokens without leaking private records.
 */
export async function resolveTableByQrToken(
  cafeSlug,
  rawQrToken,
  { requestedTableNumber, nodeEnv } = {}
) {
  const cafe = await resolveCafeBySlug(cafeSlug);
  const effectiveEnv = nodeEnv || getEnv().nodeEnv;

  if (!rawQrToken || typeof rawQrToken !== 'string' || !rawQrToken.trim()) {
    throw createQrError('A valid table QR token is required.', 401);
  }

  const trimmedToken = rawQrToken.trim();
  if (effectiveEnv === 'production' && isPredictableDevQrToken(trimmedToken)) {
    throw createQrError('Invalid or revoked table QR token.', 401);
  }

  const qrTokenHash = Table.hashQrToken(trimmedToken);
  const table = await Table.findOne({
    cafeId: cafe._id,
    qrTokenHash,
  }).select('+qrTokenHash');

  if (!table) {
    throw createQrError('Invalid or revoked table QR token.', 401);
  }

  if (table.qrConfig?.revokedAt) {
    throw createQrError('This table QR token has been revoked.', 403);
  }

  if (requestedTableNumber !== undefined && requestedTableNumber !== null && String(requestedTableNumber).trim() !== '') {
    const requested = String(requestedTableNumber).trim().padStart(2, '0');
    if (requested !== table.number && String(requestedTableNumber).trim() !== table.number) {
      throw createQrError('Table identifier does not match the provided QR token.', 403);
    }
  }

  return { cafe, table };
}
