import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createStaffQueueStore } from './staffQueueStore';

export function useStaffQueue({ token, onUnauthorized }) {
  const store = useMemo(
    () => createStaffQueueStore({ token, onUnauthorized }),
    [token, onUnauthorized],
  );

  const snapshot = useSyncExternalStore(
    store.subscribe,
    store.getSnapshot,
    store.getSnapshot,
  );

  useEffect(() => {
    return store.start();
  }, [store]);

  return {
    ...snapshot,
    fetchQueue: store.fetchQueue,
    callNext: store.callNext,
    updateTicketStatus: store.updateTicketStatus,
    addWalkIn: store.addWalkIn,
    dismissFeedback: store.dismissFeedback,
  };
}
