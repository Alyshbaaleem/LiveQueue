import { apiRequest } from '../api/client';
import { mapApiError } from '../utils/errors';
import { canDeactivateStaffMember, upsertStaffMember } from '../utils/staff';

/**
 * Store for owner settings: staff management, join-code rotation, and public join toggle.
 */
export function createStaffSettingsStore({
  token,
  currentUserId,
  onBusinessUpdated,
  request = apiRequest,
} = {}) {
  let state = {
    staff: [],
    initialLoading: true,
    refreshing: false,
    loadError: '',
    isCreatingStaff: false,
    pendingStaffIds: new Set(),
    staffActionError: '',
    isRotatingCode: false,
    rotateError: '',
    rotateSuccess: '',
    isTogglingPublicJoin: false,
    publicJoinError: '',
  };

  const listeners = new Set();
  let fetchSeq = 0;
  let hasCompletedInitialLoad = false;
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

  async function fetchStaff({ background = false } = {}) {
    if (!token) {
      hasCompletedInitialLoad = true;
      setState({
        initialLoading: false,
        refreshing: false,
      });
      return;
    }

    const seq = ++fetchSeq;
    if (hasCompletedInitialLoad || background) {
      setState({ refreshing: true });
    } else {
      setState({ initialLoading: true });
    }

    try {
      const data = await request('/api/staff');
      if (seq !== fetchSeq || disposed) return;

      hasCompletedInitialLoad = true;
      setState({
        staff: Array.isArray(data?.staff) ? data.staff : [],
        loadError: '',
      });
    } catch (err) {
      if (seq !== fetchSeq || disposed || err?.name === 'AbortError') return;
      hasCompletedInitialLoad = true;
      setState({
        loadError: mapApiError(err, 'staffList'),
      });
    } finally {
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
    fetchStaff({ background: false });
    return () => {
      disposed = true;
      fetchSeq += 1;
    };
  }

  async function createStaff({ name, email, password }) {
    setState({ isCreatingStaff: true, staffActionError: '' });
    try {
      const data = await request('/api/staff', {
        method: 'POST',
        body: { name, email, password },
      });
      if (data?.user) {
        setState((prev) => ({
          ...prev,
          staff: upsertStaffMember(prev.staff, data.user),
        }));
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        message: mapApiError(err, 'createStaff'),
      };
    } finally {
      setState({ isCreatingStaff: false });
    }
  }

  async function toggleStaffActive(member) {
    if (!member?.id) return;
    const nextActive = !member.isActive;

    if (!nextActive && !canDeactivateStaffMember(member, currentUserId)) {
      setState({
        staffActionError: mapApiError({ status: 409, code: 'CONFLICT' }, 'toggleStaff'),
      });
      return;
    }

    setState((prev) => {
      const nextPending = new Set(prev.pendingStaffIds);
      nextPending.add(member.id);
      return {
        ...prev,
        staffActionError: '',
        pendingStaffIds: nextPending,
      };
    });

    try {
      const data = await request(`/api/staff/${member.id}`, {
        method: 'PATCH',
        body: { isActive: nextActive },
      });
      if (data?.user) {
        setState((prev) => ({
          ...prev,
          staff: upsertStaffMember(prev.staff, data.user),
        }));
      }
    } catch (err) {
      setState({
        staffActionError: mapApiError(err, 'toggleStaff'),
      });
    } finally {
      setState((prev) => {
        const nextPending = new Set(prev.pendingStaffIds);
        nextPending.delete(member.id);
        return {
          ...prev,
          pendingStaffIds: nextPending,
        };
      });
    }
  }

  async function rotateJoinCode() {
    setState({ isRotatingCode: true, rotateError: '', rotateSuccess: '' });
    try {
      const data = await request('/api/business/join-code/rotate', {
        method: 'POST',
      });
      if (data?.joinCode) {
        onBusinessUpdated?.({ joinCode: data.joinCode });
        setState({
          rotateSuccess: 'Join code rotated. Your share link has been updated.',
        });
      }
      return { ok: true };
    } catch (err) {
      setState({
        rotateError: mapApiError(err, 'rotateJoinCode'),
      });
      return { ok: false };
    } finally {
      setState({ isRotatingCode: false });
    }
  }

  async function togglePublicJoin(nextEnabled) {
    setState({ isTogglingPublicJoin: true, publicJoinError: '' });
    try {
      const data = await request('/api/business/public-join', {
        method: 'PATCH',
        body: { enabled: nextEnabled },
      });
      if (typeof data?.publicJoinEnabled === 'boolean') {
        onBusinessUpdated?.({ publicJoinEnabled: data.publicJoinEnabled });
      }
    } catch (err) {
      setState({
        publicJoinError: mapApiError(err, 'togglePublicJoin'),
      });
    } finally {
      setState({ isTogglingPublicJoin: false });
    }
  }

  return {
    subscribe,
    getSnapshot,
    start,
    fetchStaff,
    createStaff,
    toggleStaffActive,
    rotateJoinCode,
    togglePublicJoin,
  };
}
