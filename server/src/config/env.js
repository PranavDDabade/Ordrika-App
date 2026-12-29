import dotenv from 'dotenv';

dotenv.config();

const VALID_ENVS = ['development', 'test', 'production'];
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** True when an address points to this computer. */
export function isLocalAddress(address) {
  try {
    return LOCAL_HOSTS.includes(new URL(address).hostname);
  } catch {
    return false;
  }
}

/** On the live server a wrong site address would block every guest, or put dead links in emails. */
function assertLiveAddress(name, address) {
  let url;
  try {
    url = new URL(address);
  } catch {
    url = null;
  }
  if (url?.protocol !== 'https:' || isLocalAddress(address) || url.origin !== address) {
    throw new Error(
      `Invalid ${name} for the live server. Use the address of the guest app, e.g. https://app.yourcafe.com, without a path.`
    );
  }
}

export function validateEnv() {
  const nodeEnv = process.env.NODE_ENV || 'development';
  if (!VALID_ENVS.includes(nodeEnv)) {
    throw new Error(
      `Invalid NODE_ENV "${nodeEnv}". Expected one of: ${VALID_ENVS.join(', ')}`
    );
  }

  const rawPort = process.env.PORT || '5000';
  const port = Number(rawPort);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error(`Invalid PORT "${rawPort}". Must be an integer between 1 and 65535.`);
  }

  const databaseUrl = (process.env.DATABASE_URL || '').trim();
  if (!databaseUrl) {
    throw new Error(
      'Missing required environment variable DATABASE_URL. Copy server/.env.example to server/.env and configure DATABASE_URL.'
    );
  }
  if (!databaseUrl.startsWith('postgresql://') && !databaseUrl.startsWith('postgres://')) {
    throw new Error(
      'Invalid DATABASE_URL format. Expected a postgresql:// or postgres:// connection string.'
    );
  }

  const rawCorsOrigin = process.env.CORS_ORIGIN || 'http://localhost:5173,http://localhost:5174';
  const corsOrigins = rawCorsOrigin
    .split(',')
    .map((origin) => origin.trim().replace(/\/+$/, ''))
    .filter(Boolean);

  if (nodeEnv === 'production') {
    if (!process.env.CORS_ORIGIN?.trim()) {
      throw new Error('CORS_ORIGIN is required on the live server: the address of the guest app.');
    }
    corsOrigins.forEach((origin) => assertLiveAddress('CORS_ORIGIN', origin));
  }

  const jwtSecret = (process.env.JWT_SECRET || '').trim();
  if (!jwtSecret) {
    throw new Error(
      'Missing required environment variable JWT_SECRET. Configure a strong JWT_SECRET in server/.env.'
    );
  }
  if (jwtSecret.length < 32) {
    throw new Error('JWT_SECRET must be at least 32 characters long.');
  }
  if (nodeEnv === 'production' && jwtSecret.startsWith('replace-with')) {
    throw new Error('JWT_SECRET still has the example value. Set a random one.');
  }

  const jwtExpiresIn = (process.env.JWT_EXPIRES_IN || '7d').trim();
  if (!/^\d+(ms|s|m|h|d|w|y)?$/i.test(jwtExpiresIn)) {
    throw new Error(
      `Invalid JWT_EXPIRES_IN "${jwtExpiresIn}". Expected e.g. "15m", "12h", "7d", or seconds.`
    );
  }

  const tokenEncryptionKey = (process.env.TOKEN_ENCRYPTION_KEY || '').trim();
  if (!tokenEncryptionKey) {
    throw new Error(
      'Missing required environment variable TOKEN_ENCRYPTION_KEY. Configure a 64-character hex key (32 bytes) in server/.env.'
    );
  }
  if (!/^[0-9a-fA-F]{64}$/.test(tokenEncryptionKey)) {
    throw new Error(
      'Invalid TOKEN_ENCRYPTION_KEY format. Expected a 64-character hexadecimal string (32 bytes for AES-256-GCM).'
    );
  }

  const razorpayKeyId = (process.env.RAZORPAY_KEY_ID || '').trim();
  const razorpayKeySecret = (process.env.RAZORPAY_KEY_SECRET || '').trim();
  const razorpayWebhookSecret = (process.env.RAZORPAY_WEBHOOK_SECRET || '').trim();
  const razorpayCurrency = (process.env.RAZORPAY_CURRENCY || 'INR').trim().toUpperCase();

  if (!/^[A-Z]{3}$/.test(razorpayCurrency)) {
    throw new Error(
      `Invalid RAZORPAY_CURRENCY "${razorpayCurrency}". Expected a 3-letter ISO currency code such as "INR".`
    );
  }

  const unpaidOrderTtlMinutes = Number(process.env.UNPAID_ORDER_TTL_MINUTES || '20');
  if (
    !Number.isInteger(unpaidOrderTtlMinutes) ||
    unpaidOrderTtlMinutes < 5 ||
    unpaidOrderTtlMinutes > 720
  ) {
    throw new Error('Invalid UNPAID_ORDER_TTL_MINUTES. Must be a whole number from 5 to 720.');
  }

  const inviteLifetimeMinutes = Number(process.env.INVITE_LIFETIME_MINUTES || '120');
  if (
    !Number.isInteger(inviteLifetimeMinutes) ||
    inviteLifetimeMinutes < 5 ||
    inviteLifetimeMinutes > 720
  ) {
    throw new Error('Invalid INVITE_LIFETIME_MINUTES. Must be a whole number from 5 to 720.');
  }

  // Guests paying through the Razorpay checkout. Off unless switched on; cash, card at the counter,
  // the cafe's own UPI ID and Ordrika subscriptions never depend on it.
  const guestOnlinePayments = (process.env.GUEST_ONLINE_PAYMENTS || 'off').trim().toLowerCase();
  if (!['on', 'off'].includes(guestOnlinePayments)) {
    throw new Error('Invalid GUEST_ONLINE_PAYMENTS. Use "on" or "off".');
  }

  // Cafes' own WhatsApp numbers; "off" shows WhatsApp as coming soon and sends nothing through it
  const whatsappMessages = (process.env.WHATSAPP_MESSAGES || 'off').trim().toLowerCase();
  if (!['on', 'off'].includes(whatsappMessages)) {
    throw new Error('Invalid WHATSAPP_MESSAGES. Use "on" or "off".');
  }

  const isPlaceholder = (val) => !val || val.includes('replace_with_your');
  const razorpayConfigured = !isPlaceholder(razorpayKeyId) && !isPlaceholder(razorpayKeySecret);
  const razorpayWebhookConfigured = !isPlaceholder(razorpayWebhookSecret);

  // Optional: WhatsApp / SMS order updates and loyalty codes via Twilio
  const twilioAccountSid = (process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioAuthToken = (process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioSmsFrom = (process.env.TWILIO_SMS_FROM || '').trim();
  const twilioWhatsappFrom = (process.env.TWILIO_WHATSAPP_FROM || '').trim();
  const twilioConfigured = !isPlaceholder(twilioAccountSid) && !isPlaceholder(twilioAuthToken);

  // Optional: emails (password reset, staff invites, welcome) through Resend (resend.com)
  const resendApiKey = (process.env.RESEND_API_KEY || '').trim();
  const emailFrom = (process.env.EMAIL_FROM || '').trim();
  const emailReplyTo = (process.env.EMAIL_REPLY_TO || '').trim();
  const resendConfigured = !isPlaceholder(resendApiKey) && resendApiKey.startsWith('re_');
  if (resendConfigured && !emailFrom) {
    throw new Error(
      'EMAIL_FROM is required when RESEND_API_KEY is set, e.g. "Ordrika <no-reply@yourdomain.com>" (the domain must be verified in Resend).'
    );
  }
  if (emailFrom && !/^(?:[^<>]*<)?[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+>?$/.test(emailFrom)) {
    throw new Error('Invalid EMAIL_FROM. Use "Name <address@domain>" or a plain address.');
  }

  // Public URL of the customer app, used in links inside WhatsApp/SMS messages
  const publicAppUrl = (process.env.PUBLIC_APP_URL || corsOrigins[0] || '').trim().replace(/\/+$/, '');

  if (nodeEnv === 'production') assertLiveAddress('PUBLIC_APP_URL', publicAppUrl);

  return {
    nodeEnv,
    port,
    databaseUrl,
    corsOrigins,
    jwtSecret,
    jwtExpiresIn,
    tokenEncryptionKey,
    razorpayKeyId: isPlaceholder(razorpayKeyId) ? '' : razorpayKeyId,
    razorpayKeySecret: isPlaceholder(razorpayKeySecret) ? '' : razorpayKeySecret,
    razorpayWebhookSecret: isPlaceholder(razorpayWebhookSecret) ? '' : razorpayWebhookSecret,
    razorpayCurrency,
    unpaidOrderTtlMinutes,
    inviteLifetimeMinutes,
    guestOnlinePayments: guestOnlinePayments === 'on',
    whatsappMessages: whatsappMessages === 'on',
    razorpayConfigured,
    razorpayWebhookConfigured,
    twilioAccountSid: twilioConfigured ? twilioAccountSid : '',
    twilioAuthToken: twilioConfigured ? twilioAuthToken : '',
    twilioSmsFrom,
    twilioWhatsappFrom,
    twilioConfigured,
    publicAppUrl,
    resendApiKey: resendConfigured ? resendApiKey : '',
    emailFrom,
    emailReplyTo,
    resendConfigured,
  };
}

let cachedEnv = null;

export function getEnv() {
  if (!cachedEnv) {
    cachedEnv = validateEnv();
  }
  return cachedEnv;
}
