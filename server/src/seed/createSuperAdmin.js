import readline from 'node:readline';
import { Writable } from 'node:stream';
import { getEnv } from '../config/env.js';
import { connectDB, disconnectDB, prisma } from '../config/db.js';
import { hashPassword } from '../models/User.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Asks for the password without showing it. */
async function askPassword() {
  if (!process.stdin.isTTY) return '';
  const silent = new Writable({ write: (_chunk, _encoding, done) => done() });
  const rl = readline.createInterface({ input: process.stdin, output: silent, terminal: true });
  const ask = (label) =>
    new Promise((resolve) => {
      process.stdout.write(label);
      rl.question('', (answer) => {
        process.stdout.write('\n');
        resolve(answer);
      });
    });
  try {
    const password = await ask('Password (not shown while you type): ');
    if ((await ask('Same password again: ')) === password) return password;
    console.error('The two passwords are different.');
    process.exit(1);
  } finally {
    rl.close();
  }
}

async function main() {
  const email = (process.argv[2] || process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const name = (process.argv[3] || process.env.SUPER_ADMIN_NAME || 'Super Admin').trim();

  if (!email || !EMAIL_PATTERN.test(email)) {
    console.error('Usage: npm run create-super-admin -- <email> ["Full name"]');
    process.exit(1);
  }
  // Commands are kept in the terminal's history, so a password must not be part of one
  if (process.argv.length > 4) {
    console.error('Leave the password out of the command. You are asked for it next.');
    process.exit(1);
  }

  const password = process.env.SUPER_ADMIN_PASSWORD || (await askPassword());

  if (!password || password.length < 8) {
    console.error('Password must be at least 8 characters long.');
    process.exit(1);
  }

  const env = getEnv();
  await connectDB(env.databaseUrl);

  try {
    const passwordHash = await hashPassword(password);
    const existing = await prisma.user.findFirst({ where: { email, cafeId: null } });
    const user = existing
      ? await prisma.user.update({
          where: { id: existing.id },
          data: {
            name,
            role: 'super_admin',
            cafeId: null,
            status: 'Active',
            passwordHash,
          },
        })
      : await prisma.user.create({
          data: {
            email,
            name,
            role: 'super_admin',
            cafeId: null,
            status: 'Active',
            passwordHash,
          },
        });

    console.log(`[super-admin] Ready: ${user.email} (role: ${user.role}, status: ${user.status})`);
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error('[super-admin] Failed:', err.message);
  process.exit(1);
});
