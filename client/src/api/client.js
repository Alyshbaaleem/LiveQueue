import { clearStoredToken, getStoredToken } from '../utils/storage';

const rawBaseUrl = import.meta.env?.VITE_API_URL || 'http://127.0.0.1:5000';
export const API_BASE_URL = rawBaseUrl.replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(message, { status = 500, code = 'UNKNOWN_ERROR', details = [] } = {}) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = Array.isArray(details) ? details : [];
  }
}

let unauthorizedHandler = null;

export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = typeof handler === 'function' ? handler : null;
}

export async function apiRequest(
  path,
  { method = 'GET', body, token, auth = true, headers: extraHeaders, signal } = {},
) {
  const headers = {
    Accept: 'application/json',
    ...extraHeaders,
  };

  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const activeToken = token ?? (auth ? getStoredToken() : null);
  if (auth && activeToken) {
    headers.Authorization = `Bearer ${activeToken}`;
  }

  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal,
    });
  } catch (err) {
    if (err?.name === 'AbortError') {
      throw err;
    }
    throw new ApiError('Network request failed', {
      status: 0,
      code: 'NETWORK_ERROR',
    });
  }

  let payload = null;
  const contentType = response.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    try {
      payload = await response.json();
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const errObj = payload?.error;
    const code =
      typeof errObj?.code === 'string' && errObj.code
        ? errObj.code
        : 'HTTP_ERROR';
    const message =
      typeof errObj?.message === 'string' && errObj.message
        ? errObj.message
        : `Request failed with status ${response.status}`;
    const details = Array.isArray(errObj?.details) ? errObj.details : [];

    if (response.status === 401 && auth) {
      clearStoredToken();
      if (unauthorizedHandler) {
        unauthorizedHandler();
      } else if (
        typeof window !== 'undefined' &&
        window.location.pathname !== '/login'
      ) {
        window.location.assign('/login');
      }
    }

    throw new ApiError(message, {
      status: response.status,
      code,
      details,
    });
  }

  return payload;
}
