// Saves a copy of the live database on this computer and proves that it can be restored.
//
//   npm run backup                     save a copy, then restore it into a temporary database
//   npm run backup -- --check <file>   only test an older copy
//   npm run backup -- --restore <file> put a copy into a new, empty database
//
// The address of the database comes from server/.env.backup (never saved to Git):
//   BACKUP_DATABASE_URL=...    RESTORE_DATABASE_URL=... (only for --restore)
//   BACKUP_PASSPHRASE=...      encrypts the copies; without it they can't be opened, so keep it safe
//   BACKUP_KEEP_DAYS=30        optional: deletes older copies, but never the newest seven
// Needs Docker. A backup only reads from the live database.
import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import { isLocalAddress } from '../src/config/env.js';
import { decryptFile, encryptFile, isEncrypted, outdatedCopies } from './backupCrypto.mjs';

const SERVER_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMAGE = 'postgres:16-alpine';
const COUNTS_SQL = `SELECT (SELECT count(*) FROM cafes), (SELECT count(*) FROM orders),
  (SELECT coalesce(sum(total_paise), 0) FROM orders)`;

dotenv.config({ path: path.join(SERVER_DIR, '.env.backup') });
// Outside the project, so guests' details can't end up in Git
const FOLDER = process.env.BACKUP_DIR || path.join(os.homedir(), 'CafeFlow-backups');

/** Runs Docker and resolves to its output. `input` and `output` are streams of files. */
function docker(args, { env = {}, input, output } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn('docker', args, { env: { ...process.env, ...env } });
    let text = '';
    let problem = '';
    let saved = Promise.resolve();
    if (output) {
      saved = new Promise((done, failed) => output.on('close', done).on('error', failed));
      child.stdout.pipe(output);
    } else {
      child.stdout.on('data', (chunk) => (text += chunk));
    }
    child.stderr.on('data', (chunk) => (problem += chunk));
    // The program may stop reading early; its exit code then tells why
    child.stdin.on('error', () => {});
    if (input) input.pipe(child.stdin);
    else child.stdin.end();
    child.on('error', () => reject(new Error('Docker is not running. Start Docker Desktop and try again.')));
    child.on('close', (code) => {
      if (code !== 0) return reject(new Error(problem.trim().slice(-800) || `Docker stopped (${code}).`));
      return saved.then(() => resolve(text.trim()), reject);
    });
  });
}

/** Settings to reach a database from a container. Only their names appear in the command. */
function connection(name) {
  const address = process.env[name]?.trim();
  let url;
  try {
    url = new URL(address);
  } catch {
    throw new Error(`Set ${name} in server/.env.backup. See docs/GO_LIVE.md.`);
  }
  const local = isLocalAddress(address);
  const env = {
    PGHOST: local ? 'host.docker.internal' : url.hostname,
    PGPORT: url.port || '5432',
    PGUSER: decodeURIComponent(url.username),
    PGPASSWORD: decodeURIComponent(url.password),
    PGDATABASE: decodeURIComponent(url.pathname.slice(1)),
    PGSSLMODE: local ? 'prefer' : 'require',
    PGCONNECT_TIMEOUT: '20',
  };
  const names = Object.keys(env).flatMap((key) => ['-e', key]);
  const run = ['run', '--rm', '-i', '--add-host', 'host.docker.internal:host-gateway', ...names, IMAGE];
  return { env, run };
}

const describe = (counts) => {
  const [cafes, orders, paise] = counts.split('|').map(Number);
  return `${cafes} cafes, ${orders} orders worth ₹${(paise / 100).toFixed(2)}`;
};

/** Restores the copy into a temporary database that is removed afterwards; resolves to its counts. */
async function checkCopy(file) {
  const name = `cafeflow-backup-check-${crypto.randomBytes(4).toString('hex')}`;
  await docker(['run', '-d', '--name', name, '-e', 'POSTGRES_HOST_AUTH_METHOD=trust', IMAGE]);
  try {
    for (let i = 0; ; i += 1) {
      try {
        await docker(['exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres']);
        break;
      } catch (err) {
        if (i === 60) throw err;
        await new Promise((resolve) => setTimeout(resolve, 500));
      }
    }
    await docker(
      ['exec', '-i', name, 'pg_restore', '-U', 'postgres', '-d', 'postgres', '--no-owner', '--no-privileges', '--exit-on-error'],
      { input: fs.createReadStream(file) }
    );
    return await docker(['exec', name, 'psql', '-U', 'postgres', '-Atc', COUNTS_SQL]);
  } finally {
    await docker(['rm', '-f', '-v', name]);
  }
}

async function backup() {
  const { env, run } = connection('BACKUP_DATABASE_URL');
  fs.mkdirSync(FOLDER, { recursive: true });
  const stamp = new Date().toISOString().slice(0, 19).replace('T', '_').replace(/:/g, '-');
  const file = path.join(FOLDER, `cafeflow_${stamp}_UTC.dump`);
  const unchecked = `${file}.unchecked`;

  const before = await docker([...run, 'psql', '-Atc', COUNTS_SQL], { env });
  await docker([...run, 'pg_dump', '--format=custom', '--no-owner', '--no-privileges'], {
    env,
    output: fs.createWriteStream(unchecked, { mode: 0o600 }),
  });
  const after = await docker([...run, 'psql', '-Atc', COUNTS_SQL], { env });
  const restored = await checkCopy(unchecked);
  // Orders may come in while the copy is made, so it lies between the two counts
  const orders = (counts) => Number(counts.split('|')[1]);
  if (orders(restored) < orders(before) || orders(restored) > orders(after)) {
    throw new Error(
      `The copy does not match the database (${describe(restored)} instead of ${describe(before)}). It is kept as ${unchecked}.`
    );
  }
  const saved = await protect(unchecked, file);
  console.log(`Backup saved and tested: ${saved}\nIt holds ${describe(restored)}.`);

  const files = fs.readdirSync(FOLDER).map((name) => ({ name }));
  for (const name of outdatedCopies(files, Number(process.env.BACKUP_KEEP_DAYS))) {
    fs.rmSync(path.join(FOLDER, name));
    console.log(`Deleted the old copy ${name}.`);
  }
}

const sha256 = async (file) => {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
};

/** Encrypts a tested copy when a passphrase is set, and opens it once to prove that works. */
async function protect(plain, file) {
  const passphrase = process.env.BACKUP_PASSPHRASE;
  if (!passphrase) {
    fs.renameSync(plain, file);
    console.warn('This copy is NOT encrypted. Set BACKUP_PASSPHRASE in server/.env.backup.');
    return file;
  }
  const encrypted = `${file}.enc`;
  await encryptFile(plain, encrypted, passphrase);
  await withPlainCopy(encrypted, async (opened) => {
    if ((await sha256(opened)) !== (await sha256(plain))) throw new Error('The encrypted copy is damaged.');
  });
  fs.rmSync(plain);
  return encrypted;
}

/** Runs `use` with a readable copy of the file, which is removed again if it had to be decrypted. */
async function withPlainCopy(file, use) {
  if (!isEncrypted(file)) return use(file);
  const plain = path.join(os.tmpdir(), `cafeflow-${crypto.randomBytes(8).toString('hex')}.dump`);
  try {
    await decryptFile(file, plain, process.env.BACKUP_PASSPHRASE);
    return await use(plain);
  } finally {
    fs.rmSync(plain, { force: true });
  }
}

async function restore(file) {
  const { env, run } = connection('RESTORE_DATABASE_URL');
  const tables = await docker(
    [...run, 'psql', '-Atc', "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'"],
    { env }
  );
  if (tables !== '0') {
    throw new Error('That database is not empty. Restore into a new one, so nothing is overwritten.');
  }
  await docker(
    [...run, 'pg_restore', '-d', env.PGDATABASE, '--no-owner', '--no-privileges', '--exit-on-error', '--single-transaction'],
    { env, input: fs.createReadStream(file) }
  );
  console.log(`Restored: ${describe(await docker([...run, 'psql', '-Atc', COUNTS_SQL], { env }))}.`);
}

async function main() {
  const [mode, file] = process.argv.slice(2);
  if (!mode) return backup();
  if (!['--check', '--restore'].includes(mode) || !file) {
    throw new Error('Use: npm run backup, or npm run backup -- --check <file>, or -- --restore <file>');
  }
  if (!fs.existsSync(file)) throw new Error(`There is no file ${file}.`);
  return withPlainCopy(file, async (plain) => {
    if (mode === '--restore') return restore(plain);
    return console.log(`This copy can be restored. It holds ${describe(await checkCopy(plain))}.`);
  });
}

main().catch((err) => {
  console.error(`[backup] Failed: ${err.message}`);
  process.exit(1);
});
