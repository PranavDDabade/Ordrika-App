import { getEnv } from '../config/env.js';
import { withTransaction } from '../config/db.js';
import { generateInviteToken, hashInviteToken } from '../models/TableSession.js';
import { resolveParticipant, sessionEndedError } from './tableSessionService.js';

function inviteError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

/**
 * A new invitation link for the guest's own group. The link's token is shown once and only its hash
 * is kept. With `replace`, the group's earlier links stop working.
 */
export async function createGroupInvite({ cafe, table, rawParticipantToken, replace = false }) {
  const { session, participant } = await resolveParticipant({ cafe, table, rawParticipantToken });
  const party = participant?.billingParty;
  if (!session || !party) throw sessionEndedError();
  if (session.status !== 'active' || party.isPaidLocked) {
    throw inviteError('This bill is not taking new guests any more.', 409, 'GROUP_NOT_OPEN');
  }

  const token = generateInviteToken();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + getEnv().inviteLifetimeMinutes * 60 * 1000);
  await withTransaction(async (tx) => {
    if (replace) {
      await tx.billingPartyInvite.updateMany({
        where: { billingPartyId: party.id, revokedAt: null },
        data: { revokedAt: now },
      });
    }
    await tx.billingPartyInvite.create({
      data: { billingPartyId: party.id, tokenHash: hashInviteToken(token), expiresAt },
    });
  });
  return { inviteToken: token, expiresAt };
}

