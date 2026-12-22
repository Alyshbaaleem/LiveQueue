import { apiRequest } from '../api/client';
import {
  clearStoredPublicTicket,
  getStoredPublicTicket,
} from './storage';

const ACTIVE_TICKET_STATUSES = new Set(['waiting', 'serving']);

/**
 * Checks whether a stored public ticket token for `slug` is still active (`waiting` or `serving`).
 * - Active: returns `{ action: 'redirect', to: '/t/<slug>' }`
 * - Terminal or invalid (`401`/`404`): clears storage and returns `{ action: 'show_form' }`
 */
export async function resolveExistingPublicTicket({
  slug,
  request = apiRequest,
  storage = { getStoredPublicTicket, clearStoredPublicTicket },
} = {}) {
  if (!slug) {
    return { action: 'show_form' };
  }

  const stored = storage.getStoredPublicTicket(slug);
  if (!stored?.publicToken) {
    return { action: 'show_form' };
  }

  try {
    const data = await request(
      `/api/public/businesses/${encodeURIComponent(slug)}/ticket`,
      {
        auth: false,
        headers: {
          'X-Ticket-Token': stored.publicToken,
        },
      },
    );

    const status = data?.ticket?.status;
    if (ACTIVE_TICKET_STATUSES.has(status)) {
      return {
        action: 'redirect',
        to: `/t/${encodeURIComponent(slug)}`,
      };
    }

    storage.clearStoredPublicTicket(slug);
    return { action: 'show_form' };
  } catch (err) {
    if (err?.status === 401 || err?.status === 404) {
      storage.clearStoredPublicTicket(slug);
    }
    return { action: 'show_form' };
  }
}
