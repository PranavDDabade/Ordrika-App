/**
 * Maps cafe display timezone strings (e.g. "America / New York (EST)") or IANA names
 * into valid IANA timezone identifiers, defaulting safely to "UTC".
 */
export function resolveIanaTimezone(rawTimezone) {
  const tz = String(rawTimezone || '').trim();
  if (!tz) return 'UTC';
  if (tz.includes('New York')) return 'America/New_York';
  if (tz.includes('Kolkata')) return 'Asia/Kolkata';

  const candidate = tz
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*\([^)]*\)\s*/g, '')
    .replace(/\s+/g, '_');

  try {
    Intl.DateTimeFormat(undefined, { timeZone: candidate });
    return candidate;
  } catch {
    return 'UTC';
  }
}

export function isValidIanaTimezone(rawTimezone) {
  const tz = String(rawTimezone || '').trim();
  if (!tz) return false;
  if (tz.includes('New York') || tz.includes('Kolkata')) return true;
  const candidate = tz
    .replace(/\s*\/\s*/g, '/')
    .replace(/\s*\([^)]*\)\s*/g, '')
    .replace(/\s+/g, '_');
  try {
    Intl.DateTimeFormat(undefined, { timeZone: candidate });
    return true;
  } catch {
    return false;
  }
}

function getDatePartsInTz(timeZone, date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);

  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') {
      map[p.type] = Number(p.value);
    }
  }
  const hour = map.hour === 24 ? 0 : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
    second: map.second,
  };
}

function getTzOffsetMs(timeZone, utcDate) {
  const p = getDatePartsInTz(timeZone, utcDate);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second, 0);
  // Round to nearest minute to eliminate millisecond truncation drift
  return Math.round((asUtc - utcDate.getTime()) / 60000) * 60000;
}

/**
 * UTC start and end of a calendar day ("YYYY-MM-DD") in the cafe's timezone, or null when the
 * text is not a real date.
 */
export function getDateBoundsInTimezone(rawTimezone, ymd) {
  const str = String(ymd || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(str)) return null;
  const [year, month, day] = str.split('-').map(Number);
  const probe = new Date(`${str}T12:00:00.000Z`);
  if (Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== str) return null;
  return boundsOfLocalDay(resolveIanaTimezone(rawTimezone), year, month, day);
}

/**
 * Computes exact UTC start and end Date boundaries for "today" in the cafe's timezone.
 */
export function getDayBoundsInTimezone(rawTimezone, now = new Date()) {
  const timeZone = resolveIanaTimezone(rawTimezone);
  const { year, month, day } = getDatePartsInTz(timeZone, now);
  return boundsOfLocalDay(timeZone, year, month, day);
}

function boundsOfLocalDay(timeZone, year, month, day) {
  const targetMidnightUtc = Date.UTC(year, month - 1, day, 0, 0, 0, 0);
  let offsetStart = getTzOffsetMs(timeZone, new Date(targetMidnightUtc));
  let start = new Date(targetMidnightUtc - offsetStart);
  // Refine once across DST transitions
  offsetStart = getTzOffsetMs(timeZone, start);
  start = new Date(targetMidnightUtc - offsetStart);

  const nextMidnightUtc = Date.UTC(year, month - 1, day + 1, 0, 0, 0, 0);
  let offsetEnd = getTzOffsetMs(timeZone, new Date(nextMidnightUtc));
  let end = new Date(nextMidnightUtc - offsetEnd - 1);
  offsetEnd = getTzOffsetMs(timeZone, end);
  end = new Date(nextMidnightUtc - offsetEnd - 1);

  return { timeZone, start, end };
}
