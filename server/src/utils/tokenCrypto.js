import crypto from 'node:crypto';
import { getEnv } from '../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const VERSION_PREFIX = 'v1';

function buildAad({ cafeId, tableId, idempotencyKey }) {
  return Buffer.from(
    `${String(cafeId)}:${String(tableId)}:${String(idempotencyKey)}`,
    'utf8'
  );
}

function getKeyBuffer() {
  const { tokenEncryptionKey } = getEnv();
  return Buffer.from(tokenEncryptionKey, 'hex');
}

/**
 * Encrypts a raw customer tracking token using AES-256-GCM with AAD bound
 * to the specific cafe, table, and idempotency key so ciphertext cannot be
 * replayed across cafes, tables, or keys.
 */
export function encryptTrackingToken(rawToken, context) {
  if (!rawToken || typeof rawToken !== 'string') {
    throw new Error('Cannot encrypt empty tracking token');
  }
  const key = getKeyBuffer();
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(buildAad(context));

  const encrypted = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();

  return `${VERSION_PREFIX}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

/**
 * Decrypts and authenticates a stored tracking token for an idempotent retry.
 * Throws if ciphertext is tampered with or bound to a different cafe/table/idempotencyKey.
 */
export function decryptTrackingToken(payload, context) {
  if (!payload || typeof payload !== 'string') {
    throw new Error('Missing encrypted tracking token payload');
  }

  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error('Invalid encrypted tracking token format');
  }

  const [, ivHex, tagHex, cipherHex] = parts;
  const key = getKeyBuffer();
  const iv = Buffer.from(ivHex, 'hex');
  const authTag = Buffer.from(tagHex, 'hex');
  const ciphertext = Buffer.from(cipherHex, 'hex');

  const decipher = crypto.createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(buildAad(context));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  return decrypted.toString('utf8');
}
