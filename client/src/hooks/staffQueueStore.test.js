import { afterEach, describe, expect, it, vi } from 'vitest';
import { createStaffQueueStore } from './staffQueueStore';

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

function createMockSocket() {
  const handlers = new Map();
  const ioHandlers = new Map();

  const add = (map, event, fn) => {
    if (!map.has(event)) map.set(event, new Set());
    map.get(event).add(fn);
  };
  const remove = (map, event, fn) => {
    map.get(event)?.delete(fn);
  };
  const emitFrom = (map, event, payload) => {
    for (const fn of map.get(event) ?? []) {
      fn(payload);
    }
  };

  return {
    connected: false,
    on: (event, fn) => add(handlers, event, fn),
    off: (event, fn) => remove(handlers, event, fn),
    io: {
      on: (event, fn) => add(ioHandlers, event, fn),
      off: (event, fn) => remove(ioHandlers, event, fn),
      emit: (event, payload) => emitFrom(ioHandlers, event, payload),
    },
    connect() {
      this.connected = true;
    },
    disconnect() {
      this.connected = false;
    },
    emit(event, payload) {
      emitFrom(handlers, event, payload);
    },
  };
}

describe('staffQueueStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('clears initialLoading and keeps newer result when two overlapping fetches resolve out of order', async () => {
    const fetch1 = createDeferred();
    const fetch2 = createDeferred();
    let callCount = 0;

    const fetchMock = vi.fn(() => {
      callCount += 1;
      return callCount === 1 ? fetch1.promise : fetch2.promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    const mockSocket = createMockSocket();
    const store = createStaffQueueStore({
      token: 'test-token',
      createSocket: () => mockSocket,
    });

    const stop = store.start();
    // Socket connects while initial fetch #1 is still in flight, triggering silent fetch #2
    mockSocket.emit('connect');

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(store.getSnapshot().initialLoading).toBe(true);

    // Newer fetch #2 resolves first with 1 waiting ticket
    fetch2.resolve(
      makeJsonResponse({
        dateKey: '2026-12-16',
        page: 1,
        limit: 200,
        total: 1,
        tickets: [{ id: 't2', tokenNumber: 2, customerName: 'B', status: 'waiting' }],
      }),
    );
    await flushPromises();

    // Older fetch #1 resolves last with stale empty list
    fetch1.resolve(
      makeJsonResponse({
        dateKey: '2026-12-16',
        page: 1,
        limit: 200,
        total: 0,
        tickets: [],
      }),
    );
    await flushPromises();

    const snap = store.getSnapshot();
    expect(snap.initialLoading).toBe(false);
    expect(snap.refreshing).toBe(false);
    expect(snap.tickets.map((t) => t.id)).toEqual(['t2']);

    stop();
  });

  it('does not put cards back into initialLoading during a background refetch when data is already shown', async () => {
    const fetch1 = createDeferred();
    const fetch2 = createDeferred();
    let callCount = 0;

    const fetchMock = vi.fn(() => {
      callCount += 1;
      return callCount === 1 ? fetch1.promise : fetch2.promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    const mockSocket = createMockSocket();
    const store = createStaffQueueStore({
      token: 'test-token',
      createSocket: () => mockSocket,
    });

    const stop = store.start();

    fetch1.resolve(
      makeJsonResponse({
        dateKey: '2026-12-16',
        page: 1,
        limit: 200,
        total: 1,
        tickets: [{ id: 't1', tokenNumber: 1, customerName: 'A', status: 'waiting' }],
      }),
    );
    await flushPromises();

    expect(store.getSnapshot().initialLoading).toBe(false);
    expect(store.getSnapshot().tickets).toHaveLength(1);

    // Trigger refetch while data is already shown
    const refetchPromise = store.fetchQueue({ background: true });
    expect(store.getSnapshot().initialLoading).toBe(false);
    expect(store.getSnapshot().refreshing).toBe(true);

    fetch2.resolve(
      makeJsonResponse({
        dateKey: '2026-12-16',
        page: 1,
        limit: 200,
        total: 2,
        tickets: [
          { id: 't1', tokenNumber: 1, customerName: 'A', status: 'waiting' },
          { id: 't2', tokenNumber: 2, customerName: 'B', status: 'waiting' },
        ],
      }),
    );
    await refetchPromise;

    expect(store.getSnapshot().initialLoading).toBe(false);
    expect(store.getSnapshot().refreshing).toBe(false);
    expect(store.getSnapshot().tickets).toHaveLength(2);

    stop();
  });

  it('clears initialLoading and exposes loadError when the first load fails', async () => {
    const fetchMock = vi.fn(() => Promise.reject(new Error('Connection refused')));
    vi.stubGlobal('fetch', fetchMock);

    const mockSocket = createMockSocket();
    const store = createStaffQueueStore({
      token: 'test-token',
      createSocket: () => mockSocket,
    });

    const stop = store.start();
    await flushPromises();

    const snap = store.getSnapshot();
    expect(snap.initialLoading).toBe(false);
    expect(snap.refreshing).toBe(false);
    expect(snap.loadError).toBe(
      'Unable to reach the server. Check your connection and try again.',
    );

    stop();
  });

  it('preserves a socket event that arrives before the first fetch resolves', async () => {
    const fetch1 = createDeferred();
    const fetchMock = vi.fn(() => fetch1.promise);
    vi.stubGlobal('fetch', fetchMock);

    const mockSocket = createMockSocket();
    const store = createStaffQueueStore({
      token: 'test-token',
      createSocket: () => mockSocket,
    });

    const stop = store.start();

    // Socket emits new ticket + status update before initial fetch resolves
    mockSocket.emit('ticket:created', {
      ticket: {
        id: 't2',
        dateKey: '2026-12-16',
        tokenNumber: 2,
        customerName: 'Walk-in Two',
        status: 'waiting',
      },
    });
    mockSocket.emit('ticket:updated', {
      ticket: {
        id: 't1',
        dateKey: '2026-12-16',
        tokenNumber: 1,
        customerName: 'Walk-in One',
        status: 'serving',
      },
      serverTime: '2026-12-16T10:00:05.000Z',
    });

    // Initial fetch resolves with older snapshot where t1 is still waiting and t2 is absent
    fetch1.resolve(
      makeJsonResponse({
        dateKey: '2026-12-16',
        page: 1,
        limit: 200,
        total: 1,
        tickets: [
          {
            id: 't1',
            dateKey: '2026-12-16',
            tokenNumber: 1,
            customerName: 'Walk-in One',
            status: 'waiting',
          },
        ],
      }),
    );
    await flushPromises();

    const snap = store.getSnapshot();
    expect(snap.initialLoading).toBe(false);
    expect(snap.tickets).toHaveLength(2);
    expect(snap.tickets.find((t) => t.id === 't1')?.status).toBe('serving');
    expect(snap.tickets.find((t) => t.id === 't2')?.status).toBe('waiting');

    stop();
  });

  it('clears initialLoading cleanly under React StrictMode double mount + socket connect refetch', async () => {
    const deferreds = [];
    const fetchMock = vi.fn(() => {
      const d = createDeferred();
      deferreds.push(d);
      return d.promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    const sockets = [];
    const store = createStaffQueueStore({
      token: 'test-token',
      createSocket: () => {
        const s = createMockSocket();
        sockets.push(s);
        return s;
      },
    });

    // StrictMode mount 1 -> unmount -> mount 2
    const stop1 = store.start();
    stop1();
    const stop2 = store.start();
    // Socket 2 connects immediately before mount 2's fetch resolves
    sockets[1].emit('connect');

    expect(fetchMock).toHaveBeenCalledTimes(3);

    const payload = makeJsonResponse({
      dateKey: '2026-12-16',
      page: 1,
      limit: 200,
      total: 1,
      tickets: [{ id: 't1', tokenNumber: 1, customerName: 'Walkin', status: 'waiting' }],
    });

    // Resolve all 3 in order (mount1, mount2, socket connect refetch)
    for (const d of deferreds) {
      d.resolve(payload.clone());
      await flushPromises();
    }

    const snap = store.getSnapshot();
    expect(snap.initialLoading).toBe(false);
    expect(snap.refreshing).toBe(false);
    expect(snap.tickets).toHaveLength(1);

    stop2();
  });
});
