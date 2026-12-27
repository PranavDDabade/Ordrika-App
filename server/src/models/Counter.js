import crypto from 'node:crypto';
import { prisma } from '../config/db.js';

/**
 * Atomically increments and returns the next integer sequence for a cafe counter.
 */
export async function getNextSequence(cafeId, name = 'orderNumber', tx = null, initialSeq = 1000) {
  const client = tx || prisma;
  const rows = await client.$queryRaw`
    INSERT INTO counters (id, cafe_id, name, seq, created_at, updated_at)
    VALUES (${crypto.randomUUID()}::uuid, ${cafeId}::uuid, ${name}, ${initialSeq + 1}, NOW(), NOW())
    ON CONFLICT (cafe_id, name)
    DO UPDATE SET seq = counters.seq + 1, updated_at = NOW()
    RETURNING seq
  `;
  return Number(rows[0].seq);
}
