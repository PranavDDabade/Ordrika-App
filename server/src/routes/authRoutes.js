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
} from '../controllers/authController.js';
import { protect } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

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
  keyGenerator: (req) =>
    `forgot:${typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase().slice(0, 254) : ''}`,
  message: 'Too many password reset requests for this email. Please try again later.',
});
// Reset attempts: a 256-bit token can't be guessed, this only stops noisy clients
const resetLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 30,
  message: 'Too many attempts. Please wait a few minutes and try again.',
});

router.post('/register', registerLimiter, registerCafeOwner);
router.post('/forgot-password', forgotIpLimiter, forgotEmailLimiter, forgotPassword);
router.post('/reset-password/verify', resetLimiter, verifyResetToken);
router.post('/reset-password', resetLimiter, resetPasswordHandler);
router.post('/login', login);
router.post('/accept-invite', acceptInvite);
router.get('/me', protect, getMe);
router.post('/logout', protect, logout);

export default router;
