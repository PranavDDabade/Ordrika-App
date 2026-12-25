import { appUrl, isEmailConfigured, sendEmail } from './emailService.js';
import { staffInviteEmail } from './emailTemplates.js';

/**
 * Emails an invitation link. The result goes back to the admin screen, which still shows the
 * link to copy when the email could not be sent (email switched off, or Resend refused it).
 */
export async function deliverInviteEmail({ user, rawToken, expiresAt, workspaceName, inviterName }) {
  const configured = isEmailConfigured();
  const email = staffInviteEmail({
    name: user.name,
    cafeName: workspaceName || '',
    role: user.role,
    inviterName: inviterName || '',
    url: appUrl(`/accept-invite?token=${rawToken}`),
    expiresAt,
  });
  const result = await sendEmail({
    to: user.email,
    ...email,
    tags: [{ name: 'category', value: 'staff_invite' }],
  });
  return {
    emailConfigured: configured,
    deliveryStatus: result.sent ? 'sent' : configured ? 'failed' : 'pending_manual_delivery',
  };
}
