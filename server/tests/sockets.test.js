import assert from 'node:assert/strict';
import http from 'node:http';
import { after, afterEach, before, beforeEach, describe, it } from 'node:test';
import dotenv from 'dotenv';
import jwt from 'jsonwebtoken';
import mongoose from 'mongoose';
import { io as ioClient } from 'socket.io-client';
import request from 'supertest';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });

function assertSafeTestMongoUri(testUri, devUri) {
  if (!testUri || !testUri.trim()) {
    throw new Error('Refusing to run tests: MONGODB_TEST_URI is missing.');
  }
  if (devUri && testUri.trim() === devUri.trim()) {
    throw new Error('Refusing to run tests: MONGODB_TEST_URI must not equal MONGODB_URI.');
  }

  let parsedTest;
  try {
    parsedTest = new URL(testUri);
  } catch {
    throw new Error('Refusing to run tests: MONGODB_TEST_URI is not a valid URI.');
  }

  const testDbName = parsedTest.pathname.replace(/^\//, '').split('/')[0];
  if (!testDbName || !testDbName.endsWith('_test')) {
    throw new Error(
      `Refusing to run tests: MONGODB_TEST_URI database name "${testDbName || '(empty)'}" must end in "_test".`
    );
  }

  if (devUri && devUri.trim()) {
    try {
      const parsedDev = new URL(devUri);
      const devDbName = parsedDev.pathname.replace(/^\//, '').split('/')[0];
      if (parsedTest.host === parsedDev.host && testDbName === devDbName) {
        throw new Error('Refusing to run tests: MONGODB_TEST_URI targets the same database as MONGODB_URI.');
      }
    } catch (err) {
      if (err.message.startsWith('Refusing to run tests:')) throw err;
    }
  }
}

assertSafeTestMongoUri(process.env.MONGODB_TEST_URI, process.env.MONGODB_URI);

process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = 'test-only-jwt-secret-at-least-32-characters-long';
}

const [
  { connectDB, disconnectDB },
  { env },
  { createApp },
  { Business },
  { User },
  { Ticket },
  { Counter },
  { initSocketServer },
  { setSocketServer }
] = await Promise.all([
  import('../src/config/db.js'),
  import('../src/config/env.js'),
  import('../src/app.js'),
  import('../src/models/Business.js'),
  import('../src/models/User.js'),
  import('../src/models/Ticket.js'),
  import('../src/models/Counter.js'),
  import('../src/sockets/index.js'),
  import('../src/sockets/emitter.js')
]);

const mongoTestUri = process.env.MONGODB_TEST_URI;

function connectClient(baseUrl, authToken) {
  return new Promise((resolve, reject) => {
    const options = {
      reconnection: false,
      transports: ['websocket']
    };
    if (authToken !== undefined) {
      options.auth = { token: authToken };
    }
    const client = ioClient(baseUrl, options);
    const timer = setTimeout(() => {
      client.disconnect();
      reject(new Error('Socket connect timeout'));
    }, 5000);

    client.once('connect', () => {
      clearTimeout(timer);
      resolve(client);
    });
    client.once('connect_error', (err) => {
      clearTimeout(timer);
      client.disconnect();
      reject(err);
    });
  });
}

function waitForEvent(socket, eventName, predicate = () => true, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.off(eventName, handler);
      reject(new Error(`Timed out waiting for event ${eventName}`));
    }, timeoutMs);

    function handler(payload) {
      if (predicate(payload)) {
        clearTimeout(timer);
        socket.off(eventName, handler);
        resolve(payload);
      }
    }

    socket.on(eventName, handler);
  });
}

function waitForDisconnect(socket, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    if (!socket.connected) {
      resolve('already_disconnected');
      return;
    }
    const timer = setTimeout(() => {
      reject(new Error('Timed out waiting for disconnect'));
    }, timeoutMs);
    socket.once('disconnect', (reason) => {
      clearTimeout(timer);
      resolve(reason);
    });
  });
}

describe('Phase 4 Socket.io Real-Time Integration Tests (Atlas Test DB)', () => {
  let app;
  let httpServer;
  let io;
  let baseUrl;
  const openClients = [];

  async function clearTestCollections() {
    if (!mongoose.connection.name || !mongoose.connection.name.endsWith('_test')) {
      throw new Error(`Refusing to clear non-test database: "${mongoose.connection.name}"`);
    }
    await Promise.all([
      User.deleteMany({}),
      Business.deleteMany({}),
      Ticket.deleteMany({}),
      Counter.deleteMany({})
    ]);
  }

  before(async () => {
    await connectDB(mongoTestUri);
    if (!mongoose.connection.name || !mongoose.connection.name.endsWith('_test')) {
      await disconnectDB();
      throw new Error(`Refusing to run against non-test database: "${mongoose.connection.name}"`);
    }
    await Promise.all([Business.init(), User.init(), Ticket.init(), Counter.init()]);
    await Promise.all([
      Business.syncIndexes(),
      User.syncIndexes(),
      Ticket.syncIndexes(),
      Counter.syncIndexes()
    ]);

    app = createApp();
    httpServer = http.createServer(app);
    io = initSocketServer(httpServer, app, { connectionRateLimitMax: 200 });

    await new Promise((resolve) => {
      httpServer.listen(0, '127.0.0.1', resolve);
    });
    const addr = httpServer.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  beforeEach(async () => {
    await clearTestCollections();
  });

  afterEach(() => {
    while (openClients.length > 0) {
      const c = openClients.pop();
      c.disconnect();
    }
  });

  after(async () => {
    io.close();
    setSocketServer(null);
    await new Promise((resolve) => httpServer.close(resolve));
    if (mongoose.connection.readyState === 1) {
      await clearTestCollections();
      await disconnectDB();
    }
  });

  async function registerBusiness(label) {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        businessName: `Socket Clinic ${label} ${Date.now()}`,
        businessType: 'clinic',
        timezone: 'Asia/Karachi',
        avgServiceMinutes: 10,
        ownerName: `Owner ${label}`,
        email: `sock-${label}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
        password: 'StrongPassword123!'
      });
    assert.equal(res.status, 201);
    return res.body;
  }

  it('staff socket receives ticket:created with no customerPhone key and no publicTokenHash', async () => {
    const owner = await registerBusiness('staffcreated');
    const staffSocket = await connectClient(baseUrl, owner.token);
    openClients.push(staffSocket);

    const eventPromise = waitForEvent(staffSocket, 'ticket:created');

    const joinRes = await request(app)
      .post(`/api/public/businesses/${owner.business.slug}/tickets`)
      .send({
        joinCode: owner.business.joinCode,
        customerName: 'Zoya',
        customerPhone: '+923001112233'
      });
    assert.equal(joinRes.status, 201);

    const payload = await eventPromise;
    assert.equal(payload.ticket.tokenNumber, 1);
    assert.equal(payload.ticket.customerName, 'Zoya');
    assert.equal(payload.ticket.source, 'public');
    assert.equal(payload.ticket.status, 'waiting');
    assert.equal('customerPhone' in payload.ticket, false);
    assert.equal('publicTokenHash' in payload.ticket, false);
    assert.equal(JSON.stringify(payload).includes('+923001112233'), false);
    assert.equal(JSON.stringify(payload).includes('publicTokenHash'), false);
  });

  it('public socket receives events whose ticket keys are EXACTLY dateKey, tokenNumber, status', async () => {
    const owner = await registerBusiness('publicexact');
    const publicSocket = await connectClient(baseUrl);
    openClients.push(publicSocket);

    const ack = await publicSocket.timeout(5000).emitWithAck('queue:join_public', {
      slug: owner.business.slug
    });
    assert.deepEqual(ack, { ok: true });

    const createdPromise = waitForEvent(publicSocket, 'ticket:created');
    const joinRes = await request(app)
      .post(`/api/public/businesses/${owner.business.slug}/tickets`)
      .send({
        joinCode: owner.business.joinCode,
        customerName: 'Secret Name',
        customerPhone: '+923009998877'
      });
    assert.equal(joinRes.status, 201);

    const createdPayload = await createdPromise;
    assert.deepEqual(Object.keys(createdPayload).sort(), ['ticket']);
    assert.deepEqual(Object.keys(createdPayload.ticket).sort(), ['dateKey', 'status', 'tokenNumber']);
    assert.equal(createdPayload.ticket.tokenNumber, 1);
    assert.equal(createdPayload.ticket.status, 'waiting');

    const updatedPromise = waitForEvent(publicSocket, 'ticket:updated');
    const callRes = await request(app)
      .post('/api/queue/call-next')
      .set('Authorization', `Bearer ${owner.token}`);
    assert.equal(callRes.status, 200);

    const updatedPayload = await updatedPromise;
    assert.deepEqual(Object.keys(updatedPayload).sort(), ['ticket']);
    assert.deepEqual(Object.keys(updatedPayload.ticket).sort(), ['dateKey', 'status', 'tokenNumber']);
    assert.equal(updatedPayload.ticket.tokenNumber, 1);
    assert.equal(updatedPayload.ticket.status, 'serving');
  });

  it('updates ticket 2 positionAhead after call-next and completion of ticket 1 with serverTime', async () => {
    const owner = await registerBusiness('ticketroom');

    const t1Join = await request(app)
      .post(`/api/public/businesses/${owner.business.slug}/tickets`)
      .send({
        joinCode: owner.business.joinCode,
        customerName: 'First',
        customerPhone: '+923004000001'
      });
    const t2Join = await request(app)
      .post(`/api/public/businesses/${owner.business.slug}/tickets`)
      .send({
        joinCode: owner.business.joinCode,
        customerName: 'Second',
        customerPhone: '+923004000002'
      });
    assert.equal(t1Join.status, 201);
    assert.equal(t2Join.status, 201);
    assert.equal(t2Join.body.ticket.positionAhead, 1);

    const t2Socket = await connectClient(baseUrl);
    openClients.push(t2Socket);

    const joinAck = await t2Socket.timeout(5000).emitWithAck('ticket:join', {
      slug: owner.business.slug,
      publicToken: t2Join.body.ticket.publicToken
    });
    assert.equal(joinAck.ok, true);
    assert.equal(joinAck.ticket.tokenNumber, 2);
    assert.equal(joinAck.ticket.positionAhead, 1);

    // Call ticket 1 -> ticket 2 becomes positionAhead 0
    const afterCallNextPromise = waitForEvent(t2Socket, 'ticket:updated');
    const call1 = await request(app)
      .post('/api/queue/call-next')
      .set('Authorization', `Bearer ${owner.token}`);
    assert.equal(call1.status, 200);
    const ticket1Id = call1.body.ticket.id;

    const afterCallNext = await afterCallNextPromise;
    assert.equal(afterCallNext.ticket.tokenNumber, 2);
    assert.equal(afterCallNext.ticket.status, 'waiting');
    assert.equal(afterCallNext.ticket.positionAhead, 0);
    assert.equal(afterCallNext.ticket.estimatedWaitMinutes, 0);
    assert.equal(typeof afterCallNext.serverTime, 'string');
    assert.ok(!Number.isNaN(Date.parse(afterCallNext.serverTime)));

    // Complete ticket 1 -> ticket 2 still positionAhead 0 with serverTime
    const afterCompletePromise = waitForEvent(t2Socket, 'ticket:updated');
    const complete1 = await request(app)
      .patch(`/api/queue/tickets/${ticket1Id}/status`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ status: 'completed' });
    assert.equal(complete1.status, 200);

    const afterComplete = await afterCompletePromise;
    assert.equal(afterComplete.ticket.positionAhead, 0);
    assert.equal(typeof afterComplete.serverTime, 'string');
  });

  it('fires ticket:near exactly once per ticket when positionAhead <= 2', async () => {
    const owner = await registerBusiness('near');

    // Create 3 staff tickets ahead, then public ticket #4 (starts at positionAhead = 3)
    for (let i = 1; i <= 3; i += 1) {
      const r = await request(app)
        .post('/api/queue/tickets')
        .set('Authorization', `Bearer ${owner.token}`)
        .send({ customerName: `Ahead ${i}` });
      assert.equal(r.status, 201);
    }

    const t4Join = await request(app)
      .post(`/api/public/businesses/${owner.business.slug}/tickets`)
      .send({
        joinCode: owner.business.joinCode,
        customerName: 'Fourth',
        customerPhone: '+923004000003'
      });
    assert.equal(t4Join.status, 201);
    assert.equal(t4Join.body.ticket.positionAhead, 3);

    const t4Socket = await connectClient(baseUrl);
    openClients.push(t4Socket);

    const ack = await t4Socket.timeout(5000).emitWithAck('ticket:join', {
      slug: owner.business.slug,
      publicToken: t4Join.body.ticket.publicToken
    });
    assert.equal(ack.ok, true);

    const nearEvents = [];
    t4Socket.on('ticket:near', (payload) => nearEvents.push(payload));

    // Call #1 -> #4 drops to positionAhead = 2 -> ticket:near fires
    const nearPromise = waitForEvent(t4Socket, 'ticket:near');
    await request(app).post('/api/queue/call-next').set('Authorization', `Bearer ${owner.token}`);
    const nearPayload = await nearPromise;
    assert.equal(nearPayload.ticket.tokenNumber, 4);
    assert.equal(nearPayload.ticket.positionAhead, 2);

    // Call #2 -> #4 drops to positionAhead = 1 -> ticket:near must NOT fire again
    const updatePromise = waitForEvent(
      t4Socket,
      'ticket:updated',
      (p) => p.ticket.positionAhead === 1
    );
    await request(app).post('/api/queue/call-next').set('Authorization', `Bearer ${owner.token}`);
    await updatePromise;

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(nearEvents.length, 1);
  });

  it('rejects wrong publicToken, cross-business ticket join, invalid payload, and >3 public rooms via ack', async () => {
    const bizA = await registerBusiness('ackA');
    const bizB = await registerBusiness('ackB');

    const joinA = await request(app)
      .post(`/api/public/businesses/${bizA.business.slug}/tickets`)
      .send({
        joinCode: bizA.business.joinCode,
        customerName: 'Customer A',
        customerPhone: '+923004000004'
      });
    const tokenA = joinA.body.ticket.publicToken;

    const pubSocket = await connectClient(baseUrl);
    openClients.push(pubSocket);

    const wrongAck = await pubSocket.timeout(5000).emitWithAck('ticket:join', {
      slug: bizA.business.slug,
      publicToken: 'wrong-token-value'
    });
    assert.equal(wrongAck.error.code, 'NOT_FOUND');

    const crossAck = await pubSocket.timeout(5000).emitWithAck('ticket:join', {
      slug: bizB.business.slug,
      publicToken: tokenA
    });
    assert.equal(crossAck.error.code, 'NOT_FOUND');

    const strictAck = await pubSocket.timeout(5000).emitWithAck('queue:join_public', {
      slug: bizA.business.slug,
      extra: 'not-allowed'
    });
    assert.equal(strictAck.error.code, 'VALIDATION_ERROR');

    // Join 3 valid rooms, 4th must fail
    const bizC = await registerBusiness('ackC');
    const bizD = await registerBusiness('ackD');
    assert.deepEqual(
      await pubSocket.timeout(5000).emitWithAck('queue:join_public', { slug: bizA.business.slug }),
      { ok: true }
    );
    assert.deepEqual(
      await pubSocket.timeout(5000).emitWithAck('queue:join_public', { slug: bizB.business.slug }),
      { ok: true }
    );
    assert.deepEqual(
      await pubSocket.timeout(5000).emitWithAck('queue:join_public', { slug: bizC.business.slug }),
      { ok: true }
    );
    const fourthAck = await pubSocket
      .timeout(5000)
      .emitWithAck('queue:join_public', { slug: bizD.business.slug });
    assert.equal(fourthAck.error.code, 'FORBIDDEN');
  });

  it('rejects invalid or expired JWT in handshake, disconnects on expiry, and hides staff events from no-token sockets', async () => {
    const owner = await registerBusiness('jwtreject');

    await assert.rejects(() => connectClient(baseUrl, 'not-a-valid-jwt'), /UNAUTHORIZED/);
    await assert.rejects(() => connectClient(baseUrl, ''), /UNAUTHORIZED/);

    const expiredJwt = jwt.sign(
      { sub: owner.user.id, businessId: owner.business.id, role: 'owner' },
      env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: -10 }
    );
    await assert.rejects(() => connectClient(baseUrl, expiredJwt), /UNAUTHORIZED/);

    // Short-lived JWT auto-disconnects when expired
    const shortJwt = jwt.sign(
      { sub: owner.user.id, businessId: owner.business.id, role: 'owner' },
      env.JWT_SECRET,
      { algorithm: 'HS256', expiresIn: 1 }
    );
    const shortSocket = await connectClient(baseUrl, shortJwt);
    openClients.push(shortSocket);
    const reason = await waitForDisconnect(shortSocket, 3000);
    assert.equal(reason, 'io server disconnect');

    // No-token socket never receives staff events
    const noTokenSocket = await connectClient(baseUrl);
    openClients.push(noTokenSocket);
    const receivedOnPublic = [];
    noTokenSocket.on('ticket:created', (p) => receivedOnPublic.push(p));

    const staffRes = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ customerName: 'Walkin Secret' });
    assert.equal(staffRes.status, 201);

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(receivedOnPublic.length, 0);
  });

  it("Business B's staff socket never receives Business A's events", async () => {
    const bizA = await registerBusiness('isoA');
    const bizB = await registerBusiness('isoB');

    const socketB = await connectClient(baseUrl, bizB.token);
    openClients.push(socketB);
    const receivedByB = [];
    socketB.on('ticket:created', (p) => receivedByB.push(p));
    socketB.on('ticket:updated', (p) => receivedByB.push(p));

    await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${bizA.token}`)
      .send({ customerName: 'Patient A' });

    await new Promise((r) => setTimeout(r, 150));
    assert.equal(receivedByB.length, 0);
  });

  it('disconnects active staff sockets when staff user is deactivated', async () => {
    const owner = await registerBusiness('deactivate');
    const createStaff = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Active Staff',
        email: `act-${Date.now()}@example.com`,
        password: 'StaffPassword123!'
      });
    assert.equal(createStaff.status, 201);
    const staffId = createStaff.body.user.id;

    const staffLogin = await request(app).post('/api/auth/login').send({
      email: createStaff.body.user.email,
      password: 'StaffPassword123!'
    });
    assert.equal(staffLogin.status, 200);

    const staffSocket = await connectClient(baseUrl, staffLogin.body.token);
    openClients.push(staffSocket);
    assert.equal(staffSocket.connected, true);

    const disconnectPromise = waitForDisconnect(staffSocket);
    const patchRes = await request(app)
      .patch(`/api/staff/${staffId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ isActive: false });
    assert.equal(patchRes.status, 200);

    const reason = await disconnectPromise;
    assert.equal(reason, 'io server disconnect');
  });

  it('triggers per-IP connection rate limit with RATE_LIMITED error', async () => {
    const rlApp = createApp();
    const rlServer = http.createServer(rlApp);
    const rlIo = initSocketServer(rlServer, rlApp, { connectionRateLimitMax: 3 });

    await new Promise((resolve) => rlServer.listen(0, '127.0.0.1', resolve));
    const rlUrl = `http://127.0.0.1:${rlServer.address().port}`;
    const clients = [];

    try {
      for (let i = 0; i < 3; i += 1) {
        const c = await connectClient(rlUrl);
        clients.push(c);
      }

      await assert.rejects(() => connectClient(rlUrl), /RATE_LIMITED/);
    } finally {
      for (const c of clients) c.disconnect();
      rlIo.close();
      setSocketServer(io);
      await new Promise((resolve) => rlServer.close(resolve));
    }
  });
});
