import { useEffect, useMemo, useSyncExternalStore } from 'react';
import { createStaffSettingsStore } from './staffSettingsStore';

export function useStaffSettings({ token, currentUserId, onBusinessUpdated }) {
  const store = useMemo(
    () =>
      createStaffSettingsStore({
        token,
        currentUserId,
        onBusinessUpdated,
      }),
    [token, currentUserId, onBusinessUpdated],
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
    fetchStaff: store.fetchStaff,
    createStaff: store.createStaff,
    toggleStaffActive: store.toggleStaffActive,
    rotateJoinCode: store.rotateJoinCode,
    togglePublicJoin: store.togglePublicJoin,
  };
}
