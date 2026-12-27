import crypto from 'node:crypto';

export function hashTrackingToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function generateTrackingTokenPair() {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const tokenHash = hashTrackingToken(rawToken);
  return { rawToken, tokenHash };
}

export const Order = {
  hashTrackingToken,
  generateTrackingTokenPair,
};
