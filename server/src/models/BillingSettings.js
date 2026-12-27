import { prisma } from '../config/db.js';

export async function getBillingSettings(tx = null) {
  const client = tx || prisma;
  const doc = await client.billingSettings.findUnique({ where: { key: 'billing' } });
  return {
    trialDays: doc?.trialDays || 7,
    supportEmail: doc?.supportEmail || '',
  };
}
