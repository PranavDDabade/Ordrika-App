import express, { Router } from 'express';
import { createRazorpayWebhookHandler } from '../controllers/razorpayWebhookController.js';

export function createRazorpayWebhookRoutes({ razorpayConfig = {} } = {}) {
  const router = Router();

  router.post(
    '/',
    express.raw({ type: 'application/json', limit: '1mb' }),
    createRazorpayWebhookHandler({ razorpayConfig })
  );

  return router;
}

export default createRazorpayWebhookRoutes();
