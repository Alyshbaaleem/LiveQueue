import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPublicTicketStore } from './publicTicketStore';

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

function createMockPublicSocket() {
  const handlers = new Map();
  const ioHandlers = new Map();
  const emitted = [];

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
    emitted,
    on: (event, fn) => add(handlers, event, fn),
    off: (event, fn) => remove(handlers, event, fn),
    io: {
      on: (event, fn) => add(ioHandlers, event, fn),
      off: (event, fn) => remove(ioHandlers, event, fn),
    },
    connect() {
      this.connected = true;
    },
    disconnect() {
      this.connected = false;
    },
    emit(event, payload, ack) {
      emitted.push({ event, payload, ack });
    },
    trigger(event, payload) {
      emitFrom(handlers, event, payload);
    },
  };
}

function createMemoryStorage(initial = null) {
  let entry = initial;
  return {
    getStoredPublicTicket: () => entry,
    clearStoredPublicTicket: vi.fn(() => {
      entry = null;
    }),
  };
}

describe('publicTicketStore', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('sets missingToken immediately when no token is in storage', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const mockSocket = createMockPublicSocket();

    const store = createPublicTicketStore({
      slug: 'city-clinic',
      createSocket: () => mockSocket,
      storage: createMemoryStorage(null),
    });

    const stop = store.start();
    const snap = store.getSnapshot();
    expect(snap.initialLoading).toBe(false);
    expect(snap.missingToken).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();

    stop();
  });

  it('fetches with X-Ticket-Token, emits ticket:join on connect, handles ticket:near and serverTime ordering, and clears storage on terminal status', async () => {
    const fetch1 = createDeferred();
    const fetch2 = createDeferred();
    let calls = 0;
    const fetchMock = vi.fn(() => {
      calls += 1;
      return calls === 1 ? fetch1.promise : fetch2.promise;
    });
    vi.stubGlobal('fetch', fetchMock);

    const mockSocket = createMockPublicSocket();
    const storage = createMemoryStorage({
      slug: 'city-clinic',
      publicToken: 'pub-token-abc',
    });

    const store = createPublicTicketStore({
      slug: 'city-clinic',
      createSocket: () => mockSocket,
      storage,
    });

    const stop = store.start();

    // Verify X-Ticket-Token header sent
    const [, firstInit] = fetchMock.mock.calls[0];
    expect(firstInit.headers['X-Ticket-Token']).toBe('pub-token-abc');

    fetch1.resolve(
      makeJsonResponse({
        ticket: {
          tokenNumber: 5,
          dateKey: '2026-12-16',
          status: 'waiting',
          positionAhead: 2,
          estimatedWaitMinutes: 20,
        },
      }),
    );
    await flushPromises();

    expect(store.getSnapshot().initialLoading).toBe(false);
    expect(store.getSnapshot().ticket.tokenNumber).toBe(5);

    // Connect triggers ticket:join + background refetch
    mockSocket.trigger('connect');
    expect(store.getSnapshot().socketStatus).toBe('live');
    expect(store.getSnapshot().initialLoading).toBe(false);
    expect(store.getSnapshot().refreshing).toBe(true);
    expect(mockSocket.emitted[0].event).toBe('ticket:join');
    expect(mockSocket.emitted[0].payload).toEqual({
      slug: 'city-clinic',
      publicToken: 'pub-token-abc',
    });

    mockSocket.emitted[0].ack({
      ok: true,
      ticket: {
        tokenNumber: 5,
        dateKey: '2026-12-16',
        status: 'waiting',
        positionAhead: 1,
        estimatedWaitMinutes: 10,
      },
    });

    fetch2.resolve(
      makeJsonResponse({
        ticket: {
          tokenNumber: 5,
          dateKey: '2026-12-16',
          status: 'waiting',
          positionAhead: 1,
          estimatedWaitMinutes: 10,
        },
      }),
    );
    await flushPromises();
    expect(store.getSnapshot().refreshing).toBe(false);

    // ticket:near sets banner
    mockSocket.trigger('ticket:near', {
      ticket: {
        tokenNumber: 5,
        status: 'waiting',
        positionAhead: 1,
        estimatedWaitMinutes: 10,
      },
    });
    expect(store.getSnapshot().nearNotified).toBe(true);

    // Newer serverTime moves to serving and clears nearNotified
    mockSocket.trigger('ticket:updated', {
      ticket: {
        tokenNumber: 5,
        status: 'serving',
        positionAhead: 0,
        estimatedWaitMinutes: 0,
      },
      serverTime: '2026-12-16T10:05:00.000Z',
    });
    expect(store.getSnapshot().ticket.status).toBe('serving');
    expect(store.getSnapshot().nearNotified).toBe(false);

    // Older serverTime must be ignored
    mockSocket.trigger('ticket:updated', {
      ticket: {
        tokenNumber: 5,
        status: 'waiting',
        positionAhead: 1,
        estimatedWaitMinutes: 10,
      },
      serverTime: '2026-12-16T10:01:00.000Z',
    });
    expect(store.getSnapshot().ticket.status).toBe('serving');

    // Terminal status clears stored token
    mockSocket.trigger('ticket:updated', {
      ticket: {
        tokenNumber: 5,
        status: 'completed',
        positionAhead: null,
        estimatedWaitMinutes: null,
      },
      serverTime: '2026-12-16T10:10:00.000Z',
    });
    expect(store.getSnapshot().ticket.status).toBe('completed');
    expect(storage.clearStoredPublicTicket).toHaveBeenCalledWith('city-clinic');

    stop();
  });

  it('clears stored token and shows missingToken when ticket:join ack reports NOT_FOUND', async () => {
    const fetch1 = createDeferred();
    vi.stubGlobal('fetch', vi.fn(() => fetch1.promise));

    const mockSocket = createMockPublicSocket();
    const storage = createMemoryStorage({
      slug: 'city-clinic',
      publicToken: 'bad-token',
    });

    const store = createPublicTicketStore({
      slug: 'city-clinic',
      createSocket: () => mockSocket,
      storage,
    });

    const stop = store.start();
    mockSocket.trigger('connect');

    mockSocket.emitted[0].ack({
      error: { code: 'NOT_FOUND', message: 'Ticket not found' },
    });

    expect(storage.clearStoredPublicTicket).toHaveBeenCalledWith('city-clinic');
    expect(store.getSnapshot().missingToken).toBe(true);
    expect(store.getSnapshot().ticket).toBeNull();
    expect(mockSocket.connected).toBe(false);

    stop();
  });

  it('preserves a socket update that arrives before the first fetch resolves', async () => {
    const fetch1 = createDeferred();
    vi.stubGlobal('fetch', vi.fn(() => fetch1.promise));

    const mockSocket = createMockPublicSocket();
    const storage = createMemoryStorage({
      slug: 'city-clinic',
      publicToken: 'pub-token-abc',
    });

    const store = createPublicTicketStore({
      slug: 'city-clinic',
      createSocket: () => mockSocket,
      storage,
    });

    const stop = store.start();

    mockSocket.trigger('ticket:updated', {
      ticket: {
        tokenNumber: 7,
        dateKey: '2026-12-16',
        status: 'serving',
        positionAhead: 0,
        estimatedWaitMinutes: 0,
      },
      serverTime: '2026-12-16T10:05:00.000Z',
    });

    // Older REST response resolves afterwards
    fetch1.resolve(
      makeJsonResponse({
        ticket: {
          tokenNumber: 7,
          dateKey: '2026-12-16',
          status: 'waiting',
          positionAhead: 1,
          estimatedWaitMinutes: 10,
        },
      }),
    );
    await flushPromises();

    expect(store.getSnapshot().initialLoading).toBe(false);
    expect(store.getSnapshot().ticket.status).toBe('serving');

    stop();
  });

  it('clears initialLoading and sets loadError when initial ticket fetch fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(() => Promise.reject(new Error('Network down'))),
    );
    const mockSocket = createMockPublicSocket();
    const storage = createMemoryStorage({
      slug: 'city-clinic',
      publicToken: 'pub-token-abc',
    });

    const store = createPublicTicketStore({
      slug: 'city-clinic',
      createSocket: () => mockSocket,
      storage,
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
});
