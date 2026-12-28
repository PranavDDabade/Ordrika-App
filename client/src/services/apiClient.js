import { checkConnection, reportReached, setHealthUrl } from '../utils/connection.js';

const DEFAULT_API_BASE_URL = 'http://localhost:5000/api';

function normalizeBaseUrl(rawUrl, fallbackHost) {
  if (typeof rawUrl === 'string' && rawUrl.trim()) {
    const trimmed = rawUrl.trim().replace(/\/+$/, '');
    return /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  }
  if (typeof fallbackHost === 'string' && fallbackHost.trim()) {
    const host = fallbackHost.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    return `https://${host}/api`;
  }
  return DEFAULT_API_BASE_URL;
}

export const API_BASE_URL = normalizeBaseUrl(
  import.meta.env?.VITE_API_BASE_URL,
  import.meta.env?.VITE_API_HOST
);

setHealthUrl(`${API_BASE_URL}/health`);

// Give up waiting after this. The server may still have done what was asked, so nothing that
// changes data is ever sent again by itself.
const REQUEST_TIMEOUT_MS = 20000;
const UPLOAD_TIMEOUT_MS = 60000;

/** Origin of the API server (API_BASE_URL without the trailing /api). */
export const API_ORIGIN = API_BASE_URL.replace(/\/api$/, '');

/** Turns a server path such as /api/assets/<id> into an absolute URL. */
export function resolveServerAssetUrl(path) {
  if (!path || typeof path !== 'string') return '';
  if (/^https?:\/\//i.test(path) || path.startsWith('data:') || path.startsWith('blob:')) return path;
  return path.startsWith('/api/') ? `${API_ORIGIN}${path}` : path;
}

export class ApiError extends Error {
  constructor(message, { status = 0, data = null, isNetworkError = false } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
    this.isNetworkError = isNetworkError;
  }
}

let tokenProvider = () => null;
let unauthorizedHandler = null;
let subscriptionRequiredHandler = null;
let handlingUnauthorized = false;

export function configureApiAuth({ getToken, onUnauthorized, onSubscriptionRequired } = {}) {
  if (typeof getToken === 'function') {
    tokenProvider = getToken;
  }
  if (typeof onUnauthorized === 'function' || onUnauthorized === null) {
    unauthorizedHandler = onUnauthorized;
  }
  if (typeof onSubscriptionRequired === 'function' || onSubscriptionRequired === null) {
    subscriptionRequiredHandler = onSubscriptionRequired;
  }
}

function resolveUrl(path) {
  if (/^https?:\/\//i.test(path)) {
    return path;
  }
  const normalizedPath = path.startsWith('/') ? path : `/${path}`;
  return `${API_BASE_URL}${normalizedPath}`;
}

async function parseResponseBody(response) {
  const contentType = response.headers.get('content-type') || '';
  const text = await response.text();
  if (!text) {
    return null;
  }

  if (contentType.includes('application/json')) {
    try {
      return JSON.parse(text);
    } catch {
      return { message: text };
    }
  }

  try {
    return JSON.parse(text);
  } catch {
    return { message: text };
  }
}

/** Message for the person, with the server's error code when it logged an unexpected error. */
function extractErrorMessage(data, status) {
  const message = readErrorMessage(data, status);
  const reference = data?.error?.reference;
  return reference ? `${message} (error code ${reference})` : message;
}

function readErrorMessage(data, status) {
  if (data && typeof data === 'object') {
    if (typeof data.message === 'string' && data.message.trim()) {
      return data.message.trim();
    }
    if (typeof data.error?.message === 'string' && data.error.message.trim()) {
      return data.error.message.trim();
    }
  }

  if (status === 400) return 'Please check your input and try again.';
  if (status === 401) return 'Your session is invalid or has expired.';
  if (status === 403) return 'You do not have permission to perform this action.';
  if (status === 409) return 'A conflict occurred with the current resource state.';
  if (status === 429) return 'Too many requests. Please wait a moment and try again.';
  if (status >= 500) return 'Server error occurred. Please try again shortly.';
  return 'Request failed. Please try again.';
}

async function request(
  method,
  path,
  {
    body,
    headers = {},
    token,
    auth = true,
    signal,
    skipUnauthorizedHandler = false,
    timeoutMs,
  } = {}
) {
  const requestHeaders = {
    Accept: 'application/json',
    ...headers,
  };

  const isBinary = typeof Blob !== 'undefined' && body instanceof Blob;
  if (body !== undefined && !(body instanceof FormData)) {
    requestHeaders['Content-Type'] = isBinary ? body.type || 'application/octet-stream' : 'application/json';
  }

  const activeToken = token !== undefined ? token : auth ? tokenProvider() : null;
  if (auth && activeToken) {
    requestHeaders.Authorization = `Bearer ${activeToken}`;
  }

  const isUpload = isBinary || body instanceof FormData;
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (signal?.aborted) cancel();
  signal?.addEventListener('abort', cancel, { once: true });
  const timer = globalThis.setTimeout(cancel, timeoutMs ?? (isUpload ? UPLOAD_TIMEOUT_MS : REQUEST_TIMEOUT_MS));

  let response;
  let data;
  try {
    response = await fetch(resolveUrl(path), {
      method,
      headers: requestHeaders,
      body:
        body === undefined
          ? undefined
          : isUpload
            ? body
            : JSON.stringify(body),
      signal: controller.signal,
    });
    // The connection can also break while the answer is coming in
    data = await parseResponseBody(response);
  } catch (err) {
    // The caller no longer wants the answer
    if (signal?.aborted) throw err;
    checkConnection();
    throw new ApiError('Unable to reach the CafeFlow server. Check your connection and try again.', {
      status: 0,
      isNetworkError: true,
    });
  } finally {
    globalThis.clearTimeout(timer);
    signal?.removeEventListener('abort', cancel);
  }
  reportReached();

  if (!response.ok) {
    const message = extractErrorMessage(data, response.status);

    // Trigger session expiry handler only on 401 for authenticated routes (never on 403)
    const isAuthPublicRoute =
      path.startsWith('/auth/login') ||
      path.startsWith('/auth/accept-invite') ||
      path.startsWith('/auth/forgot-password') ||
      path.startsWith('/auth/reset-password') ||
      path.startsWith('/public/');

    if (
      response.status === 401 &&
      auth &&
      !skipUnauthorizedHandler &&
      !isAuthPublicRoute &&
      typeof unauthorizedHandler === 'function' &&
      !handlingUnauthorized
    ) {
      handlingUnauthorized = true;
      try {
        unauthorizedHandler(message);
      } finally {
        globalThis.setTimeout(() => {
          handlingUnauthorized = false;
        }, 0);
      }
    }

    // The trial or subscription ended while a cafe screen was open
    if (response.status === 402 && data?.error?.code === 'SUBSCRIPTION_REQUIRED') {
      subscriptionRequiredHandler?.();
    }

    throw new ApiError(message, {
      status: response.status,
      data,
    });
  }

  return data;
}

export const apiClient = {
  get: (path, options) => request('GET', path, options),
  post: (path, body, options) => request('POST', path, { ...options, body }),
  patch: (path, body, options) => request('PATCH', path, { ...options, body }),
  delete: (path, options) => request('DELETE', path, options),
};
