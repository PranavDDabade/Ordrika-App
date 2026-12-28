import crypto from 'node:crypto';
import { decryptTrackingToken, encryptTrackingToken } from '../utils/tokenCrypto.js';

const JOIN_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function hashParticipantToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function generateParticipantCredential() {
  const rawToken = crypto.randomBytes(32).toString('hex');
  return {
    participantId: `p_${crypto.randomBytes(8).toString('hex')}`,
    rawToken,
    tokenHash: hashParticipantToken(rawToken),
  };
}

/** The secret in a group's invitation link. Never the group's access code. */
export function generateInviteToken() {
  return crypto.randomBytes(24).toString('hex');
}

export function hashInviteToken(rawToken) {
  return crypto.createHash('sha256').update(`invite:${String(rawToken)}`).digest('hex');
}

export function normalizeJoinCode(raw) {
  const cleaned = String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z2-9]{6,12}$/.test(cleaned)) return '';
  return cleaned;
}

export function hashJoinCode({ cafeId, sessionId, joinCode }) {
  const normalized = normalizeJoinCode(joinCode);
  return crypto
    .createHash('sha256')
    .update(`${String(cafeId)}:${String(sessionId)}:${normalized}`)
    .digest('hex');
}

export function generateBillingPartyCode({ cafeId, tableId, sessionId }) {
  const bytes = crypto.randomBytes(8);
  let rawCode = '';
  for (let i = 0; i < 8; i += 1) {
    rawCode += JOIN_CODE_ALPHABET[bytes[i] % JOIN_CODE_ALPHABET.length];
  }
  const codeHash = hashJoinCode({ cafeId, sessionId, joinCode: rawCode });
  const codeEncrypted = encryptTrackingToken(rawCode, {
    cafeId: String(cafeId),
    tableId: String(tableId),
    idempotencyKey: `party:${String(sessionId)}`,
  });
  return { rawCode, codeHash, codeEncrypted };
}

export function decryptBillingPartyCode(party) {
  if (!party?.joinCodeEncrypted) return '';
  try {
    return (
      decryptTrackingToken(party.joinCodeEncrypted, {
        cafeId: String(party.cafeId),
        tableId: String(party.tableId),
        idempotencyKey: `party:${String(party.tableSessionId)}`,
      }) || ''
    );
  } catch {
    return '';
  }
}

export const TableSession = {
  hashParticipantToken,
  generateParticipantCredential,
  normalizeJoinCode,
  hashJoinCode,
  generateBillingPartyCode,
  decryptBillingPartyCode,
};
