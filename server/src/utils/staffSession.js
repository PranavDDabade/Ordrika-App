import { getEnv } from '../config/env.js';
import { parseDurationToMs } from './jwt.js';
import { getDayBoundsInTimezone } from './timezone.js';

const HOUR_MS = 60 * 60 * 1000;
const ENDS_AT_HOUR = 4;
const MIN_HOURS = 12;

/**
 * When a staff sign-in ends: at 4 in the morning in the cafe's timezone, so one sign-in covers the
 * working day and nobody is signed out during service. It always lasts at least 12 hours, which
 * covers a late shift, and never longer than JWT_EXPIRES_IN.
 */
export function staffSessionExpiry(timezone, now = new Date()) {
  const latest = now.getTime() + parseDurationToMs(getEnv().jwtExpiresIn);
  let end;
  for (let day = 0; !end || end < now.getTime() + MIN_HOURS * HOUR_MS; day += 1) {
    const { start } = getDayBoundsInTimezone(timezone, new Date(now.getTime() + day * 24 * HOUR_MS));
    end = start.getTime() + ENDS_AT_HOUR * HOUR_MS;
  }
  return new Date(Math.min(end, latest));
}
