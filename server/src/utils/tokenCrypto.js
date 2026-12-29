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

// ─── TABLE QR TOKENS ──────────────────────────────────────────────────────────
// Table QR tokens are verified by SHA-256 hash, but admins also need to re-display
// (and re-print) the *current* QR without rotating it. We therefore keep an
// AES-256-GCM copy bound to the cafe + table so it cannot be moved to another table.

function buildQrAad({ cafeId, tableId }) {
  return Buffer.from(`table-qr:${String(cafeId)}:${String(tableId)}`, 'utf8');
}

export function encryptQrToken(rawToken, context) {
  if (!rawToken || typeof rawToken !== 'string') {
    throw new Error('Cannot encrypt empty QR token');
  }
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, getKeyBuffer(), iv);
  cipher.setAAD(buildQrAad(context));
  const encrypted = Buffer.concat([cipher.update(rawToken, 'utf8'), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return `${VERSION_PREFIX}:${iv.toString('hex')}:${authTag.toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptQrToken(payload, context) {
  const parts = typeof payload === 'string' ? payload.split(':') : [];
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error('Invalid encrypted QR token format');
  }
  const [, ivHex, tagHex, cipherHex] = parts;
  const decipher = crypto.createDecipheriv(ALGORITHM, getKeyBuffer(), Buffer.from(ivHex, 'hex'));
  decipher.setAAD(buildQrAad(context));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()]).toString('utf8');
}

// ─── OTHER SECRETS ────────────────────────────────────────────────────────────
// Keys a cafe hands over, e.g. its WhatsApp access token. `label` names the owner of the secret
// ("whatsapp:<cafe id>"), so a stored value cannot be moved to another cafe.

export function encryptSecret(secret, label) {
  if (!secret || typeof secret !== 'string') throw new Error('Cannot encrypt an empty secret');
  const iv = crypto.randomBytes(IV_BYTES);
  const cipher = crypto.createCipheriv(ALGORITHM, getKeyBuffer(), iv);
  cipher.setAAD(Buffer.from(`secret:${label}`, 'utf8'));
  const encrypted = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return `${VERSION_PREFIX}:${iv.toString('hex')}:${cipher.getAuthTag().toString('hex')}:${encrypted.toString('hex')}`;
}

export function decryptSecret(payload, label) {
  const parts = typeof payload === 'string' ? payload.split(':') : [];
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) throw new Error('Invalid encrypted secret format');
  const [, ivHex, tagHex, cipherHex] = parts;
  const decipher = crypto.createDecipheriv(ALGORITHM, getKeyBuffer(), Buffer.from(ivHex, 'hex'));
  decipher.setAAD(Buffer.from(`secret:${label}`, 'utf8'));
  decipher.setAuthTag(Buffer.from(tagHex, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(cipherHex, 'hex')), decipher.final()]).toString('utf8');
}
