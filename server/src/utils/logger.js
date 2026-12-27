import crypto from 'node:crypto';

const MAX_MESSAGE = 600;

/** Takes out anything that may be private: passwords in addresses, tokens, keys and emails. */
export function redact(text) {
  return String(text ?? '')
    .replace(/\b([a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1[hidden]@')
    .replace(/\bBearer\s+\S+/gi, 'Bearer [hidden]')
    .replace(/[^\s@"'`<>()[\]]+@[^\s@"'`<>()[\]]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\beyJ[\w-]+(?:\.[\w-]+)*/g, '[hidden]')
    .replace(/\b(?![0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b)[\w-]{32,}/gi, '[hidden]');
}

/** Prisma prints the query's values in its messages, so only the first and last lines are kept. */
function describeError(err) {
  const raw = String(err?.message || err?.error?.description || err || 'Unknown error').trim();
  if (!String(err?.name || '').startsWith('PrismaClient')) return redact(raw).slice(0, MAX_MESSAGE);
  const lines = raw.split('\n').map((line) => line.trim()).filter(Boolean);
  const call = raw.match(/Invalid `[^`]+` invocation/)?.[0];
  const reason = (lines[lines.length - 1] || '').replace(/"[^"]*"/g, '"…"');
  return redact([call, reason].filter(Boolean).join(': ')).slice(0, MAX_MESSAGE);
}

/** The code lines of a stack trace. Its first lines repeat the message, which may hold values. */
function stackLines(err) {
  return String(err?.stack || '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .slice(0, 12)
    .join('\n');
}

/** Short code printed in the log and shown on screen, so staff can report the exact error. */
export function createErrorReference() {
  return crypto.randomBytes(4).toString('hex').toUpperCase();
}

/**
 * Logs an unexpected error. For a request only its method, path, user id and cafe id are written:
 * never the body, the headers or the query string.
 */
export function logError(area, err, { reference, req, statusCode } = {}) {
  const facts = [
    reference && `ref=${reference}`,
    statusCode && `status=${statusCode}`,
    req && `${req.method} ${redact(String(req.originalUrl || '').split('?')[0])}`,
    req?.auth?.userId && `user=${req.auth.userId}`,
    req?.cafeId && `cafe=${req.cafeId}`,
    err?.code && `code=${redact(err.code)}`,
  ].filter(Boolean);
  const stack = stackLines(err);
  console.error(
    `[error] ${area} ${facts.join(' ')} ${err?.name || 'Error'}: ${describeError(err)}${stack ? `\n${stack}` : ''}`
  );
}
