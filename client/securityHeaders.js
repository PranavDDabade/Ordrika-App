/**
 * The headers of the guest and staff app. No other site may put it in a frame, and scripts come only
 * from the app itself and from Razorpay's checkout. render.yaml sends the same list on the live site
 * (a test keeps them equal); `vite preview` uses this one, plus the local API address.
 */
export const SECURITY_HEADERS = Object.freeze({
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://*.razorpay.com; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' data: https://fonts.gstatic.com; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; frame-src 'self' https://*.razorpay.com; object-src 'none'; base-uri 'self'; form-action 'self' https://*.razorpay.com; frame-ancestors 'none'",
  'X-Frame-Options':
    "DENY",
  'X-Content-Type-Options':
    "nosniff",
  'Referrer-Policy':
    "strict-origin-when-cross-origin",
  'Strict-Transport-Security':
    "max-age=31536000",
  'Permissions-Policy':
    "camera=(), microphone=(), geolocation=()",
});

/** The API runs on http://localhost while developing. HSTS would force it to https. */
export function previewHeaders() {
  const { 'Strict-Transport-Security': _https, ...headers } = SECURITY_HEADERS;
  return {
    ...headers,
    'Content-Security-Policy': headers['Content-Security-Policy']
      .replace('connect-src', 'connect-src http://localhost:* ws://localhost:*')
      .replace('img-src', 'img-src http://localhost:*'),
  };
}
