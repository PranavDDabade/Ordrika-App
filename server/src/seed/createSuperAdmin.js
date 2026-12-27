import { getEnv } from '../config/env.js';
import { connectDB, disconnectDB, prisma } from '../config/db.js';
import { hashPassword } from '../models/User.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function main() {
  const email = (process.argv[2] || process.env.SUPER_ADMIN_EMAIL || '').trim().toLowerCase();
  const password = process.argv[3] || process.env.SUPER_ADMIN_PASSWORD || '';
  const name = (process.argv[4] || process.env.SUPER_ADMIN_NAME || 'Super Admin').trim();

  if (!email || !EMAIL_PATTERN.test(email)) {
    console.error(
      'Usage: node src/seed/createSuperAdmin.js <email> <password(min 8 chars)> [name]'
    );
    process.exit(1);
  }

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
