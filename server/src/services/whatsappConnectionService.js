import { prisma } from '../config/db.js';
import { getEnv } from '../config/env.js';
import { decryptSecret, encryptSecret } from '../utils/tokenCrypto.js';
import { logError } from '../utils/logger.js';
import { recordAdminAudit } from './admin/adminHelpers.js';
import {
  callGraph,
  sendWhatsappTemplate,
  TEMPLATE_LANGUAGE,
  templateDefinition,
  WHATSAPP_TEMPLATES,
} from './whatsappService.js';

/**
 * A cafe's own WhatsApp Business number. The owner connects it in Settings; Meta bills the cafe.
 * The access token is stored encrypted, bound to the cafe, and never leaves the server.
 */

const ORDER_TEMPLATES = Object.keys(WHATSAPP_TEMPLATES).filter((key) => key.startsWith('order_'));
/** How old the approval states may be before they are looked up again. */
const RECHECK_MS = 30 * 60 * 1000;
const TOKEN_PROBLEM = 'token';

function connectionError(message, statusCode = 400, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) err.code = code;
  return err;
}

function requireAvailable() {
  if (!getEnv().whatsappMessages) throw connectionError('WhatsApp messages are coming soon.', 409);
}

const secretLabel = (cafeId) => `whatsapp:${cafeId}`;
const readToken = (row) => decryptSecret(row.accessTokenEncrypted, secretLabel(row.cafeId));
const isTokenRefusal = (err) => err.graphCode === 190;

/** Meta's refusal in words an owner can act on. */
function explain(err) {
  if (isTokenRefusal(err)) return 'WhatsApp did not accept the access token. Create a new one and paste it here.';
  if (err.graphCode === 10 || (err.graphCode >= 200 && err.graphCode < 300)) {
    return 'The access token is missing a permission. Create it with whatsapp_business_management and whatsapp_business_messaging.';
  }
  if (err.graphCode === 100) {
    return 'WhatsApp could not find that account. Check the business account ID, and that the token belongs to it.';
  }
  if (err.graphCode === undefined) return 'WhatsApp could not be reached. Please try again in a minute.';
  return `WhatsApp refused this: ${err.message}`;
}

/** Looks up the approval state of each message text and, when asked, submits the missing ones. */
async function syncTemplates({ token, businessAccountId, submitMissing }) {
  const { data = [] } = await callGraph(
    token,
    `${businessAccountId}/message_templates?fields=name,language,status&limit=250`
  );
  const stateOf = async (template) => {
    const found = data.find((t) => t.name === template.name && t.language === TEMPLATE_LANGUAGE);
    if (found || !submitMissing) return found?.status || 'MISSING';
    try {
      const made = await callGraph(token, `${businessAccountId}/message_templates`, {
        method: 'POST',
        body: templateDefinition(template),
      });
      return made.status || 'PENDING';
    } catch (err) {
      if (isTokenRefusal(err)) throw err;
      // One refused text (code messages need a verified business) must not stop the others
      logError(`whatsapp template ${template.name}`, err);
      return 'MISSING';
    }
  };
  const entries = Object.entries(WHATSAPP_TEMPLATES).map(async ([key, t]) => [key, await stateOf(t)]);
  return Object.fromEntries(await Promise.all(entries));
}

function format(row) {
  if (!row) return { connected: false };
  return {
    connected: true,
    displayPhone: row.displayPhone,
    verifiedName: row.verifiedName,
    problem: row.problem,
    ready: isReady(row),
    templates: Object.keys(WHATSAPP_TEMPLATES).map((key) => ({
      key,
      status: row.templates?.[key] || 'MISSING',
    })),
  };
}

function isReady(row, needed = ORDER_TEMPLATES) {
  return Boolean(row) && !row.problem && needed.every((key) => row.templates?.[key] === 'APPROVED');
}

async function refresh(row, { submitMissing = false } = {}) {
  // Only written while the same connection is still there: the owner may have replaced it meanwhile
  const save = async (data) => {
    await prisma.whatsappConnection.updateMany({
      where: { id: row.id, accessTokenEncrypted: row.accessTokenEncrypted },
      data: { ...data, checkedAt: new Date() },
    });
    return { ...row, ...data };
  };
  try {
    const templates = await syncTemplates({
      token: readToken(row),
      businessAccountId: row.businessAccountId,
      submitMissing,
    });
    return await save({ templates, problem: '' });
  } catch (err) {
    if (isTokenRefusal(err)) return save({ problem: TOKEN_PROBLEM });
    throw err;
  }
}

const findRow = (cafeId) => prisma.whatsappConnection.findUnique({ where: { cafeId: String(cafeId) } });

export async function getWhatsappConnection({ cafeId }) {
  return { whatsapp: format(await findRow(cafeId)) };
}

export async function recheckWhatsappConnection({ cafeId }) {
  requireAvailable();
  const row = await findRow(cafeId);
  if (!row) throw connectionError('No WhatsApp number is connected.', 404);
  try {
    return { whatsapp: format(await refresh(row, { submitMissing: true })) };
  } catch (err) {
    throw connectionError(explain(err), 400);
  }
}

export async function connectWhatsapp({ cafeId, workspaceName, user, body = {} }) {
  requireAvailable();
  const text = (value) => (typeof value === 'string' ? value.trim() : '');
  const businessAccountId = text(body.businessAccountId);
  const phoneNumberId = text(body.phoneNumberId);
  const token = text(body.accessToken);
  const pin = text(body.pin);
  if (!/^\d{5,25}$/.test(businessAccountId)) {
    throw connectionError('Enter the WhatsApp Business Account ID: digits only.');
  }
  if (!/^\d{5,25}$/.test(phoneNumberId)) {
    throw connectionError('Enter the phone number ID: digits only. It is not the phone number itself.');
  }
  if (!/^\S{20,1000}$/.test(token)) throw connectionError('Paste the whole access token, without spaces.');
  if (pin && !/^\d{6}$/.test(pin)) throw connectionError('The PIN has 6 digits.');

  let phone;
  let templates;
  try {
    const { data = [] } = await callGraph(
      token,
      `${businessAccountId}/phone_numbers?fields=id,display_phone_number,verified_name,status&limit=100`
    );
    phone = data.find((p) => String(p.id) === phoneNumberId);
    if (phone?.status && phone.status !== 'CONNECTED' && pin) {
      await callGraph(token, `${phoneNumberId}/register`, {
        method: 'POST',
        body: { messaging_product: 'whatsapp', pin },
      });
      phone.status = 'CONNECTED';
    }
    if (phone && (!phone.status || phone.status === 'CONNECTED')) {
      templates = await syncTemplates({ token, businessAccountId, submitMissing: true });
    }
  } catch (err) {
    throw connectionError(explain(err));
  }
  if (!phone) {
    throw connectionError('That phone number ID does not belong to this WhatsApp Business account.');
  }
  if (!templates) {
    throw connectionError(
      'This number is not switched on at WhatsApp yet. Enter its 6-digit PIN to switch it on. If it never had one, choose a new PIN and keep it safe.',
      400,
      'WHATSAPP_PIN_REQUIRED'
    );
  }

  const id = String(cafeId);
  const data = {
    businessAccountId,
    phoneNumberId,
    accessTokenEncrypted: encryptSecret(token, secretLabel(id)),
    displayPhone: phone.display_phone_number || '',
    verifiedName: phone.verified_name || '',
    templates,
    problem: '',
    checkedAt: new Date(),
  };
  const row = await prisma.whatsappConnection.upsert({
    where: { cafeId: id },
    create: { cafeId: id, ...data },
    update: data,
  });
  await recordAdminAudit({
    cafeId: id,
    workspaceName,
    user,
    action: 'admin.settings.whatsapp_connected',
    event: `Connected WhatsApp number ${data.displayPhone || phoneNumberId}`,
  });
  return { whatsapp: format(row) };
}

export async function disconnectWhatsapp({ cafeId, workspaceName, user }) {
  const { count } = await prisma.whatsappConnection.deleteMany({ where: { cafeId: String(cafeId) } });
  if (count) {
    await recordAdminAudit({
      cafeId,
      workspaceName,
      user,
      action: 'admin.settings.whatsapp_disconnected',
      event: 'Disconnected the WhatsApp number',
    });
  }
  return { whatsapp: format(null) };
}

const rechecking = new Set();

/**
 * Whether this cafe's number can send: `null` when it has none. Waiting approvals are looked up
 * again in the background, so messages start without the owner coming back to Settings.
 */
export async function cafeWhatsappReady(cafeId, template) {
  const row = await findRow(cafeId);
  if (!row) return null;
  const ready = isReady(row, template ? [template] : ORDER_TEMPLATES);
  if (!ready && !row.problem && !rechecking.has(row.id) && Date.now() - row.checkedAt.getTime() > RECHECK_MS) {
    rechecking.add(row.id);
    refresh(row)
      .catch((err) => logError('whatsapp recheck', err))
      .finally(() => rechecking.delete(row.id));
  }
  return ready;
}

/** Sends from the cafe's own number. Returns null when the cafe has not connected one. */
export async function sendFromCafeWhatsapp({ cafeId, to, template, values }) {
  const row = await findRow(cafeId);
  if (!row) return null;
  if (!isReady(row, [template])) return { sent: false, reason: 'not_ready' };
  try {
    await sendWhatsappTemplate({
      token: readToken(row),
      phoneNumberId: row.phoneNumberId,
      to,
      template,
      values,
    });
    return { sent: true };
  } catch (err) {
    // The owner sees these in Settings: an expired token, or a text WhatsApp took back
    if (isTokenRefusal(err) || [132001, 132015, 132016].includes(err.graphCode)) {
      await refresh(row).catch(() => {});
    }
    throw err;
  }
}
