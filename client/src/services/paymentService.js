import { apiClient } from './apiClient.js';

const RAZORPAY_SCRIPT_URL = 'https://checkout.razorpay.com/v1/checkout.js';
let scriptLoadPromise = null;

function normalizeSlug(cafeSlug) {
  return encodeURIComponent(String(cafeSlug || '').trim().toLowerCase());
}

/**
 * Dynamically loads the official Razorpay Checkout script once.
 */
export function loadRazorpayCheckoutScript() {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Razorpay Checkout is only available in a browser.'));
  }

  if (window.Razorpay) {
    return Promise.resolve(window.Razorpay);
  }

  if (scriptLoadPromise) {
    return scriptLoadPromise;
  }

  scriptLoadPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector(`script[src="${RAZORPAY_SCRIPT_URL}"]`);
    if (existing) {
      existing.addEventListener('load', () => resolve(window.Razorpay), { once: true });
      existing.addEventListener(
        'error',
        () => {
          scriptLoadPromise = null;
          reject(new Error('Unable to load Razorpay Checkout. Check your connection and retry.'));
        },
        { once: true }
      );
      return;
    }

    const script = document.createElement('script');
    script.src = RAZORPAY_SCRIPT_URL;
    script.async = true;
    script.onload = () => {
      if (window.Razorpay) {
        resolve(window.Razorpay);
      } else {
        scriptLoadPromise = null;
        reject(new Error('Razorpay Checkout failed to initialize.'));
      }
    };
    script.onerror = () => {
      scriptLoadPromise = null;
      reject(new Error('Unable to load Razorpay Checkout. Check your connection and retry.'));
    };
    document.body.appendChild(script);
  });

  return scriptLoadPromise;
}

/**
 * Creates (or reuses) a Razorpay order for an existing CafeFlow order.
 */
export async function createRazorpayOrder({ cafeSlug, orderNumber, trackingToken }) {
  const slug = normalizeSlug(cafeSlug);
  const num = encodeURIComponent(String(orderNumber || '').trim());
  const res = await apiClient.post(
    `/public/${slug}/orders/${num}/payment/razorpay`,
    {},
    {
      auth: true,
      token: String(trackingToken || '').trim(),
      skipUnauthorizedHandler: true,
    }
  );
  return res?.data || null;
}

/**
 * Verifies a Razorpay Checkout response signature and payment state on the backend.
 */
export async function verifyRazorpayPayment({
  cafeSlug,
  orderNumber,
  trackingToken,
  razorpay_order_id,
  razorpay_payment_id,
  razorpay_signature,
}) {
  const slug = normalizeSlug(cafeSlug);
  const num = encodeURIComponent(String(orderNumber || '').trim());
  const res = await apiClient.post(
    `/public/${slug}/orders/${num}/payment/verify`,
    {
      razorpay_order_id,
      razorpay_payment_id,
      razorpay_signature,
    },
    {
      auth: true,
      token: String(trackingToken || '').trim(),
      skipUnauthorizedHandler: true,
    }
  );
  return {
    alreadyVerified: Boolean(res?.alreadyVerified),
    data: res?.data || null,
  };
}

/** The cafe's brand colour from the page theme, so the payment window matches it. */
function currentThemeColor() {
  try {
    const rgb = getComputedStyle(document.documentElement).getPropertyValue('--c-primary').trim();
    const parts = rgb.split(/\s+/).map(Number);
    if (parts.length === 3 && parts.every((n) => Number.isFinite(n))) {
      return `#${parts.map((n) => n.toString(16).padStart(2, '0')).join('')}`;
    }
  } catch {
    /* fall through */
  }
  return '#173F35';
}

/**
 * Opens the Razorpay Checkout modal using backend-provided order details.
 */
export async function openRazorpayCheckout({
  keyId,
  razorpayOrderId,
  amount,
  currency,
  cafeName,
  orderNumber,
  description,
  prefill = {},
}) {
  const RazorpayCtor = await loadRazorpayCheckoutScript();

  return new Promise((resolve, reject) => {
    let settled = false;
    let lastFailure = null;

    const rzp = new RazorpayCtor({
      key: keyId,
      amount,
      currency: currency || 'INR',
      name: cafeName || 'CafeFlow',
      description: description || `Order #${orderNumber}`,
      order_id: razorpayOrderId,
      prefill: {
        ...(prefill.name ? { name: prefill.name } : {}),
        ...(prefill.email ? { email: prefill.email } : {}),
      },
      theme: {
        color: currentThemeColor(),
      },
      handler(response) {
        if (settled) return;
        settled = true;
        resolve(response);
      },
      modal: {
        ondismiss() {
          if (settled) return;
          settled = true;
          const err = new Error(
            lastFailure?.description || 'Payment checkout was cancelled before completion.'
          );
          err.code = lastFailure ? 'PAYMENT_FAILED' : 'MODAL_DISMISSED';
          reject(err);
        },
      },
    });

    rzp.on('payment.failed', (failure) => {
      // The window stays open and the customer can try another method in it, so only remember
      // the reason. The result is decided by the success handler or by closing the window.
      lastFailure = failure?.error || {};
    });

    rzp.open();
  });
}
