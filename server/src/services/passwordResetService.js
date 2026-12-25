import { User } from '../models/User.js';
import { Cafe } from '../models/Cafe.js';
import { SecurityEvent } from '../models/SecurityEvent.js';
import { appUrl, isEmailConfigured, sendEmail } from './emailService.js';
import { passwordChangedEmail, passwordResetEmail } from './emailTemplates.js';

export const RESET_TOKEN_TTL_MINUTES = 30;
// A second request for the same account within this window sends nothing (stops inbox flooding)
export const RESET_REQUEST_COOLDOWN_MS = 60 * 1000;
export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
// Accounts that can reset: anyone who could sign in. Invited staff use their invite link instead,
// and a suspended account must be restored by the cafe owner first.
const RESETTABLE_STATUSES = ['Active', 'On shift', 'Off shift'];

// The same answer whether or not the email has an account, so the form can't reveal who signs up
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
    await SecurityEvent.create({
      event,
      action,
      userId: user._id,
      userName: user.name,
      cafeId: user.cafeId || null,
      workspaceName: cafe?.name || (user.cafeId ? '' : 'CafeFlow Platform'),
      reason: ip ? `IP ${String(ip).slice(0, 60)}` : '',
      occurredAt: new Date(),
    });
  } catch (err) {
    console.error(`[password-reset] audit failed: ${err?.message || err}`);
  }
}

/**
 * POST /api/auth/forgot-password
 * Creates a one-time reset link for every workspace this email signs in to and emails them in one
 * message. Always resolves the same way, so callers reply with FORGOT_PASSWORD_MESSAGE whatever
 * happened. Returns how many accounts got a link (for tests and logs only, never the response).
 */
export async function requestPasswordReset({ email: rawEmail, ip = '' }) {
  const email = normalizeEmail(rawEmail);
  if (!email) throw httpError('A valid email address is required.', 400);

  const now = Date.now();
  const candidates = await User.find({ email, status: { $in: RESETTABLE_STATUSES } }).select(
    '+resetRequestedAt'
  );
  const due = candidates.filter(
    (u) => !u.resetRequestedAt || now - u.resetRequestedAt.getTime() >= RESET_REQUEST_COOLDOWN_MS
  );
  if (due.length === 0) return { accounts: 0, emailed: false };

  const cafeIds = due.map((u) => u.cafeId).filter(Boolean);
  const cafes = cafeIds.length
    ? await Cafe.find({ _id: { $in: cafeIds } }).select('_id name slug status').lean()
    : [];
  const cafeById = new Map(cafes.map((c) => [String(c._id), c]));

  const expiresAt = new Date(now + RESET_TOKEN_TTL_MINUTES * 60 * 1000);
  const accounts = [];
  for (const user of due) {
    const cafe = user.cafeId ? cafeById.get(String(user.cafeId)) : null;
    if (user.cafeId && !cafe) continue; // account of a deleted cafe
    const { rawToken, tokenHash } = User.generateRandomToken(32);
    // A new request replaces any earlier link, so only the newest email works
    await User.updateOne(
      { _id: user._id },
      { $set: { resetTokenHash: tokenHash, resetExpiresAt: expiresAt, resetRequestedAt: new Date(now) } }
    );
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

async function findUserByResetToken(rawToken, extraFields = '') {
  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const user = await User.findOne({ resetTokenHash: User.hashToken(token) }).select(
    `+resetTokenHash +resetExpiresAt ${extraFields}`.trim()
  );
  if (!user) return null;
  if (!user.resetExpiresAt || user.resetExpiresAt.getTime() <= Date.now()) return null;
  if (!RESETTABLE_STATUSES.includes(user.status)) return null;
  return user;
}

const INVALID_LINK =
  'This reset link is invalid or has expired. Ask for a new one from the "Forgot password" page.';

/**
 * POST /api/auth/reset-password/verify
 * Lets the reset page say whose password it is changing before the user types a new one.
 */
export async function verifyPasswordResetToken({ token }) {
  const user = await findUserByResetToken(token);
  if (!user) throw httpError(INVALID_LINK, 400, 'RESET_LINK_INVALID');
  const cafe = user.cafeId ? await Cafe.findById(user.cafeId).select('name').lean() : null;
  return {
    email: maskEmail(user.email),
    cafeName: cafe?.name || '',
    role: user.role,
    expiresAt: user.resetExpiresAt,
  };
}

/**
 * POST /api/auth/reset-password
 * Sets the new password, uses up the link, signs the account out everywhere and emails a notice.
 */
export async function resetPassword({ token, password, ip = '' }) {
  validateNewPassword(password);
  const user = await findUserByResetToken(token, '+passwordHash +activeSessions');
  if (!user) throw httpError(INVALID_LINK, 400, 'RESET_LINK_INVALID');

  // Use the link up first, atomically, so two submits of the same link can't both succeed
  const claimed = await User.updateOne(
    { _id: user._id, resetTokenHash: user.resetTokenHash },
    { $set: { resetTokenHash: null, resetExpiresAt: null } }
  );
  if (claimed.modifiedCount !== 1) throw httpError(INVALID_LINK, 400, 'RESET_LINK_INVALID');

  await user.setPassword(password);
  user.resetTokenHash = null;
  user.resetExpiresAt = null;
  user.passwordChangedAt = new Date();
  user.revokeAllSessions();
  await user.save();

  const cafe = user.cafeId ? await Cafe.findById(user.cafeId).select('name slug').lean() : null;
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
    when: user.passwordChangedAt,
    loginUrl: appUrl('/login'),
    forgotUrl: appUrl('/forgot-password'),
  });
  // Not awaited: the new password works whether or not the notice gets through
  sendEmail({
    to: user.email,
    ...notice,
    tags: [{ name: 'category', value: 'password_changed' }],
  }).catch(() => {});

  // The login page uses the slug to open the right workspace when one email has several
  return { email: user.email, cafeSlug: cafe?.slug || null };
}
