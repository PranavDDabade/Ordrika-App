import { PrismaClient } from '@prisma/client';

const globalForPrisma = globalThis;

export const prisma =
  globalForPrisma.__cafeflowPrisma ||
  new PrismaClient({
    log:
      process.env.NODE_ENV === 'development'
        ? ['warn', 'error']
        : process.env.NODE_ENV === 'test'
          ? [{ emit: 'event', level: 'query' }, 'error']
          : ['error'],
  });

if (process.env.NODE_ENV !== 'production') {
  globalForPrisma.__cafeflowPrisma = prisma;
}

let connected = false;

export function isDbConnected() {
  return connected;
}

export async function connectDB(databaseUrl) {
  if (databaseUrl && process.env.DATABASE_URL !== databaseUrl) {
    process.env.DATABASE_URL = databaseUrl;
  }
  await prisma.$connect();
  await prisma.$queryRaw`SELECT 1`;
  connected = true;
  console.log('[db] PostgreSQL connected');
  return prisma;
}

export async function disconnectDB() {
  connected = false;
  await prisma.$disconnect();
}

/**
 * Runs `fn(tx)` inside a PostgreSQL transaction, or reuses an existing `tx` when nested.
 */
export async function withTransaction(fn, existingTx = null, options = { maxWait: 5000, timeout: 15000 }) {
  if (existingTx) {
    return fn(existingTx);
  }
  return prisma.$transaction((tx) => fn(tx), options);
}
