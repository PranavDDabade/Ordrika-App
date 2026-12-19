export const PLATFORM_ROLES = Object.freeze(['super_admin', 'support_admin']);
export const CAFE_ROLES = Object.freeze(['owner', 'manager', 'kitchen', 'waiter']);

function createForbiddenError(message, statusCode = 403) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

/**
 * Restricts access to requests whose authenticated DB user role is in allowedRoles.
 */
export function requireRole(...allowedRoles) {
  const roles = allowedRoles.flat().filter(Boolean);

  return (req, _res, next) => {
    if (!req.user) {
      return next(createForbiddenError('Authentication required.', 401));
    }

    if (!roles.includes(req.user.role)) {
      return next(createForbiddenError('Access denied: insufficient role permissions.', 403));
    }

    return next();
  };
}

/**
 * Restricts access strictly to platform-level roles without cafe tenancy.
 */
export function requirePlatformRole(...allowedPlatformRoles) {
  const roles = allowedPlatformRoles.flat().filter(Boolean);
  const effectiveRoles = roles.length > 0 ? roles : PLATFORM_ROLES;

  return (req, _res, next) => {
    if (!req.user) {
      return next(createForbiddenError('Authentication required.', 401));
    }

    if (!PLATFORM_ROLES.includes(req.user.role) || req.user.cafeId !== null) {
      return next(createForbiddenError('Access denied: platform role required.', 403));
    }

    if (!effectiveRoles.includes(req.user.role)) {
      return next(createForbiddenError('Access denied: insufficient platform permissions.', 403));
    }

    return next();
  };
}

function enforceCafeAccess(req, _res, next) {
  if (!req.user) {
    return next(createForbiddenError('Authentication required.', 401));
  }

  // Platform roles must never accidentally receive cafe staff permissions
  if (PLATFORM_ROLES.includes(req.user.role)) {
    return next(
      createForbiddenError('Access denied: platform accounts cannot access cafe-staff routes.', 403)
    );
  }

  if (!CAFE_ROLES.includes(req.user.role)) {
    return next(createForbiddenError('Access denied: valid cafe staff role required.', 403));
  }

  if (!req.cafeId || !req.user.cafeId) {
    return next(createForbiddenError('Access denied: no cafe workspace assigned.', 403));
  }

  // Reject explicit client attempts to target another cafe via params, query, or body
  const requestedCafeId = req.params?.cafeId || req.query?.cafeId || req.body?.cafeId;
  if (requestedCafeId && String(requestedCafeId) !== req.cafeId) {
    return next(createForbiddenError('Access denied: cross-cafe access is forbidden.', 403));
  }

  const requestedCafeSlug = req.params?.cafeSlug || req.query?.cafeSlug;
  if (
    requestedCafeSlug &&
    req.cafe?.slug &&
    String(requestedCafeSlug).trim().toLowerCase() !== req.cafe.slug
  ) {
    return next(createForbiddenError('Access denied: cross-cafe access is forbidden.', 403));
  }

  // Trusted tenant filter derived exclusively from authenticated user
  req.cafeScope = { cafeId: req.user.cafeId };

  return next();
}

/**
 * Validates cafe membership & tenant isolation.
 * Supports both `router.use(requireCafeAccess)` and `router.use(requireCafeAccess())`.
 */
export function requireCafeAccess(reqOrOptions, res, next) {
  if (reqOrOptions && res && typeof next === 'function') {
    return enforceCafeAccess(reqOrOptions, res, next);
  }
  return enforceCafeAccess;
}
