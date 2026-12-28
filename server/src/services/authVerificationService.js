import { Prisma } from '@prisma/client';
import { prisma } from '../config/db.js';
import { isValidId } from '../utils/id.js';
import { hasActiveUserSession, isLoginAllowed, sanitizeUser } from '../models/User.js';
import { verifyAccessToken } from '../utils/jwt.js';

function createAuthError(message, statusCode = 401) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

// Fields every staff request may need. Password, invite and reset secrets are left out on purpose.
const USER_FIELDS = [
  'id', 'name', 'email', 'role', 'cafeId', 'status', 'shiftDetails', 'lastLoginAt', 'tokenVersion',
  'activeSessions', 'inviteUsedAt', 'passwordChangedAt', 'createdAt', 'updatedAt',
];
const CAFE_FIELDS = ['id', 'name', 'slug', 'status', 'location', 'publicUrl', 'branding', 'timezone'];
const SUBSCRIPTION_FIELDS = [
  'id', 'cafeId', 'planId', 'status', 'startDate', 'renewalDate', 'billingCycle', 'source', 'planSnapshot',
  'lastPaymentId', 'trial', 'trialOwnerEmail', 'cancelledAt', 'terminatedAt', 'expiredAt', 'suspendedAt',
  'statusBeforeSuspension', 'cancellations', 'billingDetails', 'createdAt', 'updatedAt',
];
const PLAN_FIELDS = [
  'id', 'name', 'slug', 'monthlyPricePaise', 'yearlyPricePaise', 'tagline', 'description', 'entitlements',
  'features', 'isFeatured', 'billingIntervalDays', 'limits', 'isActive', 'createdAt', 'updatedAt',
];

const toColumn = (field) => field.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
const selectAs = (alias, fields) => fields.map((f) => `${alias}."${toColumn(f)}" AS "${alias}.${f}"`).join(', ');
const pick = (row, alias, fields) => {
  if (!row[`${alias}.id`]) return null;
  const out = Object.fromEntries(fields.map((f) => [f, row[`${alias}.${f}`]]));
  return { ...out, _id: out.id };
};

// Built only from the constants above; the user id is always passed as a parameter
const USER_CONTEXT_COLUMNS = Prisma.raw(
  [
    selectAs('u', USER_FIELDS),
    selectAs('c', CAFE_FIELDS),
    selectAs('s', SUBSCRIPTION_FIELDS),
    selectAs('p', PLAN_FIELDS),
  ].join(', ')
);

/**
 * Loads the user with their cafe, its subscription and plan in ONE database round trip.
 * Prisma's own relation loading sends one query per table, and every staff request starts here.
 */
async function loadUserContext(userId) {
  if (!isValidId(String(userId || ''))) return null;

  const [row] = await prisma.$queryRaw`
    SELECT ${USER_CONTEXT_COLUMNS}
    FROM "users" u
    LEFT JOIN "cafes" c ON c.id = u.cafe_id
    LEFT JOIN "subscriptions" s ON s.cafe_id = c.id
    LEFT JOIN "subscription_plans" p ON p.id = s.plan_id
    WHERE u.id = ${String(userId).trim()}::uuid
  `;
  if (!row) return null;

  const subscription = pick(row, 's', SUBSCRIPTION_FIELDS);
  return {
    user: pick(row, 'u', USER_FIELDS),
    cafe: pick(row, 'c', CAFE_FIELDS),
    subscription: subscription ? { subscription, plan: pick(row, 'p', PLAN_FIELDS) } : null,
  };
}

export function extractBearerToken(authHeader) {
  if (!authHeader || typeof authHeader !== 'string') return null;
  const [scheme, ...rest] = authHeader.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== 'bearer' || rest.length !== 1) {
    return null;
  }
  return rest[0] || null;
}

/**
 * Shared JWT + DB user + session + suspended-cafe verifier used by HTTP `protect`
 * and Socket.IO staff handshake authentication.
 */
export async function verifyAuthenticatedAccessToken(token) {
  if (!token || typeof token !== 'string' || !token.trim()) {
    throw createAuthError('Authentication required. Please provide a Bearer token.', 401);
  }

  let decoded;
  try {
    decoded = verifyAccessToken(token.trim());
  } catch (err) {
    if (err.name === 'TokenExpiredError') {
      throw createAuthError('Your sign-in has expired. Please sign in again.', 401);
    }
    throw createAuthError('Invalid authentication token.', 401);
  }

  if (!decoded?.userId || !decoded?.role || !decoded?.sessionId) {
    throw createAuthError('Invalid authentication token payload.', 401);
  }

  const context = await loadUserContext(decoded.userId);
  const user = context?.user;
  if (!user) {
    throw createAuthError('Authenticated user no longer exists.', 401);
  }

  if (user.status === 'Suspended') {
    throw createAuthError('Account is suspended. Contact your administrator.', 403);
  }

  if (user.status === 'Invite pending') {
    throw createAuthError('Account invitation is pending acceptance.', 403);
  }

  if (!isLoginAllowed(user)) {
    throw createAuthError('Account is not active.', 403);
  }

  if (user.role !== decoded.role) {
    throw createAuthError('User role has changed. Please sign in again.', 401);
  }

  let cafe = null;
  if (user.cafeId) {
    cafe = context.cafe;
    if (!cafe) {
      throw createAuthError('Assigned cafe workspace was not found.', 403);
    }
    if (cafe.status === 'Suspended') {
      throw createAuthError('This cafe workspace is suspended. Contact CafeFlow support.', 403);
    }
  }

  if (!hasActiveUserSession(user.activeSessions, decoded.sessionId)) {
    throw createAuthError('Session has been logged out or revoked.', 401);
  }

  const safeUser = sanitizeUser(user);
  safeUser._id = user.id;

  const cafeId = user.cafeId ? String(user.cafeId) : null;
  return {
    user: safeUser,
    cafe,
    cafeId,
    subscription: cafeId ? context.subscription : null,
    auth: {
      userId: String(user.id),
      role: user.role,
      cafeId,
      sessionId: decoded.sessionId,
    },
  };
}
