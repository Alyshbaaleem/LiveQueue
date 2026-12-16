import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createPublicTicketStore } from './publicTicketStore';

export function usePublicTicket({ slug }) {
  const store = useMemo(
    () => createPublicTicketStore({ slug }),
    [slug],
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
    fetchTicket: store.fetchTicket,
  };
}
