import { apiRequest } from '../api/client';
import { createPublicSocket } from '../sockets/publicSocket';
import { mapApiError } from '../utils/errors';
import {
  clearStoredPublicTicket,
  getStoredPublicTicket,
} from '../utils/storage';

const STATUS_RANK = {
  waiting: 0,
  serving: 1,
  completed: 2,
  cancelled: 2,
  no_show: 2,
};

export const TERMINAL_TICKET_STATUSES = new Set([
  'completed',
  'cancelled',
  'no_show',
]);

export function mergePublicTicket(currentTicket, incomingTicket) {
  if (!incomingTicket) {
    return currentTicket;
  }
  if (!currentTicket) {
    return { ...incomingTicket };
  }
  const currentRank = STATUS_RANK[currentTicket.status] ?? -1;
  const incomingRank = STATUS_RANK[incomingTicket.status] ?? -1;
  if (incomingRank < currentRank) {
    return currentTicket;
  }
  return {
    ...currentTicket,
    ...incomingTicket,
  };
}

/**
 * Store managing customer live ticket fetch + unauthenticated Socket.io updates.
 */
export function createPublicTicketStore({
  slug,
  request = apiRequest,
  createSocket = createPublicSocket,
  storage = { getStoredPublicTicket, clearStoredPublicTicket },
} = {}) {
  let state = {
    ticket: null,
    missingToken: false,
    initialLoading: true,
    refreshing: false,
    loadError: '',
    socketStatus: 'reconnecting',
    nearNotified: false,
  };

  const listeners = new Set();
  const activeFetchBuffers = new Set();
  let fetchSeq = 0;
  let lastServerTimeMs = null;
  let hasCompletedInitialLoad = false;
  let activeSocket = null;
  let disposed = false;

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

  function disconnectSocket() {
    if (activeSocket) {
      activeSocket.disconnect();
      activeSocket = null;
    }
  }

  function applySocketEvent(currentState, evt) {
    if (evt.type === 'updated') {
      const parsedTime = evt.serverTime ? Date.parse(evt.serverTime) : Number.NaN;
      if (Number.isFinite(parsedTime)) {
        if (lastServerTimeMs !== null && parsedTime < lastServerTimeMs) {
          return currentState;
        }
        lastServerTimeMs = parsedTime;
      }

      const merged = mergePublicTicket(currentState.ticket, evt.ticket);
      const isTerminal = TERMINAL_TICKET_STATUSES.has(merged?.status);
      if (isTerminal) {
        storage.clearStoredPublicTicket(slug);
      }

      return {
        ...currentState,
        ticket: merged,
        nearNotified:
          merged?.status === 'waiting' ? currentState.nearNotified : false,
      };
    }

    if (evt.type === 'near') {
      const merged = mergePublicTicket(currentState.ticket, evt.ticket);
      const isWaiting = merged?.status === 'waiting';
      return {
        ...currentState,
        ticket: merged,
        nearNotified: isWaiting ? true : currentState.nearNotified,
      };
    }

    if (evt.type === 'ack') {
      const merged = mergePublicTicket(currentState.ticket, evt.ticket);
      const isTerminal = TERMINAL_TICKET_STATUSES.has(merged?.status);
      if (isTerminal) {
        storage.clearStoredPublicTicket(slug);
      }
      return {
        ...currentState,
        ticket: merged,
        loadError: '',
        nearNotified:
          merged?.status === 'waiting' ? currentState.nearNotified : false,
      };
    }

    return currentState;
  }

  async function fetchTicket({ background = false } = {}) {
    const stored = storage.getStoredPublicTicket(slug);
    if (!stored?.publicToken) {
      hasCompletedInitialLoad = true;
      disconnectSocket();
      setState({
        ticket: null,
        missingToken: true,
        initialLoading: false,
        refreshing: false,
        loadError: '',
      });
      return;
    }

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
      const data = await request(
        `/api/public/businesses/${encodeURIComponent(slug)}/ticket`,
        {
          auth: false,
          headers: {
            'X-Ticket-Token': stored.publicToken,
          },
        },
      );

      if (seq !== fetchSeq || disposed) return;

      lastServerTimeMs = null;
      const baseTicket = data?.ticket ?? null;
      if (baseTicket && TERMINAL_TICKET_STATUSES.has(baseTicket.status)) {
        storage.clearStoredPublicTicket(slug);
      }

      setState((prev) => {
        let nextState = {
          ...prev,
          ticket: baseTicket,
          missingToken: !baseTicket,
          loadError: '',
          nearNotified:
            baseTicket?.status === 'waiting' ? prev.nearNotified : false,
        };
        for (const evt of bufferedEvents) {
          nextState = applySocketEvent(nextState, evt);
        }
        return nextState;
      });
      hasCompletedInitialLoad = true;
    } catch (err) {
      if (seq !== fetchSeq || disposed || err?.name === 'AbortError') return;
      hasCompletedInitialLoad = true;

      if (err?.status === 401 || err?.status === 404) {
        storage.clearStoredPublicTicket(slug);
        disconnectSocket();
        setState({
          ticket: null,
          missingToken: true,
          loadError: '',
        });
      } else {
        setState({
          loadError: mapApiError(err, 'publicTicket'),
        });
      }
    } finally {
      activeFetchBuffers.delete(bufferedEvents);
      if (seq === fetchSeq && !disposed) {
        setState({
          initialLoading: false,
          refreshing: false,
        });
      }
    }
  }

  function start() {
    disposed = false;
    const stored = storage.getStoredPublicTicket(slug);
    if (!slug || !stored?.publicToken) {
      hasCompletedInitialLoad = true;
      setState({
        ticket: null,
        missingToken: true,
        initialLoading: false,
        refreshing: false,
        loadError: '',
      });
      return () => {
        disposed = true;
      };
    }

    fetchTicket({ background: false });

    const socket = createSocket();
    activeSocket = socket;

    const emitJoinTicket = () => {
      const latestStored = storage.getStoredPublicTicket(slug);
      if (!latestStored?.publicToken || disposed) {
        return;
      }

      socket.emit(
        'ticket:join',
        { slug, publicToken: latestStored.publicToken },
        (ack) => {
          if (disposed || activeSocket !== socket) return;

          if (ack?.ok && ack.ticket) {
            const evt = { type: 'ack', ticket: ack.ticket };
            for (const buffer of activeFetchBuffers) {
              buffer.push(evt);
            }
            setState((prev) => applySocketEvent(prev, evt));
          } else if (
            ack?.error?.code === 'NOT_FOUND' ||
            ack?.error?.code === 'VALIDATION_ERROR'
          ) {
            storage.clearStoredPublicTicket(slug);
            disconnectSocket();
            setState({
              ticket: null,
              missingToken: true,
              initialLoading: false,
              refreshing: false,
              loadError: '',
            });
          } else if (ack?.error?.code === 'FORBIDDEN') {
            setState({
              initialLoading: false,
              refreshing: false,
              loadError: mapApiError({ status: 403, code: 'FORBIDDEN' }, 'publicTicket'),
            });
          }
        },
      );
    };

    const handleConnect = () => {
      setState({ socketStatus: 'live' });
      emitJoinTicket();
      fetchTicket({ background: true });
    };

    const handleDisconnect = () => {
      setState({ socketStatus: 'reconnecting' });
    };

    const handleReconnectAttempt = () => {
      setState({ socketStatus: 'reconnecting' });
    };

    const handleConnectError = () => {
      setState({ socketStatus: 'reconnecting' });
    };

    const handleTicketUpdated = (payload) => {
      const incoming = payload?.ticket;
      if (!incoming) return;

      const evt = {
        type: 'updated',
        ticket: incoming,
        serverTime: payload?.serverTime,
      };
      for (const buffer of activeFetchBuffers) {
        buffer.push(evt);
      }
      setState((prev) => applySocketEvent(prev, evt));
    };

    const handleTicketNear = (payload) => {
      const incoming = payload?.ticket;
      if (!incoming) return;

      const evt = {
        type: 'near',
        ticket: incoming,
      };
      for (const buffer of activeFetchBuffers) {
        buffer.push(evt);
      }
      setState((prev) => applySocketEvent(prev, evt));
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('ticket:updated', handleTicketUpdated);
    socket.on('ticket:near', handleTicketNear);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);

    socket.connect();

    return () => {
      disposed = true;
      fetchSeq += 1;
      activeFetchBuffers.clear();
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('ticket:updated', handleTicketUpdated);
      socket.off('ticket:near', handleTicketNear);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.disconnect();
      if (activeSocket === socket) {
        activeSocket = null;
      }
    };
  }

  return {
    subscribe,
    getSnapshot,
    start,
    fetchTicket,
  };
}
