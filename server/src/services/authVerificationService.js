import { User } from '../models/User.js';
import { Cafe } from '../models/Cafe.js';
import { verifyAccessToken } from '../utils/jwt.js';

function createAuthError(message, statusCode = 401) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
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

  const user = await User.findById(decoded.userId).select('+activeSessions');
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
    cafe = await Cafe.findById(user.cafeId).select('_id name slug status location publicUrl branding');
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
    auth: {
      userId: user._id.toString(),
      role: user.role,
      cafeId,
      sessionId: decoded.sessionId,
    },
  };
}
