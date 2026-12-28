import jwt from 'jsonwebtoken';
import { getEnv } from '../config/env.js';

const UNIT_MS = {
  ms: 1,
  s: 1000,
  m: 60 * 1000,
  h: 60 * 60 * 1000,
  d: 24 * 60 * 60 * 1000,
  w: 7 * 24 * 60 * 60 * 1000,
  y: 365 * 24 * 60 * 60 * 1000,
};

export function parseDurationToMs(expiresIn) {
  if (typeof expiresIn === 'number' && Number.isFinite(expiresIn)) {
    return expiresIn * 1000;
  }
  const str = String(expiresIn || '7d').trim();
  const match = str.match(/^(\d+)(ms|s|m|h|d|w|y)?$/i);
  if (!match) {
    return 7 * 24 * 60 * 60 * 1000;
  }
  const value = Number(match[1]);
  const unit = (match[2] || 's').toLowerCase();
  return value * (UNIT_MS[unit] || 1000);
}

/**
 * Signs a minimal JWT payload containing only userId, role, and sessionId.
 */
export function signAccessToken({ userId, role, sessionId, expiresAt }, options = {}) {
  const env = getEnv();
  const secret = options.secret || env.jwtSecret;
  const expiresIn = expiresAt
    ? Math.floor((expiresAt.getTime() - Date.now()) / 1000)
    : options.expiresIn || env.jwtExpiresIn;

  return jwt.sign(
    {
      userId: String(userId),
      role,
      sessionId,
    },
    secret,
    { expiresIn }
  );
}

export function verifyAccessToken(token, options = {}) {
  const env = getEnv();
  const secret = options.secret || env.jwtSecret;
  return jwt.verify(token, secret);
}
