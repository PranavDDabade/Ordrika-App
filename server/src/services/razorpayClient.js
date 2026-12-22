import crypto from 'node:crypto';
import Razorpay from 'razorpay';
import { getEnv } from '../config/env.js';

function createGatewayError(message, statusCode = 503) {
  const err = new Error(message);
  err.statusCode = statusCode;
  return err;
}

function constantTimeHexCompare(expectedHex, providedSignature) {
  if (!expectedHex || !providedSignature || typeof providedSignature !== 'string') {
    return false;
  }
  const normalizedProvided = providedSignature.trim();
  const expectedBuf = Buffer.from(expectedHex, 'utf8');
  const providedBuf = Buffer.from(normalizedProvided, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return false;
  }
  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

/**
 * Resolves effective Razorpay configuration without leaking secrets.
 */
export function resolveRazorpayConfig(overrides = {}) {
  const env = getEnv();
  return {
    keyId: overrides.keyId !== undefined ? overrides.keyId : env.razorpayKeyId,
    keySecret: overrides.keySecret !== undefined ? overrides.keySecret : env.razorpayKeySecret,
    webhookSecret:
      overrides.webhookSecret !== undefined ? overrides.webhookSecret : env.razorpayWebhookSecret,
    currency: (overrides.currency || env.razorpayCurrency || 'INR').toUpperCase(),
  };
}

export function verifyCheckoutSignature(
  { razorpayOrderId, razorpayPaymentId, razorpaySignature },
  overrides = {}
) {
  const { keySecret } = resolveRazorpayConfig(overrides);
  if (!keySecret) {
    throw createGatewayError('Razorpay payment gateway is not configured.', 503);
  }
  const payload = `${razorpayOrderId}|${razorpayPaymentId}`;
  const expectedHex = crypto.createHmac('sha256', keySecret).update(payload).digest('hex');
  return constantTimeHexCompare(expectedHex, razorpaySignature);
}

export function verifyWebhookSignature(rawBodyBuffer, providedSignature, overrides = {}) {
  const { webhookSecret } = resolveRazorpayConfig(overrides);
  if (!webhookSecret) {
    throw createGatewayError('Razorpay webhook secret is not configured.', 503);
  }
  if (!Buffer.isBuffer(rawBodyBuffer)) {
    return false;
  }
  const expectedHex = crypto.createHmac('sha256', webhookSecret).update(rawBodyBuffer).digest('hex');
  return constantTimeHexCompare(expectedHex, providedSignature);
}

let cachedInstanceKey = '';
let cachedSdkInstance = null;

function getDefaultSdkInstance(overrides = {}) {
  const { keyId, keySecret } = resolveRazorpayConfig(overrides);
  if (!keyId || !keySecret) {
    throw createGatewayError('Razorpay payment gateway is not configured.', 503);
  }
  const cacheKey = `${keyId}:${keySecret.length}`;
  if (!cachedSdkInstance || cachedInstanceKey !== cacheKey) {
    cachedSdkInstance = new Razorpay({
      key_id: keyId,
      key_secret: keySecret,
    });
    cachedInstanceKey = cacheKey;
  }
  return cachedSdkInstance;
}

/**
 * Reusable Razorpay gateway wrapper. Supports dependency injection via gatewayAdapter
 * for automated testing while using a single central Razorpay SDK client in runtime.
 */
export function getRazorpayGateway(gatewayAdapter = null, configOverrides = {}) {
  if (gatewayAdapter) {
    return gatewayAdapter;
  }

  return {
    async createOrder({ amount, currency, receipt, notes }) {
      const sdk = getDefaultSdkInstance(configOverrides);
      return sdk.orders.create({
        amount,
        currency,
        receipt,
        notes,
      });
    },
    async fetchPayment(paymentId) {
      const sdk = getDefaultSdkInstance(configOverrides);
      return sdk.payments.fetch(paymentId);
    },
    async fetchOrderPayments(orderId) {
      const sdk = getDefaultSdkInstance(configOverrides);
      const result = await sdk.orders.fetchPayments(orderId);
      return result?.items || [];
    },
    async capturePayment(paymentId, amount, currency) {
      const sdk = getDefaultSdkInstance(configOverrides);
      return sdk.payments.capture(paymentId, amount, currency);
    },
    async refundPayment(paymentId, { amount, notes }) {
      const sdk = getDefaultSdkInstance(configOverrides);
      return sdk.payments.refund(paymentId, { amount, speed: 'normal', notes });
    },
    async fetchRefund(paymentId, refundId) {
      const sdk = getDefaultSdkInstance(configOverrides);
      return sdk.payments.fetchRefund(paymentId, refundId);
    },
  };
}
