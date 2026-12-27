/**
 * Lightweight fixed-window in-memory rate limiter middleware.
 * Supports configurable windowMs, max requests, custom keyGenerator, and cleanup.
 *
 * With `countWhen(res)`, only requests whose response matches count, e.g. wrong passwords. Each
 * request is counted when it arrives and taken off again when it turns out not to match, so many
 * attempts sent at the same moment can't slip past the limit.
 *
 * The middleware has a `clear(key)` method that forgets the count of one key.
 */
export function createRateLimiter({
  windowMs = 60 * 1000,
  max = 60,
  keyGenerator,
  countWhen,
  message = 'Too many requests. Please wait a moment and try again.',
} = {}) {
  const hits = new Map();

  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of hits.entries()) {
      if (entry.resetAt <= now) {
        hits.delete(key);
      }
    }
  }, Math.max(windowMs, 30 * 1000));
  if (typeof cleanupTimer.unref === 'function') {
    cleanupTimer.unref();
  }

  function rateLimitMiddleware(req, res, next) {
    const now = Date.now();
    const rawKey =
      typeof keyGenerator === 'function'
        ? keyGenerator(req)
        : `${req.ip || req.socket?.remoteAddress || 'unknown'}:${req.baseUrl}`;

    let entry = hits.get(rawKey);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + windowMs };
      hits.set(rawKey, entry);
    }

    entry.count += 1;

    const remaining = Math.max(0, max - entry.count);
    const retryAfterSeconds = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));

    res.setHeader('X-RateLimit-Limit', String(max));
    res.setHeader('X-RateLimit-Remaining', String(remaining));
    res.setHeader('X-RateLimit-Reset', String(Math.ceil(entry.resetAt / 1000)));

    if (entry.count > max) {
      res.setHeader('Retry-After', String(retryAfterSeconds));
      return res.status(429).json({
        ok: false,
        error: {
          message,
          statusCode: 429,
          retryAfterSeconds,
        },
      });
    }

    if (typeof countWhen === 'function') {
      const counted = entry;
      res.once('finish', () => {
        if (!countWhen(res)) counted.count = Math.max(0, counted.count - 1);
      });
    }

    return next();
  }

  rateLimitMiddleware.clear = (key) => hits.delete(key);
  return rateLimitMiddleware;
}
