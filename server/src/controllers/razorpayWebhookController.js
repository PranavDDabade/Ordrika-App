import { processRazorpayWebhook } from '../services/paymentService.js';

/**
 * POST /api/webhooks/razorpay
 * Requires raw unmodified Buffer in req.body via express.raw().
 */
export function createRazorpayWebhookHandler({ razorpayGateway = null, razorpayConfig = {} } = {}) {
  return async function handleRazorpayWebhook(req, res, next) {
    try {
      const signature = req.headers['x-razorpay-signature'];
      const eventIdHeader = req.headers['x-razorpay-event-id'];

      const result = await processRazorpayWebhook({
        rawBodyBuffer: req.body,
        signature: typeof signature === 'string' ? signature : '',
        eventIdHeader: typeof eventIdHeader === 'string' ? eventIdHeader : '',
        razorpayGateway,
        razorpayConfig,
      });

      return res.status(200).json(result);
    } catch (err) {
      return next(err);
    }
  };
}
