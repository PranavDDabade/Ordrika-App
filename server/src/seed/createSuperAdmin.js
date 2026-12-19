import { getEnv } from '../config/env.js';
import { connectDB, disconnectDB } from '../config/db.js';
import { User } from '../models/User.js';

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
  await connectDB(env.mongodbUri);

  try {
    const passwordHash = await User.hashPassword(password);
    const user = await User.findOneAndUpdate(
      { email, cafeId: null },
      {
        $set: {
          name,
          role: 'super_admin',
          cafeId: null,
          status: 'Active',
          passwordHash,
        },
      },
      { upsert: true, new: true, runValidators: true }
    );

    console.log(`[super-admin] Ready: ${user.email} (role: ${user.role}, status: ${user.status})`);
  } finally {
    await disconnectDB();
  }
}

main().catch((err) => {
  console.error('[super-admin] Failed:', err.message);
  process.exit(1);
});
