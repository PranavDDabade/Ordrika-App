import crypto from 'node:crypto';
import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';

// Encrypted copy: "CFB1", 16 bytes salt, 12 bytes nonce, the data (AES-256-GCM), 16 bytes check value
const MAGIC = Buffer.from('CFB1');
const HEAD = MAGIC.length + 16 + 12;
const TAG = 16;
const MIN_PASSPHRASE = 16;

function keyFrom(passphrase, salt) {
  if (String(passphrase || '').length < MIN_PASSPHRASE) {
    throw new Error(`BACKUP_PASSPHRASE needs at least ${MIN_PASSPHRASE} characters.`);
  }
  return crypto.scryptSync(passphrase, salt, 32, { N: 2 ** 15, maxmem: 64 * 1024 * 1024 });
}

export function isEncrypted(file) {
  const fd = fs.openSync(file, 'r');
  try {
    const start = Buffer.alloc(MAGIC.length);
    fs.readSync(fd, start, 0, start.length, 0);
    return start.equals(MAGIC);
  } finally {
    fs.closeSync(fd);
  }
}

export async function encryptFile(source, target, passphrase) {
  const salt = crypto.randomBytes(16);
  const nonce = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', keyFrom(passphrase, salt), nonce);
  fs.writeFileSync(target, Buffer.concat([MAGIC, salt, nonce]), { mode: 0o600 });
  await pipeline(fs.createReadStream(source), cipher, fs.createWriteStream(target, { flags: 'a' }));
  fs.appendFileSync(target, cipher.getAuthTag());
}

/** Fails, and removes what it wrote, when the passphrase is wrong or the file was changed. */
export async function decryptFile(source, target, passphrase) {
  const { size } = fs.statSync(source);
  const fd = fs.openSync(source, 'r');
  const head = Buffer.alloc(HEAD);
  const tag = Buffer.alloc(TAG);
  try {
    if (size <= HEAD + TAG) throw new Error('This encrypted copy is incomplete.');
    fs.readSync(fd, head, 0, HEAD, 0);
    fs.readSync(fd, tag, 0, TAG, size - TAG);
  } finally {
    fs.closeSync(fd);
  }
  const salt = head.subarray(MAGIC.length, MAGIC.length + 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', keyFrom(passphrase, salt), head.subarray(HEAD - 12));
  decipher.setAuthTag(tag);
  try {
    await pipeline(
      fs.createReadStream(source, { start: HEAD, end: size - TAG - 1 }),
      decipher,
      fs.createWriteStream(target, { mode: 0o600 })
    );
  } catch {
    fs.rmSync(target, { force: true });
    throw new Error('Wrong BACKUP_PASSPHRASE, or the file is damaged.');
  }
}

const BACKUP_NAME = /^cafeflow_\d{4}-\d{2}-\d{2}_\d{2}-\d{2}-\d{2}_UTC\.dump(\.enc)?$/;
const ALWAYS_KEEP = 7;

/** Old copies to delete: only files this command made, and never the newest seven. */
export function outdatedCopies(files, keepDays, now = Date.now()) {
  if (!Number.isInteger(keepDays) || keepDays < 1) return [];
  return files
    .filter(({ name }) => BACKUP_NAME.test(name))
    .sort((a, b) => b.name.localeCompare(a.name))
    .slice(ALWAYS_KEEP)
    .filter(({ name }) => {
      const [, day, time] = name.split('_');
      return now - Date.parse(`${day}T${time.replace(/-/g, ':')}Z`) > keepDays * 24 * 60 * 60 * 1000;
    })
    .map(({ name }) => name);
}
