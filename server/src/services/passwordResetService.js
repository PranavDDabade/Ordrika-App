import { prisma } from '../config/db.js';
import { generateRandomToken, hashPassword, hashToken } from '../models/User.js';
import { disconnectStaffSockets } from '../socket/socketEvents.js';
import { logError } from '../utils/logger.js';
import { appUrl, isEmailConfigured, sendEmail } from './emailService.js';
import { passwordChangedEmail, passwordResetEmail } from './emailTemplates.js';

export const RESET_TOKEN_TTL_MINUTES = 30;
export const RESET_REQUEST_COOLDOWN_MS = 60 * 1000;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const RESETTABLE_STATUSES = ['Active', 'On shift', 'Off shift'];

export const FORGOT_PASSWORD_MESSAGE =
  'If an account uses that email, we have sent a link to reset the password. Check your inbox and spam folder.';

function httpError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

export function normalizeEmail(raw) {
  const email = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  return EMAIL_PATTERN.test(email) && email.length <= 254 ? email : '';
}

export function validateNewPassword(password) {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    throw httpError(`Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`, 400);
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    throw httpError(`Password must be at most ${PASSWORD_MAX_LENGTH} characters long.`, 400);
  }
  if (!password.trim()) {
    throw httpError('Password cannot be only spaces.', 400);
  }
}

function maskEmail(email) {
  const [local, domain] = String(email).split('@');
  if (!domain) return '';
  if (local.length <= 2) return `${local[0]}*@${domain}`;
  return `${local[0]}${'*'.repeat(local.length - 2)}${local[local.length - 1]}@${domain}`;
}

async function audit({ user, cafe, action, event, ip }) {
  try {
    await prisma.securityEvent.create({
      data: {
        event,
        action,
        userId: user.id,
        userName: user.name,
        cafeId: user.cafeId || null,
        workspaceName: cafe?.name || (user.cafeId ? '' : 'CafeFlow Platform'),
        reason: ip ? `IP ${String(ip).slice(0, 60)}` : '',
        occurredAt: new Date(),
      },
    });
  } catch (err) {
    logError('password-reset audit', err);
  }
}

/**
 * POST /api/auth/forgot-password
 */
export async function requestPasswordReset({ email: rawEmail, ip = '' }) {
  const email = normalizeEmail(rawEmail);
  if (!email) throw httpError('A valid email address is required.', 400);

  const now = Date.now();
  const candidates = await prisma.user.findMany({
    where: { email, status: { in: RESETTABLE_STATUSES } },
  });
  const due = candidates.filter(
    (u) => !u.resetRequestedAt || now - new Date(u.resetRequestedAt).getTime() >= RESET_REQUEST_COOLDOWN_MS
  );
  if (due.length === 0) return { accounts: 0, emailed: false };

  const cafeIds = [...new Set(due.map((u) => u.cafeId).filter(Boolean))];
  const cafes = cafeIds.length
    ? await prisma.cafe.findMany({
        where: { id: { in: cafeIds } },
        select: { id: true, name: true, slug: true, status: true },
      })
    : [];
  const cafeById = new Map(cafes.map((c) => [c.id, c]));

  const expiresAt = new Date(now + RESET_TOKEN_TTL_MINUTES * 60 * 1000);
  const accounts = [];
  for (const user of due) {
    const cafe = user.cafeId ? cafeById.get(user.cafeId) : null;
    if (user.cafeId && !cafe) continue;
    const { rawToken, tokenHash } = generateRandomToken(32);

    await prisma.user.update({
      where: { id: user.id },
      data: {
        resetTokenHash: tokenHash,
        resetExpiresAt: expiresAt,
        resetRequestedAt: new Date(now),
      },
    });

    accounts.push({
      user,
      cafe,
      cafeName: cafe?.name || '',
      role: user.role,
      url: appUrl(`/reset-password?token=${rawToken}`),
    });
    await audit({
      user,
      cafe,
      ip,
      action: 'auth.password.reset_requested',
      event: `Password reset requested for ${user.email}`,
    });
  }
  if (accounts.length === 0) return { accounts: 0, emailed: false };

  const { subject, html, text } = passwordResetEmail({
    name: accounts[0].user.name,
    accounts: accounts.map(({ cafeName, role, url }) => ({ cafeName, role, url })),
    expiresMinutes: RESET_TOKEN_TTL_MINUTES,
  });
  const result = await sendEmail({
    to: email,
    subject,
    html,
    text,
    tags: [{ name: 'category', value: 'password_reset' }],
  });
  return { accounts: accounts.length, emailed: result.sent, emailConfigured: isEmailConfigured() };
}

async function findUserByResetToken(rawToken) {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const user = await prisma.user.findFirst({
    where: { resetTokenHash: hashToken(token) },
  });
  if (!user) return null;
  if (!user.resetExpiresAt || new Date(user.resetExpiresAt).getTime() <= Date.now()) return null;
  if (!RESETTABLE_STATUSES.includes(user.status)) return null;
  return user;
}

const INVALID_LINK =
  'This reset link is invalid or has expired. Ask for a new one from the "Forgot password" page.';

/**
 * POST /api/auth/reset-password/verify
 */
export async function verifyPasswordResetToken({ token }) {
  const user = await findUserByResetToken(token);
  if (!user) throw httpError(INVALID_LINK, 400, 'RESET_LINK_INVALID');
  const cafe = user.cafeId
    ? await prisma.cafe.findUnique({ where: { id: user.cafeId }, select: { name: true } })
    : null;
  return {
    email: maskEmail(user.email),
    cafeName: cafe?.name || '',
    role: user.role,
    expiresAt: user.resetExpiresAt,
  };
}

/**
 * POST /api/auth/reset-password
 */
export async function resetPassword({ token, password, ip = '' }) {
  validateNewPassword(password);
  const user = await findUserByResetToken(token);
  if (!user) throw httpError(INVALID_LINK, 400, 'RESET_LINK_INVALID');

  const newPasswordHash = await hashPassword(password);
  const changedAt = new Date();

  const claimed = await prisma.user.updateMany({
    where: { id: user.id, resetTokenHash: user.resetTokenHash },
    data: {
      passwordHash: newPasswordHash,
      resetTokenHash: null,
      resetExpiresAt: null,
      passwordChangedAt: changedAt,
      activeSessions: [],
      tokenVersion: { increment: 1 },
    },
  });
  if (claimed.count !== 1) throw httpError(INVALID_LINK, 400, 'RESET_LINK_INVALID');
  disconnectStaffSockets({ userId: user.id });

  const cafe = user.cafeId
    ? await prisma.cafe.findUnique({ where: { id: user.cafeId }, select: { name: true, slug: true } })
    : null;
  await audit({
    user,
    cafe,
    ip,
    action: 'auth.password.reset',
    event: `Password reset by email link for ${user.email}`,
  });

  const notice = passwordChangedEmail({
    name: user.name,
    cafeName: cafe?.name || '',
    when: changedAt,
    loginUrl: appUrl('/login'),
    forgotUrl: appUrl('/forgot-password'),
  });
  sendEmail({
    to: user.email,
    ...notice,
    tags: [{ name: 'category', value: 'password_changed' }],
  }).catch(() => {});

  return { email: user.email, cafeSlug: cafe?.slug || null };
}
