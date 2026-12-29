import { getEnv } from '../config/env.js';
import { cafeWhatsappReady, sendFromCafeWhatsapp } from './whatsappConnectionService.js';

/**
 * Sends WhatsApp messages from the cafe's own number when it connected one. SMS, and WhatsApp for
 * cafes without a number, go through Twilio's REST API when TWILIO_* env vars are set. Otherwise, messages are logged in development and dropped silently in tests,
 * so ordering never fails because a text could not be sent.
 */

let transportOverride = null;
const sentLog = [];

/** Tests can capture messages instead of calling Twilio. Pass null to restore. */
export function setNotificationTransport(fn) {
  transportOverride = fn;
}

export function getSentNotifications() {
  return sentLog;
}

export function normalizePhone(raw) {
  if (typeof raw !== 'string' && typeof raw !== 'number') return '';
  let digits = String(raw).replace(/[^\d]/g, '');
  if (digits.length === 10) digits = `91${digits}`; // Indian mobile without country code
  if (digits.length === 11 && digits.startsWith('0')) digits = `91${digits.slice(1)}`;
  return /^\d{11,15}$/.test(digits) ? digits : '';
}

export function isMessagingConfigured(channel) {
  const env = getEnv();
  if (channel === 'whatsapp' && !env.whatsappMessages) return false;
  if (!env.twilioConfigured) return false;
  return channel === 'whatsapp' ? Boolean(env.twilioWhatsappFrom) : Boolean(env.twilioSmsFrom);
}

/** Whether a message of this kind can reach a guest of this cafe right now. */
export async function canMessageGuests({ cafeId, channel, template }) {
  if (channel === 'whatsapp') {
    if (!getEnv().whatsappMessages) return false;
    const ready = await cafeWhatsappReady(cafeId, template);
    if (ready !== null) return ready;
  }
  return isMessagingConfigured(channel);
}

async function sendViaTwilio({ channel, to, body }) {
  const env = getEnv();
  const from = channel === 'whatsapp' ? `whatsapp:${env.twilioWhatsappFrom}` : env.twilioSmsFrom;
  const toAddr = channel === 'whatsapp' ? `whatsapp:+${to}` : `+${to}`;
  const auth = Buffer.from(`${env.twilioAccountSid}:${env.twilioAuthToken}`).toString('base64');
  const res = await fetch(
    `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(env.twilioAccountSid)}/Messages.json`,
    {
      method: 'POST',
      headers: {
        Authorization: `Basic ${auth}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ From: from, To: toAddr, Body: body }).toString(),
      signal: AbortSignal.timeout(10000),
    }
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Twilio ${res.status}: ${text.slice(0, 200)}`);
  }
  return true;
}

/**
 * Fire-and-forget safe: resolves to { sent, reason } and never throws. `whatsapp` names the approved
 * template ({ template, values }) that says the same as `body`.
 */
export async function sendMessage({ cafeId, channel, to, body, whatsapp }) {
  const phone = normalizePhone(to);
  if (!phone || !['whatsapp', 'sms'].includes(channel) || !body) {
    return { sent: false, reason: 'invalid' };
  }
  if (channel === 'whatsapp' && !getEnv().whatsappMessages) return { sent: false, reason: 'coming_soon' };
  const message = { channel, to: phone, body, at: new Date() };

  try {
    if (transportOverride) {
      await transportOverride(message);
      sentLog.push(message);
      return { sent: true };
    }
    if (channel === 'whatsapp' && cafeId && whatsapp) {
      const result = await sendFromCafeWhatsapp({ cafeId, to: phone, ...whatsapp });
      if (result) return result;
    }
    if (isMessagingConfigured(channel)) {
      await sendViaTwilio(message);
      return { sent: true };
    }
    const { nodeEnv } = getEnv();
    if (nodeEnv === 'development') {
      console.log(`[notify:${channel}] to +${phone}: ${body}`);
    }
    return { sent: false, reason: 'not_configured' };
  } catch (err) {
    console.error(`[notify] ${channel} message failed:`, err.message);
    return { sent: false, reason: 'error' };
  }
}

function trackingLink(cafe, order) {
  const { publicAppUrl } = getEnv();
  if (!publicAppUrl) return '';
  return `${publicAppUrl}/customer/order-tracking?cafe=${encodeURIComponent(cafe.slug)}&order=${order.orderNumber}`;
}

const STATUS_MESSAGES = {
  new: (c, o) => `${c.name}: we received order #${o.orderNumber} for table ${o.tableNumber}.`,
  ready: (c, o) => `${c.name}: order #${o.orderNumber} is ready and on its way to table ${o.tableNumber}.`,
  rejected: (c, o) =>
    `${c.name}: sorry, order #${o.orderNumber} could not be prepared${o.statusReason ? ` (${o.statusReason})` : ''}. Please ask a staff member for help.`,
  cancelled: (c, o) => `${c.name}: order #${o.orderNumber} was cancelled. Please ask a staff member if this is unexpected.`,
};

const WHATSAPP_VALUES = {
  new: (c, o) => ({ template: 'order_received', values: [c.name, o.orderNumber, o.tableNumber] }),
  ready: (c, o) => ({ template: 'order_ready', values: [c.name, o.orderNumber, o.tableNumber] }),
  rejected: (c, o) => ({
    template: 'order_rejected',
    values: [c.name, o.orderNumber, o.statusReason || 'not given'],
  }),
  cancelled: (c, o) => ({ template: 'order_cancelled', values: [c.name, o.orderNumber] }),
};

/** Sends the guest an update for this order if they opted in and the cafe enabled the channel. */
export function notifyOrderStatus({ cafe, order }) {
  const channel = order?.notifyChannel;
  const phone = order?.customerDetails?.phone;
  if (!cafe || !channel || !phone) return Promise.resolve({ sent: false, reason: 'not_opted_in' });
  const enabled =
    channel === 'whatsapp' ? cafe.notifications?.whatsappEnabled : cafe.notifications?.smsEnabled;
  if (!enabled) return Promise.resolve({ sent: false, reason: 'channel_disabled' });
  const build = STATUS_MESSAGES[order.status];
  if (!build) return Promise.resolve({ sent: false, reason: 'no_message_for_status' });
  const link = order.status === 'new' ? trackingLink(cafe, order) : '';
  const body = link ? `${build(cafe, order)} Track it: ${link}` : build(cafe, order);
  const whatsapp = WHATSAPP_VALUES[order.status](cafe, order);
  return sendMessage({ cafeId: cafe.id, channel, to: phone, body, whatsapp });
}
