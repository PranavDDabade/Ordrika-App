// Going live: the server refuses unsafe settings, demo data and passwords stay away from the live
// database, and the hosting file keeps the choices the cafe depends on.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { decryptFile, encryptFile, isEncrypted, outdatedCopies } from '../scripts/backupCrypto.mjs';
import { disconnectDB, prisma } from '../src/config/db.js';

const SERVER_DIR = fileURLToPath(new URL('..', import.meta.url));
const LIVE = {
  NODE_ENV: 'production',
  CORS_ORIGIN: 'https://app.example.com',
  PUBLIC_APP_URL: 'https://app.example.com',
};
// Nothing listens there: a script that gets past its own check fails on the connection instead
const REMOTE_DATABASE = 'postgresql://cafeflow:cafeflow@db.invalid:5432/cafeflow';

after(() => disconnectDB());

function run(args, env = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: SERVER_DIR,
    env: { ...process.env, ...env },
    encoding: 'utf8',
    timeout: 30_000,
  });
  return { code: result.status, output: result.stdout + result.stderr };
}

const checkEnv = (env) =>
  run(
    ['--input-type=module', '-e', "const { validateEnv } = await import('./src/config/env.js'); validateEnv(); console.log('accepted');"],
    { ...LIVE, ...env }
  );

test('1. The live server only starts with a real address for the guest app', () => {
  assert.match(checkEnv({}).output, /accepted/);
  assert.match(checkEnv({ CORS_ORIGIN: 'https://app.example.com/, https://www.example.com' }).output, /accepted/);
  for (const [name, value] of [
    ['CORS_ORIGIN', ''],
    ['CORS_ORIGIN', 'http://localhost:5174'],
    ['CORS_ORIGIN', 'https://app.example.com,http://localhost:5174'],
    ['CORS_ORIGIN', 'http://app.example.com'],
    ['CORS_ORIGIN', 'app.example.com'],
    ['CORS_ORIGIN', 'https://app.example.com/customer'],
    ['PUBLIC_APP_URL', 'http://localhost:5173'],
  ]) {
    const { code, output } = checkEnv({ [name]: value });
    assert.notEqual(code, 0, `${name}=${value}`);
    assert.match(output, new RegExp(name), `${name}=${value}`);
  }
  assert.match(checkEnv({ JWT_SECRET: 'replace-with-a-strong-random-64-char-secret' }).output, /example value/);
});

test('2. Development still works with addresses on this computer', () => {
  const { output } = checkEnv({ NODE_ENV: 'development', CORS_ORIGIN: '', PUBLIC_APP_URL: '' });
  assert.match(output, /accepted/);
});

test('3. Demo data is refused for a live server and for any database elsewhere', async () => {
  const before = await prisma.user.count();
  for (const env of [LIVE, { NODE_ENV: 'development', DATABASE_URL: REMOTE_DATABASE }]) {
    const { code, output } = run(['src/seed/seedData.js'], env);
    assert.notEqual(code, 0);
    assert.match(output, /Demo data can only be added/);
  }
  assert.equal(await prisma.user.count(), before);
});

test('4. The first administrator is made without a password in the command', async () => {
  const email = 'first.admin@production-test.local';
  // The demo data has an administrator, so the first one is made without it
  const demo = await prisma.user.findMany({ where: { role: 'super_admin' }, select: { id: true } });
  const demoIds = { id: { in: demo.map((user) => user.id) } };
  await prisma.user.updateMany({ where: demoIds, data: { role: 'support_admin' } });
  const script = ['src/seed/createSuperAdmin.js', email, 'First Admin'];
  const typed = run([...script, 'typed-in-the-command'], { SUPER_ADMIN_PASSWORD: '' });
  assert.notEqual(typed.code, 0);
  assert.match(typed.output, /Leave the password out/);
  assert.notEqual(run(script, { SUPER_ADMIN_PASSWORD: '' }).code, 0);
  assert.equal(await prisma.user.count({ where: { email } }), 0);

  const made = run(script, { SUPER_ADMIN_PASSWORD: 'only-for-this-test' });
  assert.equal(made.code, 0, made.output);
  assert.doesNotMatch(made.output, /only-for-this-test/);
  const user = await prisma.user.findFirst({ where: { email } });
  assert.equal(user.role, 'super_admin');
  assert.equal(user.name, 'First Admin');
  assert.notEqual(user.passwordHash, 'only-for-this-test');
  assert.equal(await prisma.securityEvent.count({ where: { userId: user.id, action: 'platform.admin.created' } }), 1);

  const password = { SUPER_ADMIN_PASSWORD: 'another-Lantern-88' };
  const refused = (args, env, reason) => {
    const { code, output } = run(['src/seed/createSuperAdmin.js', ...args], { ...password, ...env });
    assert.notEqual(code, 0, output);
    assert.match(output, reason);
    assert.doesNotMatch(output, /another-Lantern/);
  };
  refused([email], {}, /administrator already/);
  refused(['second.admin@production-test.local'], {}, /--add-another/);
  refused(['nobody@production-test.local', '--reset-password'], {}, /no administrator/);
  refused(['owner@willow-demo.local', '--add-another'], {}, /cafe account/);
  refused([email, '--force'], {}, /Unknown option/);
  refused([email], { SUPER_ADMIN_PASSWORD: 'password123' }, /too easy/);
  refused([email], { DATABASE_URL: REMOTE_DATABASE }, /db\.invalid, not on this computer/);

  const reset = run(['src/seed/createSuperAdmin.js', email, '--reset-password'], password);
  assert.equal(reset.code, 0, reset.output);
  const changed = await prisma.user.findUnique({ where: { id: user.id } });
  assert.notEqual(changed.passwordHash, user.passwordHash);
  assert.equal(changed.tokenVersion, user.tokenVersion + 1);

  await prisma.user.delete({ where: { id: user.id } });
  await prisma.user.updateMany({ where: demoIds, data: { role: 'super_admin' } });
});

test('5. The hosting file keeps the live setup close, closed and tested', () => {
  const yaml = fs.readFileSync(new URL('../../render.yaml', import.meta.url), 'utf8');
  const count = (pattern) => (yaml.match(pattern) || []).length;
  assert.equal(count(/^ +region: singapore$/gm), 2);
  // The server, and the guest app at both of its addresses
  assert.equal(count(/^ +- type: web$/gm), 3);
  assert.equal(count(/^ +branch: production$/gm), 3);
  assert.equal(count(/^ +autoDeployTrigger: checksPass$/gm), 3);
  assert.equal(count(/^ +plan: /gm), 2, 'without a plan Render picks a paid one');
  assert.match(yaml, /^ +ipAllowList: \[\]$/m);
  // The database is updated first, in a step of its own (paid plans) or as part of the start
  assert.match(yaml, /^ +(preDeployCommand: npx prisma migrate deploy|startCommand: npx prisma migrate deploy && npm start)$/m);
  // Secrets are typed in on Render, never written here
  for (const key of ['TOKEN_ENCRYPTION_KEY', 'RAZORPAY_KEY_SECRET', 'TWILIO_AUTH_TOKEN', 'RESEND_API_KEY']) {
    assert.match(yaml, new RegExp(`key: ${key}\\r?\\n +sync: false`));
  }
  const { dependencies } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  assert.ok(dependencies.prisma, 'the live build leaves development packages out but needs this one');
});

test('7. An encrypted backup opens only with its passphrase, and old copies are cleaned up safely', async () => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cafeflow-crypto-'));
  const at = (name) => path.join(folder, name);
  const passphrase = 'lantern river tuesday';
  try {
    const data = crypto.randomBytes(200_000);
    fs.writeFileSync(at('plain'), data);
    await encryptFile(at('plain'), at('secret'), passphrase);
    assert.equal(isEncrypted(at('secret')), true);
    assert.equal(isEncrypted(at('plain')), false);
    assert.ok(!fs.readFileSync(at('secret')).includes(data.subarray(0, 32)));
    await decryptFile(at('secret'), at('opened'), passphrase);
    assert.ok(fs.readFileSync(at('opened')).equals(data));

    await assert.rejects(decryptFile(at('secret'), at('wrong'), 'another long passphrase'), /Wrong BACKUP_PASSPHRASE/);
    const changed = fs.readFileSync(at('secret'));
    changed[1000] ^= 1;
    fs.writeFileSync(at('changed'), changed);
    await assert.rejects(decryptFile(at('changed'), at('wrong'), passphrase), /damaged/);
    assert.equal(fs.existsSync(at('wrong')), false);
    await assert.rejects(encryptFile(at('plain'), at('weak'), 'short'), /at least 16/);
  } finally {
    fs.rmSync(folder, { recursive: true });
  }

  const files = Array.from({ length: 10 }, (_, i) => ({ name: `cafeflow_2026-01-${String(i + 1).padStart(2, '0')}_02-00-00_UTC.dump.enc` }));
  files.push({ name: 'holiday.jpg' }, { name: 'cafeflow_2020-01-01_02-00-00_UTC.dump.unchecked' });
  const now = Date.parse('2026-12-28T00:00:00Z');
  assert.deepEqual(outdatedCopies(files, 30, now), [files[2].name, files[1].name, files[0].name]);
  assert.deepEqual(outdatedCopies(files, NaN, now), [], 'nothing is deleted unless it was asked for');
  assert.deepEqual(outdatedCopies(files, 400, now), []);
});

test('6. A backup or restore without a database address stops with an explanation', () => {
  const none = { BACKUP_DATABASE_URL: ' ', RESTORE_DATABASE_URL: ' ' };
  const saved = run(['scripts/backup.mjs'], none);
  assert.notEqual(saved.code, 0);
  assert.match(saved.output, /Set BACKUP_DATABASE_URL/);
  const restored = run(['scripts/backup.mjs', '--restore', 'package.json'], none);
  assert.notEqual(restored.code, 0);
  assert.match(restored.output, /Set RESTORE_DATABASE_URL/);
});
