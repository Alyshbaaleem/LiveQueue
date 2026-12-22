import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import dotenv from 'dotenv';
import mongoose from 'mongoose';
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
  { createApp },
  { Business },
  { User },
  { Ticket },
  { Counter },
  { getDateKey },
  { hashPublicToken }
] = await Promise.all([
  import('../src/config/db.js'),
  import('../src/app.js'),
  import('../src/models/Business.js'),
  import('../src/models/User.js'),
  import('../src/models/Ticket.js'),
  import('../src/models/Counter.js'),
  import('../src/utils/dateKey.js'),
  import('../src/utils/publicToken.js')
]);

const mongoTestUri = process.env.MONGODB_TEST_URI;

describe('Phase 3 Public Customer Flow Integration Tests (Atlas Test DB)', () => {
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

  async function registerBusiness(label = 'pub') {
    const res = await request(app)
      .post('/api/auth/register')
      .send({
        businessName: `Public Clinic ${label} ${Date.now()}`,
        businessType: 'clinic',
        timezone: 'Asia/Karachi',
        avgServiceMinutes: 10,
        ownerName: `Owner ${label}`,
        email: `pub-${label}-${Date.now()}-${Math.random().toString(16).slice(2)}@example.com`,
        password: 'StrongPassword123!'
      });
    assert.equal(res.status, 201);
    return {
      token: res.body.token,
      business: res.body.business
    };
  }

  it('rejects wrong joinCode with 403 and accepts correct joinCode with 201 + publicToken', async () => {
    const { business } = await registerBusiness('joincode');

    const badRes = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: 'WRONG1',
        customerName: 'Zoya',
        customerPhone: '+923001000001'
      });
    assert.equal(badRes.status, 403);
    assert.equal(badRes.body.error.code, 'FORBIDDEN');

    const okRes = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: business.joinCode,
        customerName: 'Zoya',
        customerPhone: '+923001000001'
      });
    assert.equal(okRes.status, 201);
    assert.equal(okRes.body.ticket.tokenNumber, 1);
    assert.equal(okRes.body.ticket.status, 'waiting');
    assert.equal(typeof okRes.body.ticket.publicToken, 'string');
    assert.ok(okRes.body.ticket.publicToken.length >= 40);
  });

  it('requires customerPhone on public join (400) and rejects duplicate active phone (409)', async () => {
    const { business } = await registerBusiness('reqphone');

    const missingPhone = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: business.joinCode,
        customerName: 'No Phone'
      });
    assert.equal(missingPhone.status, 400);
    assert.equal(missingPhone.body.error.code, 'VALIDATION_ERROR');

    const phone = '+923001000099';
    const first = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: business.joinCode,
        customerName: 'First Guest',
        customerPhone: phone
      });
    assert.equal(first.status, 201);

    const dup = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: business.joinCode,
        customerName: 'Second Guest',
        customerPhone: phone
      });
    assert.equal(dup.status, 409);
    assert.equal(dup.body.error.code, 'CONFLICT');
  });

  it('returns 403 when publicJoinEnabled=false, 404 for unknown slug, and 404 for inactive business', async () => {
    const { token, business } = await registerBusiness('toggle');

    const disableRes = await request(app)
      .patch('/api/business/public-join')
      .set('Authorization', `Bearer ${token}`)
      .send({ enabled: false });
    assert.equal(disableRes.status, 200);
    assert.equal(disableRes.body.publicJoinEnabled, false);

    const disabledJoin = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({ joinCode: business.joinCode, customerName: 'Blocked', customerPhone: '+923001000002' });
    assert.equal(disabledJoin.status, 403);
    assert.equal(disabledJoin.body.error.code, 'FORBIDDEN');

    const unknownRes = await request(app)
      .post('/api/public/businesses/does-not-exist-999/tickets')
      .send({ joinCode: 'AAAAAA', customerName: 'Ghost', customerPhone: '+923001000003' });
    assert.equal(unknownRes.status, 404);
    assert.equal(unknownRes.body.error.code, 'NOT_FOUND');

    await Business.updateOne({ _id: business.id }, { $set: { isActive: false, publicJoinEnabled: true } });

    const inactiveJoin = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({ joinCode: business.joinCode, customerName: 'Inactive', customerPhone: '+923001000004' });
    assert.equal(inactiveJoin.status, 404);

    const inactiveQueue = await request(app).get(`/api/public/businesses/${business.slug}/queue`);
    assert.equal(inactiveQueue.status, 404);
  });

  it('invalidates old joinCode immediately after rotation', async () => {
    const { token, business } = await registerBusiness('rotate');
    const oldCode = business.joinCode;

    const rotateRes = await request(app)
      .post('/api/business/join-code/rotate')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(rotateRes.status, 200);
    const newCode = rotateRes.body.joinCode;
    assert.notEqual(newCode, oldCode);

    const oldAttempt = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({ joinCode: oldCode, customerName: 'Old Code User', customerPhone: '+923001000005' });
    assert.equal(oldAttempt.status, 403);

    const newAttempt = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({ joinCode: newCode, customerName: 'New Code User', customerPhone: '+923001000005' });
    assert.equal(newAttempt.status, 201);
  });

  it('stores publicTokenHash only in DB and allows multiple staff tickets with no publicTokenHash', async () => {
    const { token, business } = await registerBusiness('hashonly');

    const joinRes = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({ joinCode: business.joinCode, customerName: 'Public Customer', customerPhone: '+923001000006' });
    assert.equal(joinRes.status, 201);

    const rawToken = joinRes.body.ticket.publicToken;
    const expectedHash = hashPublicToken(rawToken);

    const storedDoc = await Ticket.findOne({ businessId: business.id, source: 'public' })
      .select('+publicTokenHash')
      .lean();
    assert.equal(storedDoc.publicTokenHash, expectedHash);
    assert.equal(storedDoc.publicToken, undefined);
    assert.notEqual(storedDoc.publicTokenHash, rawToken);

    const staff1 = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({ customerName: 'Staff Walkin 1' });
    const staff2 = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${token}`)
      .send({ customerName: 'Staff Walkin 2' });
    assert.equal(staff1.status, 201);
    assert.equal(staff2.status, 201);

    const staffDocs = await Ticket.find({ businessId: business.id, source: 'staff' })
      .select('+publicTokenHash')
      .lean();
    assert.equal(staffDocs.length, 2);
    for (const doc of staffDocs) {
      assert.equal(doc.publicTokenHash, undefined);
    }
  });

  it('enforces X-Ticket-Token lookup and isolates tokens across businesses', async () => {
    const bizA = await registerBusiness('lookupA');
    const bizB = await registerBusiness('lookupB');

    const joinA = await request(app)
      .post(`/api/public/businesses/${bizA.business.slug}/tickets`)
      .send({ joinCode: bizA.business.joinCode, customerName: 'Token Owner A', customerPhone: '+923001000007' });
    assert.equal(joinA.status, 201);
    const tokenA = joinA.body.ticket.publicToken;

    const noHeader = await request(app).get(`/api/public/businesses/${bizA.business.slug}/ticket`);
    assert.equal(noHeader.status, 401);
    assert.equal(noHeader.body.error.code, 'UNAUTHORIZED');

    const wrongToken = await request(app)
      .get(`/api/public/businesses/${bizA.business.slug}/ticket`)
      .set('X-Ticket-Token', 'invalid-token-value');
    assert.equal(wrongToken.status, 404);

    const crossTenant = await request(app)
      .get(`/api/public/businesses/${bizB.business.slug}/ticket`)
      .set('X-Ticket-Token', tokenA);
    assert.equal(crossTenant.status, 404);

    const validLookup = await request(app)
      .get(`/api/public/businesses/${bizA.business.slug}/ticket`)
      .set('X-Ticket-Token', tokenA);
    assert.equal(validLookup.status, 200);
    assert.equal(validLookup.body.ticket.tokenNumber, 1);
    assert.equal(validLookup.body.ticket.status, 'waiting');
    assert.equal(validLookup.body.ticket.positionAhead, 0);
    assert.equal(validLookup.body.ticket.estimatedWaitMinutes, 0);
  });

  it('never leaks customerName, customerPhone, joinCode, or hash in any public response and caps nextTokens at 5', async () => {
    const { token, business } = await registerBusiness('nopii');
    const secretName = 'SensitiveCustomerName';
    const secretPhone = '+923007654321';

    const joinRes = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: business.joinCode,
        customerName: secretName,
        customerPhone: secretPhone
      });
    assert.equal(joinRes.status, 201);
    const publicToken = joinRes.body.ticket.publicToken;
    const tokenHash = hashPublicToken(publicToken);

    // Create 7 more waiting tickets and call ticket #1 to serving
    for (let i = 2; i <= 8; i += 1) {
      const r = await request(app)
        .post('/api/queue/tickets')
        .set('Authorization', `Bearer ${token}`)
        .send({ customerName: `SecretPerson${i}` });
      assert.equal(r.status, 201);
    }
    const callRes = await request(app)
      .post('/api/queue/call-next')
      .set('Authorization', `Bearer ${token}`);
    assert.equal(callRes.status, 200);

    const queueRes = await request(app).get(`/api/public/businesses/${business.slug}/queue`);
    assert.equal(queueRes.status, 200);
    assert.equal(queueRes.body.waitingCount, 7);
    assert.deepEqual(queueRes.body.nextTokens, [2, 3, 4, 5, 6]);
    assert.equal(queueRes.body.serving.length, 1);
    assert.equal(queueRes.body.serving[0].tokenNumber, 1);

    const lookupRes = await request(app)
      .get(`/api/public/businesses/${business.slug}/ticket`)
      .set('X-Ticket-Token', publicToken);
    assert.equal(lookupRes.status, 200);

    for (const payload of [joinRes.body, queueRes.body, lookupRes.body]) {
      const serialized = JSON.stringify(payload);
      assert.equal(serialized.includes(secretName), false);
      assert.equal(serialized.includes(secretPhone), false);
      assert.equal(serialized.includes(business.joinCode), false);
      assert.equal(serialized.includes(tokenHash), false);
      assert.equal(serialized.includes('customerName'), false);
      assert.equal(serialized.includes('customerPhone'), false);
      assert.equal(serialized.includes('joinCode'), false);
    }
  });

  it('20 parallel public joins produce 20 unique, consecutive tokenNumbers', async () => {
    const { business } = await registerBusiness('parallel20');

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        request(app)
          .post(`/api/public/businesses/${business.slug}/tickets`)
          .send({
            joinCode: business.joinCode,
            customerName: `Guest ${i + 1}`,
            customerPhone: `+92300200${String(1000 + i).padStart(4, '0')}`
          })
      )
    );

    for (const res of responses) {
      assert.equal(res.status, 201);
    }

    const tokenNumbers = responses.map((r) => r.body.ticket.tokenNumber).sort((a, b) => a - b);
    assert.deepEqual(
      tokenNumbers,
      Array.from({ length: 20 }, (_, i) => i + 1)
    );
  });

  it('enforces cap of 200 waiting and duplicate active phone same day (409)', async () => {
    const { business } = await registerBusiness('capphone');
    const todayKey = getDateKey(business.timezone);
    const phone = '+923005556677';

    const firstPhone = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: business.joinCode,
        customerName: 'Phone One',
        customerPhone: phone
      });
    assert.equal(firstPhone.status, 201);

    const dupPhone = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: business.joinCode,
        customerName: 'Phone Two',
        customerPhone: phone
      });
    assert.equal(dupPhone.status, 409);
    assert.equal(dupPhone.body.error.code, 'CONFLICT');

    // Fill remaining 199 waiting tickets to reach 200 cap
    const filler = Array.from({ length: 199 }, (_, i) => ({
      businessId: business.id,
      dateKey: todayKey,
      tokenNumber: i + 2,
      customerName: `Filler ${i + 2}`,
      source: 'public',
      status: 'waiting'
    }));
    await Ticket.insertMany(filler);
    await Counter.findOneAndUpdate(
      { businessId: business.id, dateKey: todayKey },
      { $set: { seq: 200 } },
      { upsert: true }
    );

    const overflow = await request(app)
      .post(`/api/public/businesses/${business.slug}/tickets`)
      .send({
        joinCode: business.joinCode,
        customerName: 'Overflow Guest',
        customerPhone: '+923005556688'
      });
    assert.equal(overflow.status, 409);
    assert.equal(overflow.body.error.code, 'CONFLICT');
  });

  it('returns 429 with standard error envelope when public join rate limit is exceeded', async () => {
    const { business } = await registerBusiness('ratelimit');

    const responses = [];
    for (let i = 0; i < 31; i += 1) {
      const res = await request(app)
        .post(`/api/public/businesses/${business.slug}/tickets`)
        .send({
          joinCode: 'BADCOD',
          customerName: `Attempt ${i}`,
          customerPhone: `+92300300${String(1000 + i).padStart(4, '0')}`
        });
      responses.push(res);
    }

    const rateLimited = responses.filter((r) => r.status === 429);
    assert.ok(rateLimited.length >= 1);
    assert.deepEqual(rateLimited[0].body, {
      error: {
        code: 'RATE_LIMITED',
        message: 'Too many requests, please try again later',
        details: []
      }
    });
  });
});
