import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import { test, before, after } from 'node:test';

import { getEnv } from '../src/config/env.js';
import { currentPolicyVersions } from '../src/utils/policies.js';
import { connectDB, disconnectDB, prisma } from '../src/config/db.js';
import { createApp } from '../src/app.js';
import { User } from '../src/models/User.js';
import { sendEmail, setEmailTransport, setResendEndpoint } from '../src/services/emailService.js';
import { escapeHtml, staffInviteEmail } from '../src/services/emailTemplates.js';
import { notifyCafe } from '../src/services/subscription/subscriptionNotificationService.js';
import { FORGOT_PASSWORD_MESSAGE } from '../src/services/passwordResetService.js';

const RUN = crypto.randomBytes(3).toString('hex');
const PASSWORD = 'FirstPass!2026';

let server;
let baseUrl;
let outbox = [];
let transportFails = false;
const createdSlugs = [];

async function api(path, { method = 'GET', body, token } = {}) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  return { status: res.status, data: await res.json().catch(() => null) };
}

async function waitForEmail(predicate, timeoutMs = 4000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const found = outbox.find(predicate);
    if (found) return found;
    await new Promise((r) => setTimeout(r, 25));
  }
  return null;
}

const settle = () => new Promise((r) => setTimeout(r, 400));
const tokensIn = (text, path) =>
  [...String(text).matchAll(new RegExp(`${path}\\?token=([a-f0-9]{64})`, 'g'))].map((m) => m[1]);

async function register(email, cafeName) {
  const slug = `mail-${RUN}-${createdSlugs.length}`;
  createdSlugs.push(slug);
  const res = await api('/api/auth/register', {
    method: 'POST',
    body: { ownerName: 'Meera Joshi', email, password: PASSWORD, cafeName, cafeSlug: slug, acceptedPolicies: currentPolicyVersions() },
  });
  assert.equal(res.status, 201, JSON.stringify(res.data));
  return { token: res.data.data.token, user: res.data.data.user, slug };
}

before(async () => {
  const env = getEnv();
  await connectDB(env.databaseUrl);
  setEmailTransport(async (message) => {
    if (transportFails) throw new Error('Resend is down');
    outbox.push(message);
    return `email_${outbox.length}`;
  });
  const app = createApp({ corsOrigins: env.corsOrigins, nodeEnv: 'test' });
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, r));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  setEmailTransport(null);
  const cafes = await prisma.cafe.findMany({ where: { slug: { in: createdSlugs } }, select: { id: true } });
  const ids = cafes.map((c) => c.id);
  await prisma.$transaction([
    prisma.user.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.subscription.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.counter.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.securityEvent.deleteMany({ where: { cafeId: { in: ids } } }),
    prisma.cafe.deleteMany({ where: { id: { in: ids } } }),
  ]);
  await new Promise((r) => server.close(r));
  await disconnectDB();
});

const ownerEmail = `meera.${RUN}@example.com`;
let owner;

test('1. Signup sends a welcome email with the dashboard link and trial', async () => {
  outbox = [];
  owner = await register(ownerEmail, `Chai Point ${RUN}`);
  const mail = await waitForEmail((m) => m.to === ownerEmail && /Welcome/.test(m.subject));
  assert.ok(mail, 'welcome email sent');
  assert.match(mail.subject, new RegExp(`Chai Point ${RUN}`));
  assert.match(mail.text, /\/admin\/dashboard/);
  assert.match(mail.text, /\d+-day free trial/);
  assert.equal(mail.idempotencyKey, `welcome-${owner.user.id}`);
  assert.deepEqual(mail.tags, [{ name: 'category', value: 'welcome' }]);
});

test('2. Forgot password: unknown and known emails get the same answer; only a real account gets mail', async () => {
  outbox = [];
  const unknown = await api('/api/auth/forgot-password', {
    method: 'POST',
    body: { email: `nobody.${RUN}@example.com` },
  });
  assert.equal(unknown.status, 200);
  assert.equal(unknown.data.message, FORGOT_PASSWORD_MESSAGE);

  const bad = await api('/api/auth/forgot-password', { method: 'POST', body: { email: 'not-an-email' } });
  assert.equal(bad.status, 400);

  const known = await api('/api/auth/forgot-password', { method: 'POST', body: { email: ownerEmail.toUpperCase() } });
  assert.equal(known.status, 200);
  assert.deepEqual(known.data, unknown.data, 'identical response body');

  const mail = await waitForEmail((m) => m.to === ownerEmail);
  assert.ok(mail, 'reset email sent');
  assert.equal(mail.subject, 'Reset your CafeFlow password');
  assert.equal(tokensIn(mail.text, '/reset-password').length, 1);
  assert.match(mail.text, /expires in 30 minutes/);
  await settle();
  assert.equal(outbox.filter((m) => m.to.startsWith('nobody.')).length, 0, 'no email for unknown address');

  const stored = await prisma.user.findFirst({
    where: { email: ownerEmail },
    select: { resetTokenHash: true },
  });
  const raw = tokensIn(mail.text, '/reset-password')[0];
  assert.equal(stored.resetTokenHash, User.hashToken(raw), 'only the hash is stored');
  assert.notEqual(stored.resetTokenHash, raw);

  const me = await api('/api/auth/me', { token: owner.token });
  assert.equal(me.status, 200);
  assert.ok(!('resetTokenHash' in me.data.data.user) && !JSON.stringify(me.data).includes(stored.resetTokenHash));
});

test('3. Reset link: verify, reject weak password, reset, sign out everywhere, one use only, notice email', async () => {
  // A request within a minute of the last one sends nothing
  outbox = [];
  await api('/api/auth/forgot-password', { method: 'POST', body: { email: ownerEmail } });
  await settle();
  assert.equal(outbox.length, 0, 'cooldown stops a second email within a minute');

  await prisma.user.updateMany({
    where: { email: ownerEmail },
    data: { resetRequestedAt: new Date(Date.now() - 120000) },
  });
  await api('/api/auth/forgot-password', { method: 'POST', body: { email: ownerEmail } });
  const mail = await waitForEmail((m) => m.to === ownerEmail);
  const token = tokensIn(mail.text, '/reset-password')[0];

  const verify = await api('/api/auth/reset-password/verify', { method: 'POST', body: { token } });
  assert.equal(verify.status, 200);
  assert.equal(verify.data.data.cafeName, `Chai Point ${RUN}`);
  assert.equal(verify.data.data.email, `m${'*'.repeat(`meera.${RUN}`.length - 2)}${RUN.slice(-1)}@example.com`);
  assert.ok(!verify.data.data.email.includes('meera'), 'email is masked');

  const weak = await api('/api/auth/reset-password', { method: 'POST', body: { token, password: 'short' } });
  assert.equal(weak.status, 400);
  assert.equal((await api('/api/auth/reset-password/verify', { method: 'POST', body: { token } })).status, 200, 'a rejected password does not use the link up');

  outbox = [];
  const reset = await api('/api/auth/reset-password', { method: 'POST', body: { token, password: 'NewPass!2026x' } });
  assert.equal(reset.status, 200, JSON.stringify(reset.data));
  assert.equal(reset.data.data.cafeSlug, owner.slug);

  assert.equal((await api('/api/auth/me', { token: owner.token })).status, 401, 'old session signed out');
  const oldLogin = await api('/api/auth/login', { method: 'POST', body: { email: ownerEmail, password: PASSWORD } });
  assert.equal(oldLogin.status, 401);
  const newLogin = await api('/api/auth/login', { method: 'POST', body: { email: ownerEmail, password: 'NewPass!2026x' } });
  assert.equal(newLogin.status, 200);
  owner.token = newLogin.data.data.token;

  const again = await api('/api/auth/reset-password', { method: 'POST', body: { token, password: 'Another!2026' } });
  assert.equal(again.status, 400);
  assert.equal(again.data.error.code, 'RESET_LINK_INVALID');

  const notice = await waitForEmail((m) => m.to === ownerEmail && /was changed/.test(m.subject));
  assert.ok(notice, 'password changed notice sent');
  assert.match(notice.text, /\/forgot-password/);

  const events = await prisma.securityEvent.findMany({
    where: { userId: owner.user.id, action: { startsWith: 'auth.password' } },
  });
  assert.ok(events.some((e) => e.action === 'auth.password.reset'));
  assert.ok(events.some((e) => e.action === 'auth.password.reset_requested'));
});

test('4. Expired, malformed and superseded links are refused; two submits of one link change it once', async () => {
  const user = await prisma.user.findFirst({ where: { email: ownerEmail } });
  const expired = User.generateRandomToken(32);
  await prisma.user.update({
    where: { id: user.id },
    data: { resetTokenHash: expired.tokenHash, resetExpiresAt: new Date(Date.now() - 1000) },
  });
  const res = await api('/api/auth/reset-password', { method: 'POST', body: { token: expired.rawToken, password: 'PlumTractor!2026' } });
  assert.equal(res.status, 400);
  assert.equal(res.data.error.code, 'RESET_LINK_INVALID');
  assert.equal((await api('/api/auth/reset-password/verify', { method: 'POST', body: { token: 'zz' } })).status, 400);

  // A newer request replaces the older link
  await prisma.user.update({ where: { id: user.id }, data: { resetRequestedAt: null } });
  outbox = [];
  await api('/api/auth/forgot-password', { method: 'POST', body: { email: ownerEmail } });
  const first = tokensIn((await waitForEmail((m) => m.to === ownerEmail)).text, '/reset-password')[0];
  await prisma.user.update({ where: { id: user.id }, data: { resetRequestedAt: null } });
  outbox = [];
  await api('/api/auth/forgot-password', { method: 'POST', body: { email: ownerEmail } });
  const second = tokensIn((await waitForEmail((m) => m.to === ownerEmail)).text, '/reset-password')[0];
  assert.equal((await api('/api/auth/reset-password/verify', { method: 'POST', body: { token: first } })).status, 400, 'older link stops working');

  const results = await Promise.all([
    api('/api/auth/reset-password', { method: 'POST', body: { token: second, password: 'RaceOne!2026' } }),
    api('/api/auth/reset-password', { method: 'POST', body: { token: second, password: 'RaceTwo!2026' } }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400], 'exactly one submit wins');
  const winner = results[0].status === 200 ? 'RaceOne!2026' : 'RaceTwo!2026';
  const login = await api('/api/auth/login', { method: 'POST', body: { email: ownerEmail, password: winner } });
  assert.equal(login.status, 200);
  owner.token = login.data.data.token;
});

test('5. One email in two cafes: one message, a link per workspace, each resets only its own account', async () => {
  const shared = `ravi.${RUN}@example.com`;
  const a = await register(shared, `Cafe A ${RUN}`);
  const b = await register(shared, `Cafe B ${RUN}`);
  outbox = [];
  await api('/api/auth/forgot-password', { method: 'POST', body: { email: shared } });
  const mail = await waitForEmail((m) => m.to === shared && /Reset/.test(m.subject));
  await settle();
  assert.equal(outbox.filter((m) => m.to === shared).length, 1, 'one email, not one per cafe');
  assert.match(mail.text, new RegExp(`Cafe A ${RUN}`));
  assert.match(mail.text, new RegExp(`Cafe B ${RUN}`));
  const lineFor = (name) => mail.text.split('\n').find((l) => l.includes(name));
  const tokenB = tokensIn(lineFor(`Cafe B ${RUN}`), '/reset-password')[0];

  const reset = await api('/api/auth/reset-password', { method: 'POST', body: { token: tokenB, password: 'OnlyCafeB!2026' } });
  assert.equal(reset.status, 200);
  assert.equal(reset.data.data.cafeSlug, b.slug);
  const loginB = await api('/api/auth/login', { method: 'POST', body: { email: shared, password: 'OnlyCafeB!2026', cafeSlug: b.slug } });
  assert.equal(loginB.status, 200);
  const loginA = await api('/api/auth/login', { method: 'POST', body: { email: shared, password: PASSWORD, cafeSlug: a.slug } });
  assert.equal(loginA.status, 200, 'cafe A password unchanged');
});

test('6. Staff invitations are emailed, the emailed link works, resend replaces it, failures fall back to the link', async () => {
  const staffEmail = `arjun.${RUN}@example.com`;
  outbox = [];
  const invite = await api('/api/admin/staff/invitations', {
    method: 'POST',
    token: owner.token,
    body: { name: 'Arjun <b>Rao</b>', email: staffEmail, role: 'waiter' },
  });
  assert.equal(invite.status, 201, JSON.stringify(invite.data));
  assert.equal(invite.data.data.deliveryStatus, 'sent');
  assert.equal(invite.data.data.emailConfigured, true);
  const mail = await waitForEmail((m) => m.to === staffEmail);
  assert.match(mail.subject, new RegExp(`Chai Point ${RUN}`));
  assert.match(mail.text, /as Waiter/);
  const firstToken = tokensIn(mail.text, '/accept-invite')[0];
  assert.equal(firstToken, invite.data.data.inviteToken, 'emailed link matches the copy link');

  outbox = [];
  const resend = await api(`/api/admin/staff/${invite.data.data.staff.id}/invitation/resend`, { method: 'POST', token: owner.token });
  assert.equal(resend.status, 200, JSON.stringify(resend.data));
  const resent = await waitForEmail((m) => m.to === staffEmail);
  const secondToken = tokensIn(resent.text, '/accept-invite')[0];
  assert.notEqual(secondToken, firstToken);
  assert.equal((await api('/api/auth/accept-invite', { method: 'POST', body: { token: firstToken, password: 'PlumTractor!2026' } })).status, 400, 'old invite link stops working');
  assert.equal((await api('/api/auth/accept-invite', { method: 'POST', body: { token: secondToken, password: 'PlumTractor!2026' } })).status, 200);
  assert.equal((await api(`/api/admin/staff/${invite.data.data.staff.id}/invitation/resend`, { method: 'POST', token: owner.token })).status, 409, 'accepted invites cannot be resent');

  transportFails = true;
  try {
    const failed = await api('/api/admin/staff/invitations', {
      method: 'POST',
      token: owner.token,
      body: { name: 'Kiran', email: `kiran.${RUN}@example.com`, role: 'kitchen' },
    });
    assert.equal(failed.status, 201, 'invite still created when email fails');
    assert.equal(failed.data.data.deliveryStatus, 'failed');
    assert.match(failed.data.data.inviteToken, /^[a-f0-9]{64}$/, 'link still returned to copy');
  } finally {
    transportFails = false;
  }
});

test('7. Invited and suspended accounts get no reset email', async () => {
  const pending = `kiran.${RUN}@example.com`; // invited in test 6, never accepted
  outbox = [];
  await api('/api/auth/forgot-password', { method: 'POST', body: { email: pending } });
  const staff = await prisma.user.findFirst({ where: { email: `arjun.${RUN}@example.com` } });
  await prisma.user.update({ where: { id: staff.id }, data: { status: 'Suspended' } });
  await api('/api/auth/forgot-password', { method: 'POST', body: { email: staff.email } });
  await settle();
  assert.equal(outbox.length, 0);
});

test('8. Forgot password is rate limited per email', async () => {
  const email = `limit.${RUN}@example.com`;
  const statuses = [];
  for (let i = 0; i < 6; i += 1) {
    statuses.push((await api('/api/auth/forgot-password', { method: 'POST', body: { email } })).status);
  }
  assert.deepEqual(statuses, [200, 200, 200, 200, 200, 429]);
});

test('9. Templates escape user-supplied text', () => {
  assert.equal(escapeHtml(`<img src=x onerror="a">&'`), '&lt;img src=x onerror=&quot;a&quot;&gt;&amp;&#39;');
  const mail = staffInviteEmail({
    name: '<script>alert(1)</script>',
    cafeName: 'Tea & <Toast>',
    role: 'kitchen',
    inviterName: 'Owner',
    url: 'https://app.example/accept-invite?token=abc',
    expiresAt: new Date(),
  });
  assert.ok(!mail.html.includes('<script>'));
  assert.ok(mail.html.includes('Tea &amp; &lt;Toast&gt;'));
});

test('11. The owner gets one email per subscription notice, and a mail outage changes nothing', async () => {
  const cafe = await prisma.cafe.findUnique({ where: { slug: owner.slug }, include: { subscription: true } });
  const notice = (key) => notifyCafe({
    sub: cafe.subscription, type: 'trial_ending', severity: 'warning',
    message: 'Your free trial expires in 3 days.', dedupeKey: `mail-${RUN}-${key}`,
  });
  outbox = [];
  assert.deepEqual(await Promise.all([notice('a'), notice('a')]).then((r) => r.filter(Boolean).length), 1);
  const mail = await waitForEmail((m) => m.subject.startsWith('Your free trial is ending'));
  assert.equal(mail.to, ownerEmail);
  assert.match(mail.text, /expires in 3 days/);
  assert.match(mail.text, /\/subscription/);
  await settle();
  assert.equal(outbox.length, 1);
  // A failed checkout is shown on screen only
  await notifyCafe({ sub: cafe.subscription, type: 'payment_failed', message: 'x', dedupeKey: `mail-${RUN}-f` });
  transportFails = true;
  try {
    assert.equal(await notice('b'), true);
    await settle();
  } finally {
    transportFails = false;
  }
  assert.equal(outbox.length, 1);
});

test('10. Real Resend request: auth header, sender, idempotency key; a refusal returns failed without throwing', async () => {
  const env = getEnv();
  const saved = { resendConfigured: env.resendConfigured, resendApiKey: env.resendApiKey, emailFrom: env.emailFrom, emailReplyTo: env.emailReplyTo };
  const received = [];
  let reply = { status: 200, body: { id: 'resend-id-1' } };
  const fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c)).on('end', () => {
      received.push({ headers: req.headers, body: JSON.parse(raw), url: req.url, method: req.method });
      res.writeHead(reply.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(reply.body));
    });
  });
  await new Promise((r) => fake.listen(0, r));
  setEmailTransport(null);
  setResendEndpoint(`http://127.0.0.1:${fake.address().port}/emails`);
  Object.assign(env, { resendConfigured: true, resendApiKey: 're_test_key', emailFrom: 'CafeFlow <no-reply@example.com>', emailReplyTo: 'help@example.com' });
  try {
    const ok = await sendEmail({ to: 'Guest@Example.com', subject: 'Hi', html: '<p>Hi</p>', text: 'Hi', tags: [{ name: 'category', value: 'test' }], idempotencyKey: 'key-1' });
    assert.deepEqual(ok, { sent: true, id: 'resend-id-1' });
    const r = received[0];
    assert.equal(r.method, 'POST');
    assert.equal(r.headers.authorization, 'Bearer re_test_key');
    assert.equal(r.headers['idempotency-key'], 'key-1');
    assert.deepEqual(r.body, {
      from: 'CafeFlow <no-reply@example.com>',
      to: ['guest@example.com'],
      subject: 'Hi',
      html: '<p>Hi</p>',
      text: 'Hi',
      reply_to: 'help@example.com',
      tags: [{ name: 'category', value: 'test' }],
    });

    reply = { status: 403, body: { name: 'validation_error', message: 'The example.com domain is not verified.' } };
    const refused = await sendEmail({ to: 'guest@example.com', subject: 'Hi', text: 'Hi' });
    assert.deepEqual(refused, { sent: false, reason: 'failed' });
    assert.equal(received.length, 2, 'a refusal is final');

    // A short outage: tried again with the same key, so Resend sends it at most once
    const replies = [{ status: 503, body: {} }, { status: 429, body: {} }, { status: 200, body: { id: 'resend-id-2' } }];
    const steady = reply;
    Object.defineProperty(reply = {}, 'status', { get: () => replies[0].status, configurable: true });
    Object.defineProperty(reply, 'body', { get: () => replies.shift().body, configurable: true });
    assert.deepEqual(await sendEmail({ to: 'guest@example.com', subject: 'Hi', text: 'Hi' }), { sent: true, id: 'resend-id-2' });
    const keys = received.slice(2).map((entry) => entry.headers['idempotency-key']);
    assert.equal(keys.length, 3);
    assert.ok(keys[0]);
    assert.equal(new Set(keys).size, 1);
    reply = steady;
    assert.deepEqual(await sendEmail({ to: 'not-an-email', subject: 'Hi', text: 'Hi' }), { sent: false, reason: 'invalid' });
  } finally {
    Object.assign(env, saved);
    setResendEndpoint(null);
    setEmailTransport(async (message) => { outbox.push(message); return 'x'; });
    await new Promise((r) => fake.close(r));
  }
});
