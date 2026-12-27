const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidId(value) {
  return typeof value === 'string' && UUID_PATTERN.test(value.trim());
}

export function normalizeId(value, label = 'ID', statusCode = 400) {
  const str = String(value || '').trim();
  if (!UUID_PATTERN.test(str)) {
    const err = new Error(`Invalid ${label}.`);
    err.statusCode = statusCode;
    throw err;
  }
  return str.toLowerCase();
}
