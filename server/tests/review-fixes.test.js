import assert from 'node:assert/strict';
import http from 'node:http';
import { after, before, beforeEach, describe, it } from 'node:test';
import dotenv from 'dotenv';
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
  const parsedTest = new URL(testUri);
  const testDbName = parsedTest.pathname.replace(/^\//, '').split('/')[0];
  if (!testDbName || !testDbName.endsWith('_test')) {
    throw new Error(`Refusing to run tests: MONGODB_TEST_URI database "${testDbName}" must end in "_test".`);
  }
  if (devUri && devUri.trim()) {
    const parsedDev = new URL(devUri);
    const devDbName = parsedDev.pathname.replace(/^\//, '').split('/')[0];
    if (parsedTest.host === parsedDev.host && testDbName === devDbName) {
      throw new Error('Refusing to run tests: MONGODB_TEST_URI targets the same database as MONGODB_URI.');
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
  { env, loadEnv },
  { createApp },
  { Business },
  { User },
  { Ticket },
  { Counter },
  { registerBusinessAndOwner },
  { ensureDailyRollover },
  socketsMod
] = await Promise.all([
  import('../src/config/db.js'),
  import('../src/config/env.js'),
  import('../src/app.js'),
  import('../src/models/Business.js'),
  import('../src/models/User.js'),
  import('../src/models/Ticket.js'),
  import('../src/models/Counter.js'),
  import('../src/services/auth.service.js'),
  import('../src/services/queue.service.js'),
  import('../src/sockets/index.js')
]);

const { initSocketServer, createConnectionRateLimiter } = socketsMod;
const { setSocketServer } = await import('../src/sockets/emitter.js');

function connectSocket(url, options = {}) {
  return new Promise((resolve, reject) => {
    const client = ioClient(url, {
      reconnection: false,
      transports: ['websocket'],
      ...options
    });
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

describe('Review Fixes TDD Suite (Fixes 1-5)', () => {
  let app;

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
    await connectDB(process.env.MONGODB_TEST_URI);
    await Promise.all([Business.init(), User.init(), Ticket.init(), Counter.init()]);
    await Promise.all([
      Business.syncIndexes(),
      User.syncIndexes(),
      Ticket.syncIndexes(),
      Counter.syncIndexes()
    ]);
    app = createApp();
  });

  beforeEach(async () => {
    await clearTestCollections();
  });

  after(async () => {
    if (mongoose.connection.readyState === 1) {
      await clearTestCollections();
      await disconnectDB();
    }
  });

  async function registerOwner(label) {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        businessName: `Fix Clinic ${label} ${Date.now()}`,
        businessType: 'clinic',
        timezone: 'Asia/Karachi',
        ownerName: `Owner ${label}`,
        email: `fix-${label}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
        password: 'StrongPassword123!'
      });
    assert.equal(res.status, 201);
    return res.body;
  }

  it('FIX 1: hashes password BEFORE creating Business so hash failure creates zero Business docs', async () => {
    let businessCreateCalls = 0;
    const fakeBusinessModel = {
      async create(doc) {
        businessCreateCalls += 1;
        return { _id: '65f000000000000000000099', ...doc };
      },
      async deleteOne() {}
    };
    const fakeUserModel = {
      findOne() {
        return { lean: async () => null };
      },
      async create() {
        throw new Error('Should not reach User.create');
      }
    };

    await assert.rejects(
      () =>
        registerBusinessAndOwner(
          {
            businessName: 'HashFail Clinic',
            businessType: 'clinic',
            timezone: 'Asia/Karachi',
            avgServiceMinutes: 10,
            ownerName: 'Dr. Hash',
            email: 'hashfail@example.com',
            password: 'StrongPassword123!'
          },
          {
            BusinessModel: fakeBusinessModel,
            UserModel: fakeUserModel,
            hashPassword: async () => {
              throw new Error('Simulated bcrypt failure');
            }
          }
        ),
      /Simulated bcrypt failure/
    );

    assert.equal(businessCreateCalls, 0);
  });

  it('FIX 2: canonicalizes phone to +digits, enforces cross-format 409, and shares rate-limit bucket', async () => {
    const owner = await registerOwner('phonecanon');
    const { slug, joinCode } = owner.business;

    // Public join with '+923001112233' stores canonical '+923001112233'
    const first = await request(app)
      .post(`/api/public/businesses/${slug}/tickets`)
      .send({ joinCode, customerName: 'One', customerPhone: '+923001112233' });
    assert.equal(first.status, 201);

    const saved = await Ticket.findOne({ businessId: owner.business.id, tokenNumber: 1 }).lean();
    assert.equal(saved.customerPhone, '+923001112233');

    // Public join with '923001112233' (no +) conflicts 409
    const dupPublic = await request(app)
      .post(`/api/public/businesses/${slug}/tickets`)
      .send({ joinCode, customerName: 'Two', customerPhone: '923001112233' });
    assert.equal(dupPublic.status, 409);

    // Staff walk-in with '923001112233' also conflicts 409 against public '+923001112233'
    const dupStaff = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ customerName: 'Three', customerPhone: '923001112233' });
    assert.equal(dupStaff.status, 409);

    // Different number succeeds and is stored canonical with leading '+'
    const diff = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ customerName: 'Four', customerPhone: '923009998877' });
    assert.equal(diff.status, 201);
    assert.equal(diff.body.ticket.customerPhone, '+923009998877');

    // Local '03xx' number is rejected with 400
    const localReject = await request(app)
      .post(`/api/public/businesses/${slug}/tickets`)
      .send({ joinCode, customerName: 'Local', customerPhone: '03001112233' });
    assert.equal(localReject.status, 400);

    // Phone rate-limit bucket (5/15m) is shared between '+923001112233' and '923001112233'
    // Already sent 2 public requests for this phone (first 201 + dupPublic 409); send 3 more, 6th must 429
    for (let i = 0; i < 3; i += 1) {
      const r = await request(app)
        .post(`/api/public/businesses/${slug}/tickets`)
        .send({ joinCode, customerName: `Mix ${i}`, customerPhone: i % 2 === 0 ? '+923001112233' : '923001112233' });
      assert.equal(r.status, 409);
    }
    const sixth = await request(app)
      .post(`/api/public/businesses/${slug}/tickets`)
      .send({ joinCode, customerName: 'Sixth', customerPhone: '923001112233' });
    assert.equal(sixth.status, 429);
  });

  it('FIX 3: rollover does not advance lastRolloverDateKey if Ticket.updateMany throws, and next request cancels stale tickets', async () => {
    const owner = await registerOwner('rolloverfail');
    const business = await Business.findById(owner.business.id);
    const yesterday = '2026-12-01';

    await Business.updateOne({ _id: business._id }, { $set: { lastRolloverDateKey: yesterday } });
    business.lastRolloverDateKey = yesterday;

    const staleTicket = await Ticket.create({
      businessId: business._id,
      dateKey: yesterday,
      tokenNumber: 1,
      customerName: 'Stale',
      source: 'staff',
      status: 'waiting'
    });

    const originalUpdateMany = Ticket.updateMany.bind(Ticket);
    Ticket.updateMany = async () => {
      throw new Error('Simulated updateMany failure');
    };

    try {
      await assert.rejects(() => ensureDailyRollover(business), /Simulated updateMany failure/);
    } finally {
      Ticket.updateMany = originalUpdateMany;
    }

    const bizAfterFailure = await Business.findById(business._id);
    assert.equal(bizAfterFailure.lastRolloverDateKey, yesterday);

    // Next request must still run rollover and cancel stale ticket
    await ensureDailyRollover(bizAfterFailure);
    const ticketAfterRecovery = await Ticket.findById(staleTicket._id);
    const bizAfterRecovery = await Business.findById(business._id);
    assert.equal(ticketAfterRecovery.status, 'cancelled');
    assert.notEqual(bizAfterRecovery.lastRolloverDateKey, yesterday);
  });

  it('FIX 4: validates TRUST_PROXY_HOPS, uses hops/rightmost XFF on sockets, and prunes expired rate-limit entries', async () => {
    const defaultEnv = loadEnv({
      NODE_ENV: 'development',
      MONGODB_URI: 'mongodb://localhost/x',
      JWT_SECRET: 'a'.repeat(32)
    });
    assert.equal(defaultEnv.TRUST_PROXY_HOPS, 0);
    assert.equal(app.get('trust proxy'), env.TRUST_PROXY_HOPS);

    const proxyEnv = loadEnv({
      NODE_ENV: 'production',
      MONGODB_URI: 'mongodb://localhost/x',
      JWT_SECRET: 'a'.repeat(32),
      CORS_ORIGIN: 'https://app.example.com',
      TRUST_PROXY_HOPS: '1'
    });
    assert.equal(proxyEnv.TRUST_PROXY_HOPS, 1);

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          MONGODB_URI: 'mongodb://localhost/x',
          JWT_SECRET: 'a'.repeat(32)
        }),
      /CORS_ORIGIN/
    );

    assert.throws(
      () =>
        loadEnv({
          NODE_ENV: 'production',
          MONGODB_URI: 'mongodb://localhost/x',
          JWT_SECRET: 'a'.repeat(32),
          CORS_ORIGIN: 'https://app.example.com',
          TRUST_PROXY_HOPS: '-1'
        }),
      /Invalid environment configuration/
    );

    // Test hops = 0 ignores forged X-Forwarded-For
    const srv0 = http.createServer();
    const io0 = initSocketServer(srv0, null, { connectionRateLimitMax: 2, trustProxyHops: 0 });
    await new Promise((r) => srv0.listen(0, '127.0.0.1', r));
    const url0 = `http://127.0.0.1:${srv0.address().port}`;
    const c0 = [];
    try {
      c0.push(await connectSocket(url0, { extraHeaders: { 'x-forwarded-for': '1.1.1.1' } }));
      c0.push(await connectSocket(url0, { extraHeaders: { 'x-forwarded-for': '2.2.2.2' } }));
      await assert.rejects(
        () => connectSocket(url0, { extraHeaders: { 'x-forwarded-for': '3.3.3.3' } }),
        /RATE_LIMITED/
      );
    } finally {
      c0.forEach((c) => c.disconnect());
      io0.close();
      await new Promise((r) => srv0.close(r));
    }

    // Test hops = 1 reads 1st from right, ignoring forged leftmost XFF
    const srv1 = http.createServer();
    const io1 = initSocketServer(srv1, null, { connectionRateLimitMax: 2, trustProxyHops: 1 });
    await new Promise((r) => srv1.listen(0, '127.0.0.1', r));
    const url1 = `http://127.0.0.1:${srv1.address().port}`;
    const c1 = [];
    try {
      c1.push(await connectSocket(url1, { extraHeaders: { 'x-forwarded-for': '1.1.1.1, 10.20.30.40' } }));
      c1.push(await connectSocket(url1, { extraHeaders: { 'x-forwarded-for': '2.2.2.2, 10.20.30.40' } }));
      await assert.rejects(
        () => connectSocket(url1, { extraHeaders: { 'x-forwarded-for': '3.3.3.3, 10.20.30.40' } }),
        /RATE_LIMITED/
      );
    } finally {
      c1.forEach((c) => c.disconnect());
      io1.close();
      await new Promise((r) => srv1.close(r));
    }

    // Expired entries pruned automatically
    assert.equal(typeof createConnectionRateLimiter, 'function');
    const limiter = createConnectionRateLimiter(5, 40, { trustProxyHops: 0, pruneIntervalMs: 30 });
    try {
      limiter({ handshake: { headers: {}, address: '127.0.0.1' } }, () => {});
      assert.equal(limiter.hitsByIp.size, 1);
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(limiter.hitsByIp.size, 0);
    } finally {
      limiter.stop();
    }
  });

  it('FIX 5: enforces WebSocket allowRequest Origin allowlist while allowing no-Origin clients', async () => {
    const srv = http.createServer();
    const io = initSocketServer(srv, null, { connectionRateLimitMax: 20 });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const url = `http://127.0.0.1:${srv.address().port}`;

    try {
      const allowedOrigin = env.allowedOrigins[0];
      const okOriginSocket = await connectSocket(url, {
        extraHeaders: { Origin: allowedOrigin }
      });
      okOriginSocket.disconnect();

      const noOriginSocket = await connectSocket(url);
      noOriginSocket.disconnect();

      await assert.rejects(
        () => connectSocket(url, { extraHeaders: { Origin: 'https://evil.example.com' } }),
        /websocket error|xhr poll error|Origin/i
      );
    } finally {
      io.close();
      setSocketServer(null);
      await new Promise((r) => srv.close(r));
    }
  });
});
