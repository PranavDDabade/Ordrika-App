import crypto from 'node:crypto';
import { getEnv } from '../config/env.js';

/**
 * Sends email through Resend's REST API (https://resend.com/docs/api-reference/emails/send-email)
 * when RESEND_API_KEY and EMAIL_FROM are set.
 *
 * Without a key, development builds print each email (links included) to the console, so password
 * reset and invites can be tried locally, and tests drop them. Sending never throws: callers get
 * { sent, id, reason } and carry on, so a mail outage never breaks a login, signup or invite.
 */

const RESEND_ENDPOINT = 'https://api.resend.com/emails';
let resendEndpoint = RESEND_ENDPOINT;

/** Tests point the real Resend code at a local fake server. Pass null to restore. */
export function setResendEndpoint(url) {
  resendEndpoint = url || RESEND_ENDPOINT;
}

/** Waits before the second and third attempt. */
const RETRY_DELAYS_MS = [500, 2000];
// A busy or broken mail service, or no answer at all. Anything else would fail again.
const isWorthRetrying = (err) => !err.status || err.status === 429 || err.status >= 500;

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

let transportOverride = null;
const sentLog = [];

/** Tests capture emails instead of calling Resend. Pass null to restore. */
export function setEmailTransport(fn) {
  transportOverride = fn;
}

export function getSentEmails() {
  return sentLog;
}

export function isEmailConfigured() {
  return Boolean(transportOverride) || getEnv().resendConfigured;
}

/** The staff web app's base URL, for links in emails (reset, invite, dashboard). */
export function appUrl(path = '/') {
  const base = getEnv().publicAppUrl || 'http://localhost:5173';
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

async function sendWithRetries(message) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await sendViaResend(message);
    } catch (err) {
      if (attempt >= RETRY_DELAYS_MS.length || !isWorthRetrying(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}

async function sendViaResend({ to, subject, html, text, replyTo, tags, idempotencyKey }) {
  const env = getEnv();
  const headers = {
    Authorization: `Bearer ${env.resendApiKey}`,
    'Content-Type': 'application/json',
  };
  // Resend keeps the key for 24 hours, so a retried request never sends the email twice
  if (idempotencyKey) headers['Idempotency-Key'] = String(idempotencyKey).slice(0, 256);

  const res = await fetch(resendEndpoint, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      from: env.emailFrom,
      to: [to],
      subject,
      html,
      text,
      ...(replyTo || env.emailReplyTo ? { reply_to: replyTo || env.emailReplyTo } : {}),
      ...(tags?.length ? { tags } : {}),
    }),
    signal: AbortSignal.timeout(10000),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(`Resend ${res.status}: ${body?.message || body?.name || 'request failed'}`);
    err.status = res.status;
    throw err;
  }
  return body?.id || '';
}

/**
 * Sends one email. `tags` are Resend tags ({ name, value }, letters, digits, _ and - only),
 * handy for filtering in the Resend dashboard.
 */
export async function sendEmail({ to, subject, html, text, replyTo, tags = [], idempotencyKey }) {
  const address = typeof to === 'string' ? to.trim().toLowerCase() : '';
  if (!EMAIL_PATTERN.test(address) || !subject || (!html && !text)) {
    return { sent: false, reason: 'invalid' };
  }
  const message = {
    to: address,
    subject,
    html,
    text,
    replyTo,
    tags,
    // Every attempt carries the same key, so an answer that got lost never means a second email
    idempotencyKey: idempotencyKey || crypto.randomUUID(),
    at: new Date(),
  };

  try {
    if (transportOverride) {
      const id = await transportOverride(message);
      sentLog.push(message);
      return { sent: true, id: typeof id === 'string' ? id : '' };
    }
    const env = getEnv();
    if (env.resendConfigured) {
      const id = await sendWithRetries(message);
      return { sent: true, id };
    }
    if (env.nodeEnv === 'development') {
      console.log(`[email] to ${address}: ${subject}\n${text || ''}\n[email] end`);
    } else if (env.nodeEnv === 'production') {
      console.warn(`[email] not sent to ${address} ("${subject}"): RESEND_API_KEY is not set`);
    }
    return { sent: false, reason: 'not_configured' };
  } catch (err) {
    // Never log the message body: it can hold a reset or invite link
    console.error(`[email] failed to send "${subject}" to ${address}: ${err?.message || err}`);
    return { sent: false, reason: 'failed' };
  }
}
