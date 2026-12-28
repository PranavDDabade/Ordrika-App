import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';

const SALT_ROUNDS = 10;
const ACTIVE_LOGIN_STATUSES = ['Active', 'On shift', 'Off shift'];
const MAX_ACTIVE_SESSIONS = 10;

export function hashToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken)).digest('hex');
}

export function generateRandomToken(byteLength = 32) {
  const rawToken = crypto.randomBytes(byteLength).toString('hex');
  const tokenHash = hashToken(rawToken);
  return { rawToken, tokenHash };
}

export async function hashPassword(plainPassword) {
  if (!plainPassword || typeof plainPassword !== 'string' || plainPassword.length < 8) {
    throw new Error('Password must be at least 8 characters long.');
  }
  return bcrypt.hash(plainPassword, SALT_ROUNDS);
}

export async function comparePassword(passwordHash, candidatePassword) {
  if (!passwordHash || !candidatePassword) return false;
  return bcrypt.compare(candidatePassword, passwordHash);
}

let nobodysHash;
/** Takes as long as a real check, so the answer time does not show whether an email has an account. */
export async function compareWithNobody(candidatePassword) {
  nobodysHash ||= bcrypt.hash(generateRandomToken().rawToken, SALT_ROUNDS);
  return comparePassword(await nobodysHash, candidatePassword);
}

export function isLoginAllowed(user) {
  return Boolean(user && ACTIVE_LOGIN_STATUSES.includes(user.status));
}

export function appendUserSession(existingSessions, sessionId, expiresAt) {
  const now = Date.now();
  const sessionIdHash = hashToken(sessionId);
  const sessions = Array.isArray(existingSessions) ? existingSessions : [];
  const validExisting = sessions.filter(
    (s) => s?.expiresAt && new Date(s.expiresAt).getTime() > now
  );
  validExisting.push({
    sessionIdHash,
    expiresAt: expiresAt instanceof Date ? expiresAt.toISOString() : expiresAt,
    createdAt: new Date(now).toISOString(),
  });
  return validExisting.slice(-MAX_ACTIVE_SESSIONS);
}

export function hasActiveUserSession(existingSessions, sessionId) {
  if (!sessionId) return false;
  const now = Date.now();
  const targetHash = hashToken(sessionId);
  const sessions = Array.isArray(existingSessions) ? existingSessions : [];
  return sessions.some(
    (s) =>
      s?.sessionIdHash === targetHash &&
      s?.expiresAt &&
      new Date(s.expiresAt).getTime() > now
  );
}

export function removeUserSession(existingSessions, sessionId) {
  if (!sessionId) return { nextSessions: existingSessions || [], revoked: false };
  const targetHash = hashToken(sessionId);
  const sessions = Array.isArray(existingSessions) ? existingSessions : [];
  const nextSessions = sessions.filter((s) => s?.sessionIdHash !== targetHash);
  return { nextSessions, revoked: nextSessions.length < sessions.length };
}

export function sanitizeUser(user) {
  if (!user) return null;
  const copy = { ...user };
  delete copy.passwordHash;
  delete copy.activeSessions;
  delete copy.inviteTokenHash;
  delete copy.inviteExpiresAt;
  delete copy.resetTokenHash;
  delete copy.resetExpiresAt;
  delete copy.resetRequestedAt;
  return copy;
}

export const User = {
  hashToken,
  generateRandomToken,
  hashPassword,
  comparePassword,
  isLoginAllowed,
  appendUserSession,
  hasActiveUserSession,
  removeUserSession,
  sanitizeUser,
};
