import { Router } from 'express';
import {
  login,
  getMe,
  logout,
  acceptInvite,
  registerCafeOwner,
  forgotPassword,
  verifyResetToken,
  resetPasswordHandler,
  getPendingPolicies,
  postAcceptedPolicies,
} from '../controllers/authController.js';
import { protect } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const requestEmail = (req) =>
  typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : '';
const loginKey = (ip, email) => `login:${ip}:${email}`;
const isWrongPassword = (res) => res.statusCode === 401;

const registerLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many signup attempts. Please wait a few minutes before trying again.',
});

// Forgot password: per network address, and per email so one inbox can't be flooded from many
const forgotIpLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many password reset requests. Please wait a few minutes and try again.',
});
const forgotEmailLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000,
  max: 5,
  keyGenerator: (req) => `forgot:${requestEmail(req)}`,
  message: 'Too many password reset requests for this email. Please try again later.',
});
// Reset attempts: a 256-bit token can't be guessed, this only stops noisy clients
const resetLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many attempts. Please wait a few minutes and try again.',
});

const inviteLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many attempts. Please wait a few minutes and try again.',
});

export function createAuthRoutes(rateLimitOverrides = {}) {
  const router = Router();

  // Wrong passwords only. A cafe's staff share one network, so the network's own limit is higher
  // and correct sign-ins never use it up. The email limit also includes the network, so a
  // stranger can't lock an owner out of their account.
  const loginIpLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 60,
    countWhen: isWrongPassword,
    message: 'Too many wrong passwords from this network. Please wait 15 minutes and try again.',
    ...(rateLimitOverrides.loginNetwork || {}),
  });
  const loginEmailLimiter = createRateLimiter({
    windowMs: 15 * 60 * 1000,
    max: 8,
    keyGenerator: (req) => loginKey(req.ip, requestEmail(req)),
    countWhen: isWrongPassword,
    message:
      'Too many wrong passwords for this email. Please wait 15 minutes, or reset your password.',
    ...(rateLimitOverrides.loginEmail || {}),
  });
  // A new password from the email link ends the pause for the person who just set it
  const resumeLoginAfterReset = (req, res, next) => {
    res.locals.onPasswordReset = (email) =>
      loginEmailLimiter.clear(loginKey(req.ip, String(email).toLowerCase()));
    next();
  };

  router.post('/register', registerLimiter, registerCafeOwner);
  router.post('/forgot-password', forgotIpLimiter, forgotEmailLimiter, forgotPassword);
  router.post('/reset-password/verify', resetLimiter, verifyResetToken);
  router.post('/reset-password', resetLimiter, resumeLoginAfterReset, resetPasswordHandler);
  router.post('/login', loginIpLimiter, loginEmailLimiter, login);
  router.post('/accept-invite', inviteLimiter, acceptInvite);
  router.get('/me', protect, getMe);
  router.post('/logout', protect, logout);
  router.get('/policies', protect, getPendingPolicies);
  router.post('/policies', protect, postAcceptedPolicies);

  return router;
}
