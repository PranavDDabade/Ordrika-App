import {
  extractBearerToken,
  verifyAuthenticatedAccessToken,
} from '../services/authVerificationService.js';
import { runWithRequestCafe } from '../utils/cafeBasics.js';

/**
 * Verifies the Bearer JWT, confirms an active non-revoked session in PostgreSQL,
 * enforces account & cafe status, and attaches trusted user & tenant context to req.
 */
export async function protect(req, _res, next) {
  try {
    const token = extractBearerToken(req.headers.authorization);
    const verified = await verifyAuthenticatedAccessToken(token);

    req.user = verified.user;
    req.cafe = verified.cafe;
    req.cafeId = verified.cafeId;
    req.auth = verified.auth;
    req.prefetchedSubscription = verified.subscription;

    return runWithRequestCafe(verified.cafe, next);
  } catch (err) {
    return next(err);
  }
}
