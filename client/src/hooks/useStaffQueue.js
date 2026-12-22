import { useCallback, useEffect, useRef, useState } from 'react';
import { apiRequest } from '../api/client';
import { createStaffSocket } from '../sockets/staffSocket';
import { mapApiError } from '../utils/errors';
import {
  applyTicketCreated,
  applyTicketUpdated,
  upsertTicketFromRest,
} from '../utils/queue';

const PAGE_LIMIT = 200;

export function useStaffQueue({ token, onUnauthorized }) {
  const [tickets, setTickets] = useState([]);
  const [dateKey, setDateKey] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [actionFeedback, setActionFeedback] = useState(null);
  const [socketStatus, setSocketStatus] = useState('reconnecting');
  const [isCallingNext, setIsCallingNext] = useState(false);
  const [isAddingWalkIn, setIsAddingWalkIn] = useState(false);
  const [pendingTicketIds, setPendingTicketIds] = useState(() => new Set());

  const lastServerTimeByIdRef = useRef(new Map());
  const fetchSeqRef = useRef(0);
  const dateKeyRef = useRef(null);

  const fetchQueue = useCallback(async ({ silent = false } = {}) => {
    const seq = ++fetchSeqRef.current;
    if (!silent) {
      setIsLoading(true);
    }

    try {
      const firstPage = await apiRequest(
        `/api/queue/tickets?limit=${PAGE_LIMIT}&page=1`,
      );
      if (seq !== fetchSeqRef.current) return;

      let allTickets = Array.isArray(firstPage?.tickets)
        ? [...firstPage.tickets]
        : [];
      const total = Number(firstPage?.total ?? allTickets.length);
      let page = 2;

      while (allTickets.length < total) {
        const nextPage = await apiRequest(
          `/api/queue/tickets?limit=${PAGE_LIMIT}&page=${page}`,
        );
        if (seq !== fetchSeqRef.current) return;

        const pageTickets = Array.isArray(nextPage?.tickets)
          ? nextPage.tickets
          : [];
        if (pageTickets.length === 0) break;

        allTickets = [...allTickets, ...pageTickets];
        page += 1;
      }

      lastServerTimeByIdRef.current.clear();
      dateKeyRef.current = firstPage?.dateKey ?? null;
      setDateKey(firstPage?.dateKey ?? null);
      setTickets(allTickets);
      setLoadError('');
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      if (!silent) {
        setLoadError(mapApiError(err, 'generic'));
      }
    } finally {
      if (seq === fetchSeqRef.current && !silent) {
        setIsLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!token) {
      return undefined;
    }

    fetchQueue();

    const socket = createStaffSocket(token);

    const handleConnect = () => {
      setSocketStatus('live');
      fetchQueue({ silent: true });
    };

    const handleDisconnect = () => {
      setSocketStatus('reconnecting');
    };

    const handleReconnectAttempt = () => {
      setSocketStatus('reconnecting');
    };

    const handleConnectError = (err) => {
      if (err?.message === 'UNAUTHORIZED') {
        onUnauthorized?.();
        return;
      }
      setSocketStatus('reconnecting');
    };

    const handleTicketCreated = (payload) => {
      const incoming = payload?.ticket;
      if (!incoming) return;

      if (
        incoming.dateKey &&
        dateKeyRef.current &&
        incoming.dateKey !== dateKeyRef.current
      ) {
        fetchQueue({ silent: true });
        return;
      }

      setTickets((prev) =>
        applyTicketCreated(prev, incoming, lastServerTimeByIdRef.current),
      );
    };

    const handleTicketUpdated = (payload) => {
      const incoming = payload?.ticket;
      if (!incoming) return;

      if (
        incoming.dateKey &&
        dateKeyRef.current &&
        incoming.dateKey !== dateKeyRef.current
      ) {
        fetchQueue({ silent: true });
        return;
      }

      setTickets((prev) =>
        applyTicketUpdated(
          prev,
          incoming,
          payload?.serverTime,
          lastServerTimeByIdRef.current,
        ),
      );
    };

    socket.on('connect', handleConnect);
    socket.on('disconnect', handleDisconnect);
    socket.on('connect_error', handleConnectError);
    socket.on('ticket:created', handleTicketCreated);
    socket.on('ticket:updated', handleTicketUpdated);
    socket.io.on('reconnect_attempt', handleReconnectAttempt);

    socket.connect();

    return () => {
      socket.off('connect', handleConnect);
      socket.off('disconnect', handleDisconnect);
      socket.off('connect_error', handleConnectError);
      socket.off('ticket:created', handleTicketCreated);
      socket.off('ticket:updated', handleTicketUpdated);
      socket.io.off('reconnect_attempt', handleReconnectAttempt);
      socket.disconnect();
    };
  }, [token, onUnauthorized, fetchQueue]);

  const callNext = useCallback(async () => {
    setActionFeedback(null);
    setIsCallingNext(true);
    try {
      const data = await apiRequest('/api/queue/call-next', {
        method: 'POST',
      });
      if (data?.ticket) {
        setTickets((prev) => upsertTicketFromRest(prev, data.ticket));
      }
    } catch (err) {
      if (err?.status === 404) {
        setActionFeedback({
          tone: 'info',
          text: mapApiError(err, 'callNext'),
        });
      } else if (err?.status === 409) {
        setActionFeedback({
          tone: 'info',
          text: mapApiError(err, 'callNext'),
        });
        await fetchQueue({ silent: true });
      } else {
        setActionFeedback({
          tone: 'error',
          text: mapApiError(err, 'callNext'),
        });
      }
    } finally {
      setIsCallingNext(false);
    }
  }, [fetchQueue]);

  const updateTicketStatus = useCallback(
    async (ticketId, status) => {
      setActionFeedback(null);
      setPendingTicketIds((prev) => {
        const next = new Set(prev);
        next.add(ticketId);
        return next;
      });

      try {
        const data = await apiRequest(`/api/queue/tickets/${ticketId}/status`, {
          method: 'PATCH',
          body: { status },
        });
        if (data?.ticket) {
          setTickets((prev) => upsertTicketFromRest(prev, data.ticket));
        }
      } catch (err) {
        if (err?.status === 409) {
          setActionFeedback({
            tone: 'info',
            text: mapApiError(err, 'ticketStatus'),
          });
          await fetchQueue({ silent: true });
        } else {
          setActionFeedback({
            tone: 'error',
            text: mapApiError(err, 'ticketStatus'),
          });
        }
      } finally {
        setPendingTicketIds((prev) => {
          const next = new Set(prev);
          next.delete(ticketId);
          return next;
        });
      }
    },
    [fetchQueue],
  );

  const addWalkIn = useCallback(
    async ({ customerName, customerPhone }) => {
      setActionFeedback(null);
      setIsAddingWalkIn(true);
      try {
        const body = customerPhone
          ? { customerName, customerPhone }
          : { customerName };
        const data = await apiRequest('/api/queue/tickets', {
          method: 'POST',
          body,
        });
        if (data?.ticket) {
          setTickets((prev) => upsertTicketFromRest(prev, data.ticket));
        }
        return { ok: true };
      } catch (err) {
        if (err?.status === 409) {
          setActionFeedback({
            tone: 'info',
            text: mapApiError(err, 'addWalkIn'),
          });
          await fetchQueue({ silent: true });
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
        setIsAddingWalkIn(false);
      }
    },
    [fetchQueue],
  );

  const dismissFeedback = useCallback(() => {
    setActionFeedback(null);
  }, []);

  return {
    tickets,
    dateKey,
    isLoading,
    loadError,
    actionFeedback,
    socketStatus,
    isCallingNext,
    isAddingWalkIn,
    pendingTicketIds,
    fetchQueue,
    callNext,
    updateTicketStatus,
    addWalkIn,
    dismissFeedback,
  };
}
