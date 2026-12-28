import { ApiError, apiClient } from './apiClient.js';

/**
 * Authenticates staff or platform administrators against POST /api/auth/login.
 * Handles 409 multi-cafe membership selection without treating it as an invalid password.
 */
export async function login({ email, password, cafeId, cafeSlug }) {
  const payload = {
    email: String(email || '').trim(),
    password: String(password || ''),
  };

  if (cafeId !== undefined && cafeId !== null && cafeId !== '') {
    payload.cafeId = cafeId;
  } else if (cafeSlug && typeof cafeSlug === 'string' && cafeSlug.trim()) {
    payload.cafeSlug = cafeSlug.trim();
  }

  try {
    const response = await apiClient.post('/auth/login', payload, {
      auth: false,
      skipUnauthorizedHandler: true,
    });

    return {
      requiresCafeSelection: false,
      token: response?.data?.token || null,
      expiresAt: response?.data?.expiresAt || null,
      user: response?.data?.user || null,
    };
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && err.data?.requiresCafeSelection) {
      return {
        requiresCafeSelection: true,
        memberships: Array.isArray(err.data.memberships) ? err.data.memberships : [],
        message: err.message,
      };
    }
    throw err;
  }
}

/**
 * Fetches and validates the currently authenticated user via GET /api/auth/me.
 */
export async function getCurrentUser(token) {
  const response = await apiClient.get('/auth/me', {
    token,
    skipUnauthorizedHandler: true,
  });
  return response?.data?.user || null;
}

/**
 * Revokes the active session on the backend via POST /api/auth/logout.
 */
export async function logout(token, { allSessions = false } = {}) {
  if (!token) return;
  await apiClient.post(
    '/auth/logout',
    allSessions ? { allSessions: true } : {},
    {
      token,
      skipUnauthorizedHandler: true,
    }
  );
}

/**
 * Accepts a one-time staff invitation via POST /api/auth/accept-invite.
 */
export async function acceptInvite({ token, password }) {
  const response = await apiClient.post(
    '/auth/accept-invite',
    {
      token: String(token || '').trim(),
      password: String(password || ''),
    },
    {
      auth: false,
      skipUnauthorizedHandler: true,
    }
  );

  return {
    message: response?.message || 'Invitation accepted. Account is now active.',
    user: response?.data?.user || null,
  };
}

/** The policies the signed-in owner has not accepted in their current version. */
export async function getPendingPolicies() {
  const response = await apiClient.get('/auth/policies');
  return response?.data?.pending || [];
}

export async function acceptPolicies(acceptedPolicies) {
  await apiClient.post('/auth/policies', { acceptedPolicies });
}

/**
 * Registers a brand-new Cafe workspace and its Owner admin account via POST /api/auth/register.
 */
export async function registerCafeOwner({
  ownerName,
  email,
  password,
  cafeName,
  cafeSlug,
  location,
  address,
  timezone,
  acceptedPolicies,
}) {
  const response = await apiClient.post(
    '/auth/register',
    {
      ownerName: String(ownerName || '').trim(),
      email: String(email || '').trim(),
      password: String(password || ''),
      cafeName: String(cafeName || '').trim(),
      cafeSlug: cafeSlug ? String(cafeSlug).trim() : undefined,
      location: location ? String(location).trim() : '',
      address: address ? String(address).trim() : '',
      timezone: timezone ? String(timezone).trim() : 'Asia/Kolkata',
      acceptedPolicies,
    },
    {
      auth: false,
      skipUnauthorizedHandler: true,
    }
  );

  return {
    token: response?.data?.token || null,
    expiresAt: response?.data?.expiresAt || null,
    user: response?.data?.user || null,
  };
}

/**
 * Asks for a password reset link via POST /api/auth/forgot-password. The server answers the same
 * way whether or not the email has an account.
 */
export async function requestPasswordReset(email) {
  const response = await apiClient.post(
    '/auth/forgot-password',
    { email: String(email || '').trim() },
    { auth: false, skipUnauthorizedHandler: true }
  );
  return {
    message:
      response?.message ||
      'If an account uses that email, we have sent a link to reset the password.',
  };
}

/** Checks a reset link before showing the form: { email (masked), cafeName, role, expiresAt }. */
export async function verifyPasswordResetToken(token) {
  const response = await apiClient.post(
    '/auth/reset-password/verify',
    { token: String(token || '').trim() },
    { auth: false, skipUnauthorizedHandler: true }
  );
  return response?.data || null;
}

/** Sets a new password with a reset link via POST /api/auth/reset-password. */
export async function resetPassword({ token, password }) {
  const response = await apiClient.post(
    '/auth/reset-password',
    { token: String(token || '').trim(), password: String(password || '') },
    { auth: false, skipUnauthorizedHandler: true }
  );
  return {
    message: response?.message || 'Your password has been changed.',
    cafeSlug: response?.data?.cafeSlug || null,
  };
}
