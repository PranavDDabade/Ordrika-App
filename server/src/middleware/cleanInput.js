const MAX_DEPTH = 20;

const hasNull = (value, depth = 0) => {
  if (typeof value === 'string') return value.includes('\0');
  if (!value || typeof value !== 'object') return false;
  if (depth > MAX_DEPTH) return true;
  return Object.entries(value).some(([key, entry]) => key.includes('\0') || hasNull(entry, depth + 1));
};

/** PostgreSQL can't store the null character, and no real form sends it: refuse it at the door. */
export function rejectNullCharacters(req, _res, next) {
  if (/%00/i.test(req.originalUrl) || hasNull(req.query) || hasNull(req.body)) {
    const err = new Error('The request contains a character that is not allowed.');
    err.statusCode = 400;
    return next(err);
  }
  return next();
}
