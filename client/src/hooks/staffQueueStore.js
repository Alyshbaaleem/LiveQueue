import { apiRequest } from '../api/client';
import { createStaffSocket } from '../sockets/staffSocket';
import { mapApiError } from '../utils/errors';
import {
  applyTicketCreated,
  applyTicketUpdated,
  replayBufferedSocketEvents,
  upsertTicketFromRest,
} from '../utils/queue';

const PAGE_LIMIT = 200;

/**
 * Queue store managing REST snapshot fetches, Socket.io updates, and staff actions.
 */
export function createStaffQueueStore({
  token,
  onUnauthorized,
  request = apiRequest,
  createSocket = createStaffSocket,
} = {}) {
  let state = {
    tickets: [],
    dateKey: null,
    initialLoading: true,
    refreshing: false,
    loadError: '',
    actionFeedback: null,
    socketStatus: 'reconnecting',
    isCallingNext: false,
    isAddingWalkIn: false,
    pendingTicketIds: new Set(),
  };

  const listeners = new Set();
  const lastServerTimeById = new Map();
  const activeFetchBuffers = new Set();
  let fetchSeq = 0;
  let dateKeyRef = null;
  let hasCompletedInitialLoad = false;

  function setState(updater) {
    state = typeof updater === 'function' ? updater(state) : { ...state, ...updater };
    for (const listener of listeners) {
      listener();
    }
  }

  function subscribe(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }

  function getSnapshot() {
    return state;
  }

  async function fetchQueue({ background = false } = {}) {
    const seq = ++fetchSeq;
    const bufferedEvents = [];
    activeFetchBuffers.add(bufferedEvents);

    if (hasCompletedInitialLoad || background) {
      setState((prev) => ({
        ...prev,
        refreshing: true,
      }));
    } else {
      setState((prev) => ({
        ...prev,
        initialLoading: true,
      }));
    }

    try {
      const firstPage = await request(
        `/api/queue/tickets?limit=${PAGE_LIMIT}&page=1`,
      );
      if (seq !== fetchSeq) return;

      let allTickets = Array.isArray(firstPage?.tickets)
        ? [...firstPage.tickets]
        : [];
      const total = Number(firstPage?.total ?? allTickets.length);
      let page = 2;

      while (allTickets.length < total) {
        const nextPage = await request(
          `/api/queue/tickets?limit=${PAGE_LIMIT}&page=${page}`,
        );
        if (seq !== fetchSeq) return;

        const pageTickets = Array.isArray(nextPage?.tickets)
          ? nextPage.tickets
          : [];
        if (pageTickets.length === 0) break;

        allTickets = [...allTickets, ...pageTickets];
        page += 1;
      }

      lastServerTimeById.clear();
      const mergedTickets = replayBufferedSocketEvents(
        allTickets,
        bufferedEvents,
        lastServerTimeById,
      );

      dateKeyRef = firstPage?.dateKey ?? null;
      hasCompletedInitialLoad = true;
      setState({
        dateKey: dateKeyRef,
        tickets: mergedTickets,
        loadError: '',
      });
    } catch (err) {
      if (seq !== fetchSeq || err?.name === 'AbortError') return;
      hasCompletedInitialLoad = true;
      setState({
        loadError: mapApiError(err, 'generic'),
      });
    } finally {
      activeFetchBuffers.delete(bufferedEvents);
      if (seq === fetchSeq) {
        setState({
          initialLoading: false,
          refreshing: false,
        });
      }
    }
  }

  function start() {
    if (!token) {
      return () => {};
    }

    fetchQueue({ background: false });

    const socket = createSocket(token);

    const handleConnect = () => {
      setState({ socketStatus: 'live' });
      fetchQueue({ background: true });
    };

    const handleDisconnect = () => {
      setState({ socketStatus: 'reconnecting' });
    };

    const handleReconnectAttempt = () => {
      setState({ socketStatus: 'reconnecting' });
    };

    const handleConnectError = (err) => {
      if (err?.message === 'UNAUTHORIZED') {
        onUnauthorized?.();
        return;
      }
      setState({ socketStatus: 'reconnecting' });
    };

    const handleTicketCreated = (payload) => {
      const incoming = payload?.ticket;
      if (!incoming) return;

      if (
        incoming.dateKey &&
        dateKeyRef &&
        incoming.dateKey !== dateKeyRef
      ) {
        fetchQueue({ background: true });
        return;
      }

      for (const buffer of activeFetchBuffers) {
        buffer.push({ type: 'created', ticket: incoming });
      }

      setState((prev) => ({
        ...prev,
        tickets: applyTicketCreated(prev.tickets, incoming, lastServerTimeById),
      }));
    };

    const handleTicketUpdated = (payload) => {
      const incoming = payload?.ticket;
      if (!incoming) return;

      if (
        incoming.dateKey &&
        dateKeyRef &&
        incoming.dateKey !== dateKeyRef
      ) {
        fetchQueue({ background: true });
        return;
      }

      for (const buffer of activeFetchBuffers) {
        buffer.push({
          type: 'updated',
          ticket: incoming,
          serverTime: payload?.serverTime,
        });
      }

      setState((prev) => ({
        ...prev,
        tickets: applyTicketUpdated(
          prev.tickets,
          incoming,
          payload?.serverTime,
          lastServerTimeById,
        ),
      }));
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('ticket:created', handleTicketCreated);
    socket.on('ticket:updated', handleTicketUpdated);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);

    socket.connect();

    return () => {
      fetchSeq += 1;
      activeFetchBuffers.clear();
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('ticket:created', handleTicketCreated);
      socket.off('ticket:updated', handleTicketUpdated);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.disconnect();
    };
  }

  async function callNext() {
    setState({ actionFeedback: null, isCallingNext: true });
    try {
      const data = await request('/api/queue/call-next', {
        method: 'POST',
      });
      if (data?.ticket) {
        setState((prev) => ({
          ...prev,
          tickets: upsertTicketFromRest(prev.tickets, data.ticket),
        }));
      }
    } catch (err) {
      if (err?.status === 404 || err?.status === 409) {
        setState({
          actionFeedback: {
            tone: 'info',
            text: mapApiError(err, 'callNext'),
          },
        });
        if (err?.status === 409) {
          await fetchQueue({ background: true });
        }
      } else {
        setState({
          actionFeedback: {
            tone: 'error',
            text: mapApiError(err, 'callNext'),
          },
        });
      }
    } finally {
      setState({ isCallingNext: false });
    }
  }

  async function updateTicketStatus(ticketId, status) {
    setState((prev) => {
      const nextPending = new Set(prev.pendingTicketIds);
      nextPending.add(ticketId);
      return { ...prev, actionFeedback: null, pendingTicketIds: nextPending };
    });

    try {
      const data = await request(`/api/queue/tickets/${ticketId}/status`, {
        method: 'PATCH',
        body: { status },
      });
      if (data?.ticket) {
        setState((prev) => ({
          ...prev,
          tickets: upsertTicketFromRest(prev.tickets, data.ticket),
        }));
      }
    } catch (err) {
      if (err?.status === 409) {
        setState({
          actionFeedback: {
            tone: 'info',
            text: mapApiError(err, 'ticketStatus'),
          },
        });
        await fetchQueue({ background: true });
      } else {
        setState({
          actionFeedback: {
            tone: 'error',
            text: mapApiError(err, 'ticketStatus'),
          },
        });
      }
    } finally {
      setState((prev) => {
        const nextPending = new Set(prev.pendingTicketIds);
        nextPending.delete(ticketId);
        return { ...prev, pendingTicketIds: nextPending };
      });
    }
  }

  async function addWalkIn({ customerName, customerPhone }) {
    setState({ actionFeedback: null, isAddingWalkIn: true });
    try {
      const body = customerPhone
        ? { customerName, customerPhone }
        : { customerName };
      const data = await request('/api/queue/tickets', {
        method: 'POST',
        body,
      });
      if (data?.ticket) {
        setState((prev) => ({
          ...prev,
          tickets: upsertTicketFromRest(prev.tickets, data.ticket),
        }));
      }
      return { ok: true };
    } catch (err) {
      if (err?.status === 409) {
        setState({
          actionFeedback: {
            tone: 'info',
            text: mapApiError(err, 'addWalkIn'),
          },
        });
        await fetchQueue({ background: true });
        return {
          ok: false,
          message:
            'Queue changed, refreshed. Check if that phone already has an active ticket today or the queue is full.',
        };
      }
      return {
        ok: false,
        message: mapApiError(err, 'addWalkIn'),
      };
    } finally {
      setState({ isAddingWalkIn: false });
    }
  }

  function dismissFeedback() {
    setState({ actionFeedback: null });
  }

  return {
    subscribe,
    getSnapshot,
    start,
    fetchQueue,
    callNext,
    updateTicketStatus,
    addWalkIn,
    dismissFeedback,
  };
}
