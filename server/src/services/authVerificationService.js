import mongoose from 'mongoose';
import { User } from '../models/User.js';
import { Cafe } from '../models/Cafe.js';
import { Subscription } from '../models/Subscription.js';
import { SubscriptionPlan } from '../models/SubscriptionPlan.js';
import { verifyAccessToken } from '../utils/jwt.js';

function createAuthError(message, statusCode = 401) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

// Cafe fields every staff request may need (timezone too, so services skip a second lookup)
const CAFE_FIELDS = ['_id', 'name', 'slug', 'status', 'location', 'publicUrl', 'branding', 'timezone'];

/**
 * Loads the user with their cafe, its subscription and plan in ONE database round trip.
 * Every staff request starts here, and with a remote database each round trip costs about as
 * much as the network distance, so four sequential lookups were the slowest part of a request.
 */
async function loadUserContext(userId) {
  if (!mongoose.Types.ObjectId.isValid(String(userId))) return null;
  const [row] = await User.aggregate([
    { $match: { _id: new mongoose.Types.ObjectId(String(userId)) } },
    { $limit: 1 },
    // Secrets never leave the database here (activeSessions is needed for the session check)
    {
      $project: {
        passwordHash: 0,
        inviteTokenHash: 0,
        inviteExpiresAt: 0,
        resetTokenHash: 0,
        resetExpiresAt: 0,
        resetRequestedAt: 0,
      },
    },
    {
      $lookup: {
        from: Cafe.collection.name,
        localField: 'cafeId',
        foreignField: '_id',
        pipeline: [{ $project: Object.fromEntries(CAFE_FIELDS.map((f) => [f, 1])) }],
        as: 'cafeDocs',
      },
    },
    {
      $lookup: {
        from: Subscription.collection.name,
        localField: 'cafeId',
        foreignField: 'cafeId',
        pipeline: [
          { $limit: 1 },
          {
            $lookup: {
              from: SubscriptionPlan.collection.name,
              localField: 'planId',
              foreignField: '_id',
              as: 'planDocs',
            },
          },
        ],
        as: 'subscriptionDocs',
      },
    },
  ]);
  if (!row) return null;

  const { cafeDocs, subscriptionDocs, ...userDoc } = row;
  const subDoc = subscriptionDocs?.[0] || null;
  let subscription = null;
  if (subDoc) {
    const { planDocs, ...rest } = subDoc;
    subscription = {
      subscription: Subscription.hydrate(rest),
      plan: planDocs?.[0] ? SubscriptionPlan.hydrate(planDocs[0]) : null,
    };
  }
  return {
    user: User.hydrate(userDoc),
    cafe: cafeDocs?.[0] ? Cafe.hydrate(cafeDocs[0]) : null,
    subscription,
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
      throw createAuthError('Authentication token has expired.', 401);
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

  if (!user.isLoginAllowed()) {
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

  if (!user.hasActiveSession(decoded.sessionId)) {
    throw createAuthError('Session has been logged out or revoked.', 401);
  }

  user.activeSessions = undefined;

  const cafeId = user.cafeId ? user.cafeId.toString() : null;
  return {
    user,
    cafe,
    cafeId,
    // Already loaded, so the subscription check needs no extra round trip (null: not loaded)
    subscription: cafeId ? context.subscription : null,
    auth: {
      userId: user._id.toString(),
      role: user.role,
      cafeId,
      sessionId: decoded.sessionId,
    },
  };
}
