import express, { Router } from 'express';
import { createRazorpayWebhookHandler } from '../controllers/razorpayWebhookController.js';

export function createRazorpayWebhookRoutes({ razorpayGateway = null, razorpayConfig = {} } = {}) {
  const router = Router();

  router.post(
    '/',
    express.raw({ type: 'application/json', limit: '1mb' }),
    createRazorpayWebhookHandler({ razorpayGateway, razorpayConfig })
  );

  return router;
}

export default createRazorpayWebhookRoutes();
