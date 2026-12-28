/**
 * The emails CafeFlow sends, each as { subject, html, text }. The HTML uses tables and inline
 * styles only, which is what Gmail, Outlook and phone mail apps render reliably.
 */

const BRAND = '#173F35';
const INK = '#1F2421';
const MUTED = '#5F6B66';
const PAGE = '#F4F1EA';

const ROLE_LABELS = {
  owner: 'Owner',
  manager: 'Manager',
  kitchen: 'Kitchen',
  waiter: 'Waiter',
  super_admin: 'Platform admin',
  support_admin: 'Platform support',
};

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function roleLabel(role) {
  return ROLE_LABELS[role] || 'Staff';
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'there';
}

function button(url, label) {
  return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:24px 0"><tr><td style="border-radius:8px;background:${BRAND}"><a href="${escapeHtml(url)}" style="display:inline-block;padding:12px 22px;font-family:Arial,Helvetica,sans-serif;font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:8px">${escapeHtml(label)}</a></td></tr></table>`;
}

function paragraph(html) {
  return `<p style="margin:0 0 14px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:23px;color:${INK}">${html}</p>`;
}

function note(html) {
  return `<p style="margin:0 0 10px;font-family:Arial,Helvetica,sans-serif;font-size:13px;line-height:20px;color:${MUTED}">${html}</p>`;
}

function layout({ preheader, body }) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>CafeFlow</title></head>
<body style="margin:0;padding:0;background:${PAGE}">
<span style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preheader)}</span>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAGE}"><tr><td align="center" style="padding:28px 14px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px">
<tr><td style="padding:0 4px 16px;font-family:Georgia,'Times New Roman',serif;font-size:22px;font-weight:bold;color:${BRAND}">CafeFlow</td></tr>
<tr><td style="background:#ffffff;border-radius:12px;padding:28px 26px">${body}</td></tr>
<tr><td style="padding:16px 4px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:18px;color:${MUTED}">You received this email because of an account on CafeFlow. If it wasn't you, you can ignore it.</td></tr>
</table></td></tr></table></body></html>`;
}

function formatExpiry(minutes) {
  return minutes % 60 === 0 ? `${minutes / 60} hour${minutes === 60 ? '' : 's'}` : `${minutes} minutes`;
}

/**
 * Password reset. `accounts` lists every workspace this email can sign in to; each gets its own
 * link, because one email can belong to several cafes with different passwords.
 */
export function passwordResetEmail({ name, accounts, expiresMinutes }) {
  const expiry = formatExpiry(expiresMinutes);
  const single = accounts.length === 1;
  const subject = 'Reset your CafeFlow password';
  const where = (a) => (a.cafeName ? `${a.cafeName} (${roleLabel(a.role)})` : roleLabel(a.role));

  const linksHtml = single
    ? button(accounts[0].url, 'Choose a new password')
    : accounts
        .map(
          (a) =>
            `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 0 10px;width:100%"><tr><td style="font-family:Arial,Helvetica,sans-serif;font-size:14px;color:${INK};padding:10px 0;border-top:1px solid #ECE8DF">${escapeHtml(where(a))}</td><td align="right" style="padding:10px 0;border-top:1px solid #ECE8DF"><a href="${escapeHtml(a.url)}" style="font-family:Arial,Helvetica,sans-serif;font-size:14px;font-weight:bold;color:${BRAND}">Reset this password</a></td></tr></table>`
        )
        .join('');

  const html = layout({
    preheader: `Use this link within ${expiry} to choose a new password.`,
    body: [
      paragraph(`Hi ${escapeHtml(firstName(name))},`),
      paragraph(
        single
          ? `We got a request to reset the password for your CafeFlow account${accounts[0].cafeName ? ` at <strong>${escapeHtml(accounts[0].cafeName)}</strong>` : ''}.`
          : 'We got a request to reset your CafeFlow password. This email address signs in to more than one workspace, so pick the one you want to reset:'
      ),
      linksHtml,
      note(`The link works once and expires in ${expiry}. After you reset, you'll be signed out on every device.`),
      note("Didn't ask for this? Ignore this email and your password stays the same."),
      single
        ? note(`If the button doesn't work, copy this link into your browser:<br><span style="word-break:break-all;color:${INK}">${escapeHtml(accounts[0].url)}</span>`)
        : '',
    ].join(''),
  });

  const text = [
    `Hi ${firstName(name)},`,
    '',
    single
      ? `We got a request to reset the password for your CafeFlow account${accounts[0].cafeName ? ` at ${accounts[0].cafeName}` : ''}. Choose a new password here:`
      : 'We got a request to reset your CafeFlow password. Pick the workspace you want to reset:',
    '',
    ...accounts.map((a) => (single ? a.url : `${where(a)}: ${a.url}`)),
    '',
    `The link works once and expires in ${expiry}. After you reset, you'll be signed out on every device.`,
    "Didn't ask for this? Ignore this email and your password stays the same.",
  ].join('\n');

  return { subject, html, text };
}

/** Sent after any password change, so the owner of the inbox notices one they didn't make. */
export function passwordChangedEmail({ name, cafeName, when, loginUrl, forgotUrl }) {
  const subject = 'Your CafeFlow password was changed';
  const at = when.toUTCString();
  const html = layout({
    preheader: 'Your password was just changed.',
    body: [
      paragraph(`Hi ${escapeHtml(firstName(name))},`),
      paragraph(
        `The password for your CafeFlow account${cafeName ? ` at <strong>${escapeHtml(cafeName)}</strong>` : ''} was changed on ${escapeHtml(at)}. You've been signed out on every device.`
      ),
      button(loginUrl, 'Sign in'),
      note(
        `Wasn't you? Reset your password straight away at <a href="${escapeHtml(forgotUrl)}" style="color:${BRAND}">${escapeHtml(forgotUrl)}</a> and tell your cafe owner.`
      ),
    ].join(''),
  });
  const text = [
    `Hi ${firstName(name)},`,
    '',
    `The password for your CafeFlow account${cafeName ? ` at ${cafeName}` : ''} was changed on ${at}. You've been signed out on every device.`,
    '',
    `Sign in: ${loginUrl}`,
    `Wasn't you? Reset your password straight away at ${forgotUrl} and tell your cafe owner.`,
  ].join('\n');
  return { subject, html, text };
}

export function staffInviteEmail({ name, cafeName, role, inviterName, url, expiresAt }) {
  const where = cafeName || 'CafeFlow';
  const subject = `You're invited to join ${where} on CafeFlow`;
  const expiry = expiresAt.toUTCString();
  const html = layout({
    preheader: `${inviterName || 'Your team'} invited you as ${roleLabel(role)}.`,
    body: [
      paragraph(`Hi ${escapeHtml(firstName(name))},`),
      paragraph(
        `${escapeHtml(inviterName || 'Your team')} invited you to <strong>${escapeHtml(where)}</strong> on CafeFlow as <strong>${escapeHtml(roleLabel(role))}</strong>. Set a password to start:`
      ),
      button(url, 'Accept invitation'),
      note(`This invitation expires on ${escapeHtml(expiry)}. If it runs out, ask for a new one.`),
      note(`If the button doesn't work, copy this link into your browser:<br><span style="word-break:break-all;color:${INK}">${escapeHtml(url)}</span>`),
    ].join(''),
  });
  const text = [
    `Hi ${firstName(name)},`,
    '',
    `${inviterName || 'Your team'} invited you to ${where} on CafeFlow as ${roleLabel(role)}. Set a password to start:`,
    url,
    '',
    `This invitation expires on ${expiry}. If it runs out, ask for a new one.`,
  ].join('\n');
  return { subject, html, text };
}

/** A subscription notice: the same words the owner reads in CafeFlow, with a link to act on it. */
export function subscriptionEmail({ ownerName, cafeName, subject, message, url, isAction }) {
  const buttonText = isAction ? 'Choose or renew a plan' : 'See your subscription';
  const html = layout({
    preheader: message,
    body: [
      paragraph(`Hi ${escapeHtml(firstName(ownerName))},`),
      paragraph(`<strong>${escapeHtml(cafeName)}</strong>: ${escapeHtml(message)}`),
      button(url, buttonText),
      note('CafeFlow never charges you automatically. We never ask for your password or card details by email.'),
    ].join(''),
  });
  const text = [
    `Hi ${firstName(ownerName)},`,
    '',
    `${cafeName}: ${message}`,
    '',
    `${buttonText}: ${url}`,
    '',
    'CafeFlow never charges you automatically. We never ask for your password or card details by email.',
  ].join('\n');
  return { subject: `${subject} (${cafeName})`, html, text };
}

export function welcomeEmail({ ownerName, cafeName, dashboardUrl, trialDays }) {
  const subject = `Welcome to CafeFlow, ${cafeName} is ready`;
  const steps = [
    'Add your menu and photos (Admin → Menu).',
    'Add your tables and print their QR codes (Admin → Tables).',
    'Invite your kitchen and waiters (Admin → Staff).',
  ];
  const html = layout({
    preheader: `${cafeName} is set up${trialDays ? ` with a ${trialDays}-day free trial` : ''}.`,
    body: [
      paragraph(`Hi ${escapeHtml(firstName(ownerName))},`),
      paragraph(
        `<strong>${escapeHtml(cafeName)}</strong> is set up on CafeFlow${trialDays ? `, and your ${trialDays}-day free trial has started` : ''}. Three steps to take your first QR order:`
      ),
      `<ol style="margin:0 0 6px;padding-left:20px;font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:24px;color:${INK}">${steps.map((s) => `<li>${escapeHtml(s)}</li>`).join('')}</ol>`,
      button(dashboardUrl, 'Open your dashboard'),
      note('Reply to this email if you get stuck.'),
    ].join(''),
  });
  const text = [
    `Hi ${firstName(ownerName)},`,
    '',
    `${cafeName} is set up on CafeFlow${trialDays ? `, and your ${trialDays}-day free trial has started` : ''}. Three steps to take your first QR order:`,
    ...steps.map((s, i) => `${i + 1}. ${s}`),
    '',
    `Open your dashboard: ${dashboardUrl}`,
  ].join('\n');
  return { subject, html, text };
}
