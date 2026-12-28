import { prisma } from '../config/db.js';
import { POLICIES } from '../utils/policies.js';

function policyError(message, statusCode, code) {
  return Object.assign(new Error(message), { statusCode, code });
}

/**
 * The agreement must name the exact versions the person saw. A page left open while a policy changed
 * is refused instead of recording an agreement to text nobody read.
 */
export function requireAcceptance(accepted, documents = POLICIES) {
  if (!accepted || typeof accepted !== 'object' || documents.some((d) => typeof accepted[d.id] !== 'string')) {
    throw policyError('Please read and accept the policies to continue.', 400, 'POLICIES_REQUIRED');
  }
  if (documents.some((d) => accepted[d.id] !== d.version)) {
    throw policyError('Our policies were just updated. Reload this page and read them again.', 409, 'POLICIES_CHANGED');
  }
}

/** Keeps who agreed to what and when. Agreeing twice to one version keeps the first record. */
export async function recordAcceptance({ userId, cafeId, context, documents = POLICIES }, tx = prisma) {
  await tx.policyAcceptance.createMany({
    data: documents.map((d) => ({ userId, cafeId, document: d.id, version: d.version, context })),
    skipDuplicates: true,
  });
}

/** Policies this owner has not accepted in their current version. */
export async function pendingPolicies(userId) {
  const accepted = await prisma.policyAcceptance.findMany({
    where: { userId },
    select: { document: true, version: true },
  });
  return POLICIES.filter((p) => !accepted.some((a) => a.document === p.id && a.version === p.version));
}

export async function acceptPolicies({ user, accepted }) {
  const documents = await pendingPolicies(user.id);
  if (documents.length === 0) return;
  requireAcceptance(accepted, documents);
  await recordAcceptance({ userId: user.id, cafeId: user.cafeId, context: 'update', documents });
}
