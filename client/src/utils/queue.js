/**
 * Applies a `ticket:created` socket event to the current ticket list.
 * Avoids overwriting an existing ticket that may already have newer state.
 */
export function applyTicketCreated(tickets, incomingTicket, lastServerTimeById) {
  if (!incomingTicket || !incomingTicket.id) {
    return tickets;
  }

  const alreadyExists = tickets.some((t) => t.id === incomingTicket.id);
  if (alreadyExists || lastServerTimeById?.has(incomingTicket.id)) {
    return tickets;
  }

  return [...tickets, incomingTicket];
}

/**
 * Applies a `ticket:updated` socket event to the current ticket list.
 * Ignores events whose serverTime is strictly older than the last applied update
 * for that ticket. Preserves REST-only fields (such as customerPhone) on merge.
 */
export function applyTicketUpdated(
  tickets,
  incomingTicket,
  serverTime,
  lastServerTimeById,
) {
  if (!incomingTicket || !incomingTicket.id) {
    return tickets;
  }

  const parsedTime = serverTime ? Date.parse(serverTime) : Number.NaN;
  if (Number.isFinite(parsedTime) && lastServerTimeById) {
    const previousTime = lastServerTimeById.get(incomingTicket.id);
    if (previousTime !== undefined && parsedTime < previousTime) {
      return tickets;
    }
    lastServerTimeById.set(incomingTicket.id, parsedTime);
  }

  const existingIndex = tickets.findIndex((t) => t.id === incomingTicket.id);
  if (existingIndex === -1) {
    return [...tickets, incomingTicket];
  }

  const next = [...tickets];
  next[existingIndex] = {
    ...tickets[existingIndex],
    ...incomingTicket,
  };
  return next;
}

/**
 * Upserts a ticket returned by a staff REST endpoint into local state.
 */
export function upsertTicketFromRest(tickets, restTicket) {
  if (!restTicket || !restTicket.id) {
    return tickets;
  }

  const existingIndex = tickets.findIndex((t) => t.id === restTicket.id);
  if (existingIndex === -1) {
    return [...tickets, restTicket];
  }

  const next = [...tickets];
  next[existingIndex] = {
    ...tickets[existingIndex],
    ...restTicket,
  };
  return next;
}

const FINISHED_STATUSES = new Set(['completed', 'cancelled', 'no_show']);

/**
 * Splits tickets into serving, waiting (ordered by tokenNumber), and finished.
 */
export function partitionQueueTickets(tickets) {
  const serving = [];
  const waiting = [];
  const finished = [];

  for (const ticket of tickets) {
    if (ticket.status === 'serving') {
      serving.push(ticket);
    } else if (ticket.status === 'waiting') {
      waiting.push(ticket);
    } else if (FINISHED_STATUSES.has(ticket.status)) {
      finished.push(ticket);
    }
  }

  serving.sort((a, b) => a.tokenNumber - b.tokenNumber);
  waiting.sort((a, b) => a.tokenNumber - b.tokenNumber);
  finished.sort((a, b) => b.tokenNumber - a.tokenNumber);

  return { serving, waiting, finished };
}
