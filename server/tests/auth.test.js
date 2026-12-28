import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';
import jwt from 'jsonwebtoken';

import { getEnv } from '../src/config/env.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { protect } from '../src/middleware/auth.js';
import { requireRole, requireCafeAccess, requirePlatformRole } from '../src/middleware/rbac.js';

const DEMO_PASSWORD = process.env.SEED_DEMO_PASSWORD || 'CafeFlowDev!2026';

let env;
let server;
let baseUrl;
let willowCafe;

const createdCafeIds = [];
const createdUserIds = [];

async function apiRequest(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });

  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

before(async () => {
  env = getEnv();
  await connectDB(env.databaseUrl);

  willowCafe = await prisma.cafe.findUnique({ where: { slug: 'willow-and-oak' } });
  assert.ok(willowCafe, 'Seeded Willow & Oak cafe must exist before running auth tests');

  const app = createApp({
    corsOrigins: env.corsOrigins,
    nodeEnv: 'test',
    configureRoutes(expressApp) {
      // Cafe-scoped owner/manager endpoint for RBAC & tenant-isolation verification
      expressApp.get(
        '/api/_test/cafe/reports',
        protect,
        requireCafeAccess,
        requireRole('owner', 'manager'),
        (req, res) => {
          res.status(200).json({
            ok: true,
            cafeId: req.cafeId,
            role: req.user.role,
          });
        }
      );

      // Parameterized cafe-scoped endpoint to verify cross-cafe rejection
      expressApp.get(
        '/api/_test/cafes/:cafeId/orders',
        protect,
        requireCafeAccess,
        requireRole('owner', 'manager', 'kitchen', 'waiter'),
        (req, res) => {
          res.status(200).json({
            ok: true,
            cafeId: req.cafeId,
          });
        }
      );

      // Platform-only endpoint to verify platform vs cafe role separation
      expressApp.get(
        '/api/_test/platform/overview',
        protect,
        requirePlatformRole('super_admin', 'support_admin'),
        (req, res) => {
          res.status(200).json({
            ok: true,
            role: req.user.role,
            cafeId: req.cafeId,
          });
        }
      );
    },
  });

  server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  if (createdUserIds.length > 0) {
    await prisma.user.deleteMany({ where: { id: { in: createdUserIds } } });
  }
  if (createdCafeIds.length > 0) {
    await prisma.cafe.deleteMany({ where: { id: { in: createdCafeIds } } });
  }
  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }
  await disconnectDB();
});

test('1. Valid owner login + minimal JWT payload + /api/auth/me', async () => {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'owner@willow-demo.local', password: DEMO_PASSWORD },
  });

  assert.equal(res.status, 200);
  assert.equal(res.data.ok, true);
  assert.ok(res.data.data.token);
  assert.equal(res.data.data.user.role, 'owner');
  assert.equal(res.data.data.user.cafeId, willowCafe.id);
  assert.equal(res.data.data.user.passwordHash, undefined);
  assert.equal(res.data.data.user.activeSessions, undefined);

  const decoded = jwt.decode(res.data.data.token);
  assert.deepEqual(Object.keys(decoded).sort(), ['exp', 'iat', 'role', 'sessionId', 'userId']);
  assert.equal(decoded.cafeId, undefined);

  const meRes = await apiRequest('/api/auth/me', { token: res.data.data.token });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.data.data.user.email, 'owner@willow-demo.local');
  assert.equal(meRes.data.data.user.passwordHash, undefined);
});

test('2. Valid manager login', async () => {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'manager@willow-demo.local', password: DEMO_PASSWORD },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.data.user.role, 'manager');
  assert.equal(res.data.data.user.cafeId, willowCafe.id);
});

test('3. Valid kitchen login', async () => {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'kitchen@willow-demo.local', password: DEMO_PASSWORD },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.data.user.role, 'kitchen');
  assert.equal(res.data.data.user.status, 'On shift');
});

test('4. Valid waiter login', async () => {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'waiter@willow-demo.local', password: DEMO_PASSWORD },
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.data.user.role, 'waiter');
  assert.equal(res.data.data.user.status, 'On shift');
});

test('5. Invalid password rejected with 401', async () => {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'owner@willow-demo.local', password: 'WrongPassword!123' },
  });
  assert.equal(res.status, 401);
  assert.equal(res.data.ok, false);
});

test('6. Unknown email rejected with 401', async () => {
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'nobody@willow-demo.local', password: DEMO_PASSWORD },
  });
  assert.equal(res.status, 401);
  assert.equal(res.data.ok, false);
});

test('7. Suspended account rejected on login (403) and on protect if suspended mid-session (403)', async () => {
  const passwordHash = await User.hashPassword(DEMO_PASSWORD);
  const suspendedUser = await prisma.user.create({
    data: {
      name: 'Suspended Test Staff',
      email: `suspended-${Date.now()}@willow-demo.local`,
      passwordHash,
      role: 'waiter',
      cafeId: willowCafe.id,
      status: 'Suspended',
    },
  });
  createdUserIds.push(suspendedUser.id);

  const loginRes = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: suspendedUser.email, password: DEMO_PASSWORD },
  });
  assert.equal(loginRes.status, 403);
  assert.match(loginRes.data.error.message, /suspended/i);

  // Also test suspending an active user after login
  const activeTempUser = await prisma.user.create({
    data: {
      name: 'Active Then Suspended',
      email: `revoke-suspend-${Date.now()}@willow-demo.local`,
      passwordHash,
      role: 'waiter',
      cafeId: willowCafe.id,
      status: 'Active',
    },
  });
  createdUserIds.push(activeTempUser.id);

  const activeLogin = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: activeTempUser.email, password: DEMO_PASSWORD },
  });
  assert.equal(activeLogin.status, 200);

  await prisma.user.update({ where: { id: activeTempUser.id }, data: { status: 'Suspended' } });
  const meAfterSuspend = await apiRequest('/api/auth/me', { token: activeLogin.data.data.token });
  assert.equal(meAfterSuspend.status, 403);
});

test('8. Missing JWT rejected with 401', async () => {
  const res = await apiRequest('/api/auth/me');
  assert.equal(res.status, 401);
  assert.equal(res.data.ok, false);
});

test('9. Invalid JWT rejected with 401', async () => {
  const res = await apiRequest('/api/auth/me', { token: 'not.a.valid.jwt.token' });
  assert.equal(res.status, 401);
  assert.equal(res.data.ok, false);
});

test('10. Expired JWT rejected with 401', async () => {
  const owner = await prisma.user.findFirst({ where: { email: 'owner@willow-demo.local' } });
  const expiredToken = jwt.sign(
    {
      userId: owner.id,
      role: owner.role,
      sessionId: crypto.randomBytes(12).toString('hex'),
    },
    env.jwtSecret,
    { expiresIn: -10 }
  );

  const res = await apiRequest('/api/auth/me', { token: expiredToken });
  assert.equal(res.status, 401);
  assert.match(res.data.error.message, /expired/i);
});

test('11. Logout revokes token immediately and no raw JWT is stored in DB', async () => {
  const loginRes = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'manager@willow-demo.local', password: DEMO_PASSWORD },
  });
  assert.equal(loginRes.status, 200);
  const token = loginRes.data.data.token;

  const dbUserBefore = await prisma.user.findFirst({
    where: { email: 'manager@willow-demo.local' },
    select: { activeSessions: true },
  });
  assert.ok(dbUserBefore.activeSessions.length >= 1);
  for (const s of dbUserBefore.activeSessions) {
    assert.notEqual(s.sessionIdHash, token);
    assert.equal(s.sessionIdHash.length, 64); // SHA-256 hex
  }

  const logoutRes = await apiRequest('/api/auth/logout', {
    method: 'POST',
    token,
  });
  assert.equal(logoutRes.status, 200);

  const meAfterLogout = await apiRequest('/api/auth/me', { token });
  assert.equal(meAfterLogout.status, 401);
  assert.match(meAfterLogout.data.error.message, /logged out|revoked/i);
});

test('12. Cross-cafe access prevention', async () => {
  const suffix = Date.now();
  const secondCafe = await prisma.cafe.create({
    data: {
      name: 'Test Second Cafe',
      slug: `test-second-cafe-${suffix}`,
      contactEmail: `hello-${suffix}@secondcafe.local`,
      status: 'Active',
    },
  });
  createdCafeIds.push(secondCafe.id);

  const passwordHash = await User.hashPassword(DEMO_PASSWORD);
  const secondOwner = await prisma.user.create({
    data: {
      name: 'Second Cafe Owner',
      email: `owner-${suffix}@secondcafe.local`,
      passwordHash,
      role: 'owner',
      cafeId: secondCafe.id,
      status: 'Active',
    },
  });
  createdUserIds.push(secondOwner.id);

  const loginRes = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: secondOwner.email, password: DEMO_PASSWORD },
  });
  assert.equal(loginRes.status, 200);
  const token = loginRes.data.data.token;

  // Attempt to access Willow & Oak's orders by param -> 403
  const crossParamRes = await apiRequest(`/api/_test/cafes/${willowCafe.id}/orders`, { token });
  assert.equal(crossParamRes.status, 403);
  assert.match(crossParamRes.data.error.message, /cross-cafe/i);

  // Attempt to pass another cafeId in query -> 403
  const crossQueryRes = await apiRequest(
    `/api/_test/cafe/reports?cafeId=${willowCafe.id}`,
    { token }
  );
  assert.equal(crossQueryRes.status, 403);

  // Accessing own cafe works and uses authenticated cafeId
  const ownRes = await apiRequest(`/api/_test/cafes/${secondCafe.id}/orders`, { token });
  assert.equal(ownRes.status, 200);
  assert.equal(ownRes.data.cafeId, secondCafe.id);
});

test('13. Platform role separation (platform != cafe staff, cafe staff != platform)', async () => {
  const platformLogin = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'platform@cafeflow-demo.local', password: DEMO_PASSWORD },
  });
  assert.equal(platformLogin.status, 200);
  assert.equal(platformLogin.data.data.user.role, 'super_admin');
  assert.equal(platformLogin.data.data.user.cafeId, null);

  const platformToken = platformLogin.data.data.token;

  // Platform admin CAN access platform overview
  const platformOk = await apiRequest('/api/_test/platform/overview', { token: platformToken });
  assert.equal(platformOk.status, 200);

  // Platform admin CANNOT access cafe staff routes even if bypassing role
  const platformBlockedFromCafe = await apiRequest('/api/_test/cafe/reports', {
    token: platformToken,
  });
  assert.equal(platformBlockedFromCafe.status, 403);

  // Cafe owner CANNOT access platform routes
  const ownerLogin = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'owner@willow-demo.local', password: DEMO_PASSWORD },
  });
  const ownerBlockedFromPlatform = await apiRequest('/api/_test/platform/overview', {
    token: ownerLogin.data.data.token,
  });
  assert.equal(ownerBlockedFromPlatform.status, 403);

  // Waiter (cafe role) CANNOT access owner/manager reports route
  const waiterLogin = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'waiter@willow-demo.local', password: DEMO_PASSWORD },
  });
  const waiterBlockedFromReports = await apiRequest('/api/_test/cafe/reports', {
    token: waiterLogin.data.data.token,
  });
  assert.equal(waiterBlockedFromReports.status, 403);
});

test('14. Multi-cafe membership requires explicit cafe selection instead of picking arbitrarily', async () => {
  const suffix = Date.now();
  const extraCafe = await prisma.cafe.create({
    data: {
      name: 'Multi Membership Cafe',
      slug: `multi-cafe-${suffix}`,
      contactEmail: `hello-multi-${suffix}@cafe.local`,
      status: 'Active',
    },
  });
  createdCafeIds.push(extraCafe.id);

  const sharedEmail = `shared-staff-${suffix}@cafeflow-test.local`;
  const passwordHash = await User.hashPassword(DEMO_PASSWORD);

  const u1 = await prisma.user.create({
    data: {
      name: 'Shared Staff',
      email: sharedEmail,
      passwordHash,
      role: 'manager',
      cafeId: willowCafe.id,
      status: 'Active',
    },
  });
  const u2 = await prisma.user.create({
    data: {
      name: 'Shared Staff',
      email: sharedEmail,
      passwordHash,
      role: 'owner',
      cafeId: extraCafe.id,
      status: 'Active',
    },
  });
  createdUserIds.push(u1.id, u2.id);

  const ambiguousRes = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: sharedEmail, password: DEMO_PASSWORD },
  });
  assert.equal(ambiguousRes.status, 409);
  assert.equal(ambiguousRes.data.requiresCafeSelection, true);
  assert.equal(ambiguousRes.data.memberships.length, 2);

  const selectedRes = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: sharedEmail, password: DEMO_PASSWORD, cafeSlug: extraCafe.slug },
  });
  assert.equal(selectedRes.status, 200);
  assert.equal(selectedRes.data.data.user.cafeId, extraCafe.id);
  assert.equal(selectedRes.data.data.user.role, 'owner');
});

test('15. Invitation acceptance: expired token rejected, valid token activates once and invalidates token', async () => {
  const suffix = Date.now();
  const expiredInvite = User.generateRandomToken();
  const expiredUser = await prisma.user.create({
    data: {
      name: 'Expired Invite User',
      email: `expired-invite-${suffix}@willow-demo.local`,
      role: 'waiter',
      cafeId: willowCafe.id,
      status: 'Invite pending',
      inviteTokenHash: expiredInvite.tokenHash,
      inviteExpiresAt: new Date(Date.now() - 60 * 1000),
    },
  });
  createdUserIds.push(expiredUser.id);

  const expiredRes = await apiRequest('/api/auth/accept-invite', {
    method: 'POST',
    body: { token: expiredInvite.rawToken, password: 'NewStaffPassword!2026' },
  });
  assert.equal(expiredRes.status, 400);
  assert.match(expiredRes.data.error.message, /expired/i);

  const validInvite = User.generateRandomToken();
  const invitedUser = await prisma.user.create({
    data: {
      name: 'Valid Invite User',
      email: `valid-invite-${suffix}@willow-demo.local`,
      role: 'waiter',
      cafeId: willowCafe.id,
      status: 'Invite pending',
      inviteTokenHash: validInvite.tokenHash,
      inviteExpiresAt: new Date(Date.now() + 60 * 60 * 1000),
    },
  });
  createdUserIds.push(invitedUser.id);

  // Cannot log in before accepting invite
  const pendingLogin = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: invitedUser.email, password: 'NewStaffPassword!2026' },
  });
  assert.equal(pendingLogin.status, 401);

  const acceptRes = await apiRequest('/api/auth/accept-invite', {
    method: 'POST',
    body: { token: validInvite.rawToken, password: 'NewStaffPassword!2026' },
  });
  assert.equal(acceptRes.status, 200);
  assert.equal(acceptRes.data.data.user.status, 'Active');

  // Reusing same token fails
  const reuseRes = await apiRequest('/api/auth/accept-invite', {
    method: 'POST',
    body: { token: validInvite.rawToken, password: 'AnotherPassword!2026' },
  });
  assert.equal(reuseRes.status, 400);

  // Logging in with new password succeeds
  const loginAfterAccept = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: invitedUser.email, password: 'NewStaffPassword!2026' },
  });
  assert.equal(loginAfterAccept.status, 200);
  assert.equal(loginAfterAccept.data.data.user.status, 'Active');
});

test('Staff sign in once a day: the session ends at 4 am, cafe time', async () => {
  const { staffSessionExpiry } = await import('../src/utils/staffSession.js');
  const endsAt = (timezone, now) => staffSessionExpiry(timezone, new Date(now)).toISOString();
  // 9:00, 15:30 and 18:00 in India; an evening sign-in lasts through the next day
  assert.equal(endsAt('Asia/Kolkata', '2026-12-28T03:30:00Z'), '2026-12-28T22:30:00.000Z');
  assert.equal(endsAt('Asia/Kolkata', '2026-12-28T10:00:00Z'), '2026-12-28T22:30:00.000Z');
  assert.equal(endsAt('Asia/Kolkata', '2026-12-28T12:30:00Z'), '2026-12-29T22:30:00.000Z');
  // 1:00 at night
  assert.equal(endsAt('Asia/Kolkata', '2026-12-27T19:30:00Z'), '2026-12-28T22:30:00.000Z');
  assert.equal(endsAt('America/New_York', '2026-12-28T14:00:00Z'), '2026-12-29T09:00:00.000Z');

  const before = Date.now();
  const res = await apiRequest('/api/auth/login', {
    method: 'POST',
    body: { email: 'waiter@willow-demo.local', password: DEMO_PASSWORD },
  });
  assert.equal(res.status, 200);
  const { token, expiresAt } = res.data.data;
  const hours = (new Date(expiresAt).getTime() - before) / 3600000;
  assert.ok(hours >= 12 && hours <= 37, `lasts ${hours} hours`);
  const cafe = await prisma.cafe.findUnique({ where: { slug: 'willow-and-oak' }, select: { timezone: true } });
  assert.equal(expiresAt, staffSessionExpiry(cafe.timezone).toISOString());
  assert.ok(Math.abs(jwt.decode(token).exp * 1000 - new Date(expiresAt).getTime()) <= 2000);
});
