import { getEnv } from '../config/env.js';

/**
 * Talks to Meta's WhatsApp Cloud API with a cafe's own number and token
 * (https://developers.facebook.com/documentation/business-messaging/whatsapp).
 *
 * WhatsApp only delivers a message the guest did not just ask for when its text was approved
 * beforehand, so every message is one of the templates below. They are submitted to the cafe's own
 * WhatsApp account when it connects (whatsappConnectionService). A changed text needs a new name.
 */

const GRAPH_ENDPOINT = 'https://graph.facebook.com/v27.0';
let graphEndpoint = GRAPH_ENDPOINT;
export const TEMPLATE_LANGUAGE = 'en';

/** Tests point the real code at a local fake server. Pass null to restore. */
export function setWhatsappEndpoint(url) {
  graphEndpoint = url || GRAPH_ENDPOINT;
}

/** A text may not start or end with a {{variable}}; the examples are shown to WhatsApp's reviewers. */
export const WHATSAPP_TEMPLATES = Object.freeze({
  order_received: {
    name: 'ordrika_order_received',
    category: 'UTILITY',
    text: 'Thank you for ordering at {{1}}. We received your order #{{2}} for table {{3}} and will message you when it is ready.',
    example: ['Willow and Oak', '1024', '07'],
  },
  order_ready: {
    name: 'ordrika_order_ready',
    category: 'UTILITY',
    text: 'Good news from {{1}}. Your order #{{2}} is ready and on its way to table {{3}}. Enjoy your meal!',
    example: ['Willow and Oak', '1024', '07'],
  },
  order_rejected: {
    name: 'ordrika_order_rejected',
    category: 'UTILITY',
    text: 'We are sorry. {{1}} could not prepare your order #{{2}}. Reason: {{3}}. Please ask a staff member for help.',
    example: ['Willow and Oak', '1024', 'Item is out of stock'],
  },
  order_cancelled: {
    name: 'ordrika_order_cancelled',
    category: 'UTILITY',
    text: 'An update from {{1}}: your order #{{2}} was cancelled. Please ask a staff member if you did not expect this.',
    example: ['Willow and Oak', '1024'],
  },
  // WhatsApp writes the text of code messages itself and adds a "Copy code" button
  loyalty_code: {
    name: 'ordrika_loyalty_code',
    category: 'AUTHENTICATION',
    expiresMinutes: 10,
  },
});

/** WhatsApp refuses empty values, and line breaks or long gaps inside one. */
const cleanValue = (value) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 200) || '-';

/** What Meta needs to create a template. */
export function templateDefinition(template) {
  const components =
    template.category === 'AUTHENTICATION'
      ? [
          { type: 'BODY', add_security_recommendation: true },
          { type: 'FOOTER', code_expiration_minutes: template.expiresMinutes },
          { type: 'BUTTONS', buttons: [{ type: 'OTP', otp_type: 'COPY_CODE' }] },
        ]
      : [{ type: 'BODY', text: template.text, example: { body_text: [template.example] } }];
  return { name: template.name, language: TEMPLATE_LANGUAGE, category: template.category, components };
}

/** One request to Meta. Throws an Error with Meta's `code` and never includes the token. */
export async function callGraph(token, path, { method = 'GET', body } = {}) {
  // A test run must never reach the real WhatsApp
  if (getEnv().nodeEnv === 'test' && graphEndpoint === GRAPH_ENDPOINT) {
    throw new Error('WhatsApp is switched off in tests');
  }
  const res = await fetch(`${graphEndpoint}/${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(10000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || data?.error) {
    const detail =
      data?.error?.error_data?.details || data?.error?.error_user_msg || data?.error?.message || 'request failed';
    const err = new Error(`WhatsApp ${data?.error?.code ?? res.status}: ${String(detail).slice(0, 300)}`);
    err.graphCode = data?.error?.code;
    err.status = res.status;
    throw err;
  }
  return data;
}

/** Waits before the second and third attempt. */
const RETRY_DELAYS_MS = [1000, 3000];
// Meta says "try again" for these. A request without an answer is not repeated: Meta has no key
// against duplicates, so the guest could get the same message twice.
const TEMPORARY_CODES = new Set([2, 4, 80007, 130429, 131000, 131016, 131056, 131057, 133004]);
const isTemporary = (err) =>
  err.graphCode === undefined ? err.status === 429 || err.status === 503 : TEMPORARY_CODES.has(err.graphCode);

/** Sends one approved template to a number in international digits, e.g. 919876543210. */
export async function sendWhatsappTemplate({ token, phoneNumberId, to, template, values }) {
  const definition = WHATSAPP_TEMPLATES[template];
  if (!definition) throw new Error(`Unknown WhatsApp template "${template}"`);

  const parameters = values.map((value) => ({ type: 'text', text: cleanValue(value) }));
  const components = [{ type: 'body', parameters }];
  // The code goes in twice: in the text and behind the "Copy code" button
  if (definition.category === 'AUTHENTICATION') {
    components.push({ type: 'button', sub_type: 'url', index: '0', parameters });
  }
  const request = {
    method: 'POST',
    body: {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to,
      type: 'template',
      template: { name: definition.name, language: { code: TEMPLATE_LANGUAGE }, components },
    },
  };

  for (let attempt = 0; ; attempt += 1) {
    try {
      const data = await callGraph(token, `${phoneNumberId}/messages`, request);
      return data?.messages?.[0]?.id || '';
    } catch (err) {
      if (attempt >= RETRY_DELAYS_MS.length || !isTemporary(err)) throw err;
      await new Promise((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt]));
    }
  }
}
