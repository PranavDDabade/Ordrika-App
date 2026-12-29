// Import before anything that loads config/db.js. dotenv keeps values that are already set.
process.env.NODE_ENV = 'test';
// Off by default; the WhatsApp tests check both states
process.env.WHATSAPP_MESSAGES = 'on';
