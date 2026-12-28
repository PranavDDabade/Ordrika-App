import readline from 'node:readline';
import { Writable } from 'node:stream';
import { getEnv } from '../config/env.js';
import { connectDB, disconnectDB, prisma, withTransaction } from '../config/db.js';
import { hashPassword } from '../models/User.js';
import { passwordProblem } from '../utils/passwordPolicy.js';

/**
 * Makes the first CafeFlow administrator. There is no page for this, on purpose: only someone who
 * can already reach the database can do it. Steps: docs/GO_LIVE.md.
 *
 *   npm run create-super-admin -- <email> ["Full name"] [options]
 *
 *   --reset-password   set a new password for an administrator who exists already
 *   --add-another      make one more, although there is an administrator already
 *   --live             needed when the database is not on this computer
 */
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OPTIONS = ['--reset-password', '--add-another', '--live'];
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]', 'postgres', 'db'];

class Refusal extends Error {}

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
    throw new Refusal('The two passwords are different.');
  } finally {
    rl.close();
  }
}

function databaseHost(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return 'an unknown computer';
  }
}

async function saveAdmin({ email, name, passwordHash, options }) {
  return withTransaction(async (tx) => {
    // Two of these at the same moment must not both make "the first" administrator
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('cafeflow-super-admin'))`;

    const sameEmail = await tx.user.findMany({ where: { email } });
    if (sameEmail.some((user) => user.cafeId)) {
      throw new Refusal('This email already belongs to a cafe account. Use another one for the administrator.');
    }
    const existing = sameEmail[0];
    if (existing && existing.role !== 'super_admin') {
      throw new Refusal('This email belongs to another CafeFlow account. Its role is not changed here.');
    }
    if (existing && !options.has('--reset-password')) {
      throw new Refusal(`${email} is an administrator already. Add --reset-password to set a new password.`);
    }
    if (!existing && options.has('--reset-password')) {
      throw new Refusal(`There is no administrator with the email ${email}.`);
    }
    if (!existing && !options.has('--add-another')) {
      const others = await tx.user.count({ where: { role: 'super_admin' } });
      if (others > 0) {
        throw new Refusal('There is an administrator already. Add --add-another if you want one more.');
      }
    }

    const user = existing
      ? await tx.user.update({
          where: { id: existing.id },
          data: {
            passwordHash,
            status: 'Active',
            passwordChangedAt: new Date(),
            resetTokenHash: null,
            resetExpiresAt: null,
            // Signs out whoever used the old password
            activeSessions: [],
            tokenVersion: { increment: 1 },
          },
        })
      : await tx.user.create({
          data: { email, name, role: 'super_admin', cafeId: null, status: 'Active', passwordHash },
        });
    await tx.securityEvent.create({
      data: {
        event: existing
          ? 'Set a new administrator password from the command line'
          : 'Made a CafeFlow administrator from the command line',
        action: existing ? 'platform.admin.password_reset' : 'platform.admin.created',
        userId: user.id,
        userName: user.name,
        workspaceName: 'CafeFlow Platform',
        occurredAt: new Date(),
      },
    });
    return { user, isNew: !existing };
  });
}

async function main() {
  const args = process.argv.slice(2);
  const options = new Set(args.filter((arg) => arg.startsWith('--')));
  const words = args.filter((arg) => !arg.startsWith('--'));
  const unknown = [...options].find((option) => !OPTIONS.includes(option));
  if (unknown) throw new Refusal(`Unknown option ${unknown}. Options: ${OPTIONS.join(', ')}.`);

  const email = (words[0] || process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const name = (words[1] || process.env.SUPER_ADMIN_NAME || 'Super Admin').trim().slice(0, 120);
  if (!EMAIL_PATTERN.test(email)) {
    throw new Refusal(`Usage: npm run create-super-admin -- <email> ["Full name"] [${OPTIONS.join('] [')}]`);
  }
  // Commands are kept in the terminal's history, so a password must not be part of one
  if (words.length > 2) {
    throw new Refusal('Leave the password out of the command. You are asked for it next.');
  }

  const env = getEnv();
  const host = databaseHost(env.databaseUrl);
  if (!LOCAL_HOSTS.includes(host) && !options.has('--live')) {
    throw new Refusal(`This database is on ${host}, not on this computer. Add --live if that is what you want.`);
  }
  console.log(`[super-admin] Database: ${host}`);

  const password = process.env.SUPER_ADMIN_PASSWORD || (await askPassword());
  const problem = passwordProblem(password, { email, personal: [name] });
  if (problem) throw new Refusal(problem);

  await connectDB(env.databaseUrl);
  try {
    const { user, isNew } = await saveAdmin({
      email,
      name,
      passwordHash: await hashPassword(password),
      options,
    });
    console.log(`[super-admin] ${isNew ? 'Made' : 'New password set for'} ${user.email} (${user.status})`);
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error('[super-admin] Stopped:', err.message);
  process.exit(1);
});
