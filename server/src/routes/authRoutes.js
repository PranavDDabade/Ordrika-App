import { Router } from 'express';
import {
  login,
  getMe,
  logout,
  acceptInvite,
  registerCafeOwner,
} from '../controllers/authController.js';
import { protect } from '../middleware/auth.js';
import { createRateLimiter } from '../middleware/rateLimit.js';

const router = Router();

const registerLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: 'Too many signup attempts. Please wait a few minutes before trying again.',
});

router.post('/register', registerLimiter, registerCafeOwner);
router.post('/login', login);
router.post('/accept-invite', acceptInvite);
router.get('/me', protect, getMe);
router.post('/logout', protect, logout);

export default router;
