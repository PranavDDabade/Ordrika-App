import { AsyncLocalStorage } from 'node:async_hooks';
import { Cafe } from '../models/Cafe.js';

// Services read the cafe's name, slug and timezone on almost every staff request. The signed-in
// request already loaded that cafe (see authVerificationService), so it is kept for the rest of
// that one request and services do not ask the database a second time. Nothing outlives the
// request, so a changed setting is seen by the very next request.
const requestCafe = new AsyncLocalStorage();

/** Runs `next` with the cafe this request already loaded. */
export function runWithRequestCafe(cafe, next) {
  if (!cafe?._id) return next();
  return requestCafe.run(
    { _id: cafe._id, name: cafe.name, slug: cafe.slug, timezone: cafe.timezone },
    next
  );
}

/** { _id, name, slug, timezone } of a cafe, or null when it does not exist. */
export async function getCafeBasics(cafeId) {
  const known = requestCafe.getStore();
  if (known && String(known._id) === String(cafeId)) return known;
  return Cafe.findById(cafeId).select('name slug timezone').lean();
}
