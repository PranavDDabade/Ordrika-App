import { AsyncLocalStorage } from 'node:async_hooks';
import { prisma } from '../config/db.js';
import { isValidId } from './id.js';

// Services read the cafe's name, slug and timezone on almost every staff request. The signed-in
// request already loaded that cafe (see authVerificationService), so it is kept for the rest of
// that one request and services do not ask the database a second time. Nothing outlives the
// request, so a changed setting is seen by the very next request.
const requestCafe = new AsyncLocalStorage();

/** Runs `next` with the cafe this request already loaded. */
export function runWithRequestCafe(cafe, next) {
  const id = cafe?.id || cafe?._id;
  if (!id) return next();
  return requestCafe.run(
    { id: String(id), _id: String(id), name: cafe.name, slug: cafe.slug, timezone: cafe.timezone },
    next
  );
}

/** { id, _id, name, slug, timezone } of a cafe, or null when it does not exist. */
export async function getCafeBasics(cafeId) {
  const idStr = String(cafeId || '').trim();
  const known = requestCafe.getStore();
  if (known && String(known.id) === idStr) return known;
  if (!isValidId(idStr)) return null;
  const cafe = await prisma.cafe.findUnique({
    where: { id: idStr },
    select: { id: true, name: true, slug: true, timezone: true },
  });
  return cafe ? { ...cafe, _id: cafe.id } : null;
}
