const TOKEN_KEY = 'queueflow_staff_token';
const PUBLIC_TICKET_PREFIX = 'queueflow_public_ticket:';
const memoryStorage = new Map();

function readFromLocalStorage(key) {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage.getItem(key);
    }
  } catch {
    // Fallback to in-memory storage when localStorage is blocked or unavailable.
  }
  return memoryStorage.has(key) ? memoryStorage.get(key) : null;
}

function writeToLocalStorage(key, value) {
  memoryStorage.set(key, value);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(key, value);
    }
  } catch {
    // In-memory fallback already updated.
  }
}

function removeFromLocalStorage(key) {
  memoryStorage.delete(key);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // In-memory fallback already cleared.
  }
}

export function getStoredToken() {
  return readFromLocalStorage(TOKEN_KEY);
}

export function setStoredToken(token) {
  if (!token) {
    removeFromLocalStorage(TOKEN_KEY);
    return;
  }
  writeToLocalStorage(TOKEN_KEY, token);
}

export function clearStoredToken() {
  removeFromLocalStorage(TOKEN_KEY);
}

function getPublicTicketKey(slug) {
  return `${PUBLIC_TICKET_PREFIX}${slug}`;
}

export function savePublicTicket({ slug, publicToken }) {
  if (!slug || !publicToken) {
    return;
  }
  writeToLocalStorage(
    getPublicTicketKey(slug),
    JSON.stringify({ slug, publicToken }),
  );
}

export function getStoredPublicTicket(slug) {
  if (!slug) {
    return null;
  }
  const raw = readFromLocalStorage(getPublicTicketKey(slug));
  if (!raw) {
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (
      parsed &&
      parsed.slug === slug &&
      typeof parsed.publicToken === 'string' &&
      parsed.publicToken
    ) {
      return parsed;
    }
  } catch {
    // Ignore malformed stored value.
  }
  return null;
}

export function clearStoredPublicTicket(slug) {
  if (!slug) {
    return;
  }
  removeFromLocalStorage(getPublicTicketKey(slug));
}
