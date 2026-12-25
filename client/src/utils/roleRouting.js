export const ROLE_DEFAULT_ROUTES = Object.freeze({
  owner: '/admin/dashboard',
  manager: '/admin/dashboard',
  kitchen: '/kitchen/dashboard',
  waiter: '/waiter/tables',
  super_admin: '/platform/overview',
  support_admin: '/platform/overview',
});

export const ROUTE_ROLE_MATRIX = Object.freeze([
  { prefix: '/admin', roles: ['owner', 'manager'] },
  { prefix: '/subscription', roles: ['owner', 'manager'] },
  { prefix: '/kitchen', roles: ['kitchen'] },
  { prefix: '/waiter', roles: ['waiter'] },
  { prefix: '/platform', roles: ['super_admin', 'support_admin'] },
]);

export function getDefaultRouteForRole(role) {
  return ROLE_DEFAULT_ROUTES[role] || '/login';
}

export function formatRoleLabel(role) {
  const labels = {
    owner: 'Cafe owner',
    manager: 'Manager',
    kitchen: 'Kitchen',
    waiter: 'Waiter',
    super_admin: 'Super admin',
    support_admin: 'Support admin',
  };
  return labels[role] || role || 'Staff';
}

export function isSafeInternalPath(path) {
  if (!path || typeof path !== 'string') return false;
  if (!path.startsWith('/') || path.startsWith('//')) return false;
  if (
    path.startsWith('/login') ||
    path.startsWith('/signup') ||
    path.startsWith('/accept-invite') ||
    path.startsWith('/forgot-password') ||
    path.startsWith('/reset-password')
  ) {
    return false;
  }
  return true;
}

export function isRouteAuthorizedForRole(pathname, role) {
  if (!pathname || !role) return false;
  const matched = ROUTE_ROLE_MATRIX.find(
    (rule) => pathname === rule.prefix || pathname.startsWith(`${rule.prefix}/`)
  );
  if (!matched) return false;
  return matched.roles.includes(role);
}

export function resolvePostLoginDestination(fromLocation, role) {
  const fallback = getDefaultRouteForRole(role);
  if (!fromLocation) return fallback;

  const targetPath =
    typeof fromLocation === 'string'
      ? fromLocation
      : `${fromLocation.pathname || ''}${fromLocation.search || ''}${fromLocation.hash || ''}`;

  const pathnameOnly =
    typeof fromLocation === 'string'
      ? fromLocation.split('?')[0].split('#')[0]
      : fromLocation.pathname || '';

  if (!isSafeInternalPath(targetPath)) {
    return fallback;
  }

  if (isRouteAuthorizedForRole(pathnameOnly, role)) {
    return targetPath;
  }

  return fallback;
}
