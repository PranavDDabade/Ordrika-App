import crypto from 'node:crypto';
import { encryptQrToken } from '../utils/tokenCrypto.js';

export function hashQrToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function buildRegeneratedQrFields({ cafeId, tableId, currentQrConfig = {} }) {
  const rawToken = crypto.randomBytes(24).toString('hex');
  const qrTokenHash = hashQrToken(rawToken);
  const qrTokenEncrypted = encryptQrToken(rawToken, { cafeId, tableId });
  const qrConfig = {
    destinationPath: currentQrConfig.destinationPath || '',
    printFormat: currentQrConfig.printFormat || 'Table tent · A6',
    brandColor: currentQrConfig.brandColor || '#173F35',
    scansToday: currentQrConfig.scansToday || 0,
    ...currentQrConfig,
    version: (currentQrConfig.version || 0) + 1,
    lastGeneratedAt: new Date().toISOString(),
    revokedAt: null,
  };
  return { rawToken, qrTokenHash, qrTokenEncrypted, qrConfig };
}

export function buildRevokedQrFields(currentQrConfig = {}) {
  return {
    qrTokenHash: null,
    qrTokenEncrypted: null,
    qrConfig: {
      destinationPath: currentQrConfig.destinationPath || '',
      printFormat: currentQrConfig.printFormat || 'Table tent · A6',
      brandColor: currentQrConfig.brandColor || '#173F35',
      version: currentQrConfig.version || 1,
      scansToday: currentQrConfig.scansToday || 0,
      lastGeneratedAt: currentQrConfig.lastGeneratedAt || null,
      ...currentQrConfig,
      revokedAt: new Date().toISOString(),
    },
  };
}

export const Table = { hashQrToken };
