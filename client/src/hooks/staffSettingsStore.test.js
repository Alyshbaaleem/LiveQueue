import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStaffSettingsStore } from './staffSettingsStore';
import { canDeactivateStaffMember, upsertStaffMember } from '../utils/staff';

function createDeferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function flushPromises() {
  for (let i = 0; i < 8; i++) {
    await Promise.resolve();
  }
}

function makeJsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

describe('staff helpers', () => {
  it('prevents deactivating self or owner accounts', () => {
    expect(
      canDeactivateStaffMember({ id: 'u1', role: 'owner' }, 'u1'),
    ).toBe(false);
    expect(
      canDeactivateStaffMember({ id: 'u2', role: 'staff' }, 'u2'),
    ).toBe(false);
    expect(
      canDeactivateStaffMember({ id: 'u3', role: 'owner' }, 'u1'),
    ).toBe(false);
    expect(
      canDeactivateStaffMember({ id: 'u4', role: 'staff' }, 'u1'),
    ).toBe(true);
  });

  it('upserts staff members without duplicates', () => {
    const list = [{ id: 's1', name: 'Ali', isActive: true }];
    const updated = upsertStaffMember(list, {
      id: 's1',
      name: 'Ali',
      isActive: false,
    });
    expect(updated).toHaveLength(1);
    expect(updated[0].isActive).toBe(false);

    const added = upsertStaffMember(updated, {
      id: 's2',
      name: 'Sara',
      isActive: true,
    });
    expect(added).toHaveLength(2);
  });
});

describe('staffSettingsStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('handles overlapping fetches, initial failure with retry, and background refetch', async () => {
    const fetch1 = createDeferred();
    const fetch2 = createDeferred();
    let callCount = 0;

    const fetchMock = vi.fn(() => {
      callCount += 1;
      return callCount === 1 ? fetch1.promise : fetch2.promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    const store = createStaffSettingsStore({
      token: 'owner-token',
      currentUserId: 'u1',
    });

    const stop = store.start();
    const refetchPromise = store.fetchStaff({ background: true });

    // Newer fetch #2 fails first; older fetch #1 resolves later and must be ignored
    fetch2.reject(new Error('Network error'));
    await refetchPromise;

    fetch1.resolve(
      makeJsonResponse({
        staff: [{ id: 'u1', name: 'Owner', role: 'owner', isActive: true }],
      }),
    );
    await flushPromises();

    expect(store.getSnapshot().initialLoading).toBe(false);
    expect(store.getSnapshot().refreshing).toBe(false);
    expect(store.getSnapshot().loadError).toBe(
      'Unable to reach the server. Check your connection and try again.',
    );

    stop();
  });

  it('adds staff, toggles active state, blocks self-deactivation, rotates join code, and toggles public join', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      if (url.endsWith('/api/staff') && init.method === 'GET') {
        return makeJsonResponse({
          staff: [
            { id: 'u1', name: 'Owner', email: 'o@x.com', role: 'owner', isActive: true },
            { id: 'u2', name: 'Sara', email: 's@x.com', role: 'staff', isActive: true },
          ],
        });
      }
      if (url.endsWith('/api/staff') && init.method === 'POST') {
        return makeJsonResponse(
          {
            user: {
              id: 'u3',
              name: 'Zain',
              email: 'z@x.com',
              role: 'staff',
              isActive: true,
            },
          },
          201,
        );
      }
      if (url.endsWith('/api/staff/u2') && init.method === 'PATCH') {
        return makeJsonResponse({
          user: {
            id: 'u2',
            name: 'Sara',
            email: 's@x.com',
            role: 'staff',
            isActive: false,
          },
        });
      }
      if (url.endsWith('/api/business/join-code/rotate') && init.method === 'POST') {
        return makeJsonResponse({ joinCode: 'NEW999' });
      }
      if (url.endsWith('/api/business/public-join') && init.method === 'PATCH') {
        return makeJsonResponse({ publicJoinEnabled: false });
      }
      return makeJsonResponse({}, 404);
    });
    vi.stubGlobal('fetch', fetchMock);

    const onBusinessUpdated = vi.fn();
    const store = createStaffSettingsStore({
      token: 'owner-token',
      currentUserId: 'u1',
      onBusinessUpdated,
    });

    const stop = store.start();
    await flushPromises();

    expect(store.getSnapshot().initialLoading).toBe(false);
    expect(store.getSnapshot().staff).toHaveLength(2);

    // Self-deactivation blocked before calling API
    await store.toggleStaffActive(store.getSnapshot().staff[0]);
    expect(store.getSnapshot().staffActionError).toBe(
      'You cannot deactivate your own account.',
    );

    // Add staff
    const addResult = await store.createStaff({
      name: 'Zain',
      email: 'z@x.com',
      password: 'Password123',
    });
    expect(addResult.ok).toBe(true);
    expect(store.getSnapshot().staff).toHaveLength(3);

    // Deactivate staff member u2
    await store.toggleStaffActive(store.getSnapshot().staff[1]);
    expect(store.getSnapshot().staff.find((s) => s.id === 'u2')?.isActive).toBe(
      false,
    );

    // Rotate join code
    const rotResult = await store.rotateJoinCode();
    expect(rotResult.ok).toBe(true);
    expect(onBusinessUpdated).toHaveBeenCalledWith({ joinCode: 'NEW999' });

    // Toggle public join off
    await store.togglePublicJoin(false);
    expect(onBusinessUpdated).toHaveBeenCalledWith({
      publicJoinEnabled: false,
    });

    stop();
  });
});
