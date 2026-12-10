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
  { getEstimatedWaitMinutes, getPositionAhead },
  { getDateKey }
] = await Promise.all([
  import('../src/config/db.js'),
  import('../src/app.js'),
  import('../src/models/Business.js'),
  import('../src/models/User.js'),
  import('../src/models/Ticket.js'),
  import('../src/models/Counter.js'),
  import('../src/services/queue.service.js'),
  import('../src/utils/dateKey.js')
]);

const mongoTestUri = process.env.MONGODB_TEST_URI;

describe('Phase 2 Queue Core Integration Tests (Atlas Test DB)', () => {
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

  async function setupBusinessWithStaff(label = 'a') {
    const ownerRes = await request(app)
      .post('/api/auth/register')
      .send({
        businessName: `Clinic ${label}`,
        businessType: 'clinic',
        timezone: 'Asia/Karachi',
        avgServiceMinutes: 10,
        ownerName: `Owner ${label}`,
        email: `owner-${label}-${Date.now()}@example.com`,
        password: 'StrongPassword123!'
      });
    assert.equal(ownerRes.status, 201);

    const staffEmail = `staff-${label}-${Date.now()}@example.com`;
    const staffCreateRes = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${ownerRes.body.token}`)
      .send({
        name: `Staff ${label}`,
        email: staffEmail,
        password: 'StaffPassword123!'
      });
    assert.equal(staffCreateRes.status, 201);

    const staffLoginRes = await request(app).post('/api/auth/login').send({
      email: staffEmail,
      password: 'StaffPassword123!'
    });
    assert.equal(staffLoginRes.status, 200);

    return {
      ownerToken: ownerRes.body.token,
      staffToken: staffLoginRes.body.token,
      business: ownerRes.body.business,
      staffUser: staffLoginRes.body.user
    };
  }

  it('20 parallel token creations for one business produce 20 unique, consecutive tokenNumbers', async () => {
    const { staffToken } = await setupBusinessWithStaff('parallel20');

    const responses = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        request(app)
          .post('/api/queue/tickets')
          .set('Authorization', `Bearer ${staffToken}`)
          .send({ customerName: `Walkin ${i + 1}` })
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

  it('parallel call-next calls never serve the same ticket twice', async () => {
    const { staffToken } = await setupBusinessWithStaff('callnext');

    for (let i = 1; i <= 5; i += 1) {
      const created = await request(app)
        .post('/api/queue/tickets')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ customerName: `Patient ${i}` });
      assert.equal(created.status, 201);
    }

    const results = await Promise.all(
      Array.from({ length: 7 }, () =>
        request(app).post('/api/queue/call-next').set('Authorization', `Bearer ${staffToken}`)
      )
    );

    const ok = results.filter((r) => r.status === 200);
    const notFound = results.filter((r) => r.status === 404);
    assert.equal(ok.length, 5);
    assert.equal(notFound.length, 2);

    const servedTokens = ok.map((r) => r.body.ticket.tokenNumber).sort((a, b) => a - b);
    assert.deepEqual(servedTokens, [1, 2, 3, 4, 5]);
  });

  it('double PATCH to the same transition returns one 200 and one 409', async () => {
    const { staffToken } = await setupBusinessWithStaff('doublepatch');

    const created = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ customerName: 'Concurrent Patient' });
    assert.equal(created.status, 201);
    const ticketId = created.body.ticket.id;

    const [r1, r2] = await Promise.all([
      request(app)
        .patch(`/api/queue/tickets/${ticketId}/status`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ status: 'serving' }),
      request(app)
        .patch(`/api/queue/tickets/${ticketId}/status`)
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ status: 'serving' })
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);
  });

  it("Business B's staff cannot read or change Business A's tickets (404)", async () => {
    const bizA = await setupBusinessWithStaff('A');
    const bizB = await setupBusinessWithStaff('B');

    const createdA = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${bizA.staffToken}`)
      .send({ customerName: 'Secret Patient A' });
    assert.equal(createdA.status, 201);
    const ticketAId = createdA.body.ticket.id;

    const listB = await request(app)
      .get('/api/queue/tickets')
      .set('Authorization', `Bearer ${bizB.staffToken}`);
    assert.equal(listB.status, 200);
    assert.equal(listB.body.total, 0);
    assert.deepEqual(listB.body.tickets, []);

    const patchB = await request(app)
      .patch(`/api/queue/tickets/${ticketAId}/status`)
      .set('Authorization', `Bearer ${bizB.staffToken}`)
      .send({ status: 'cancelled' });
    assert.equal(patchB.status, 404);
    assert.equal(patchB.body.error.code, 'NOT_FOUND');

    const callNextB = await request(app)
      .post('/api/queue/call-next')
      .set('Authorization', `Bearer ${bizB.staffToken}`);
    assert.equal(callNextB.status, 404);

    const checkA = await Ticket.findById(ticketAId);
    assert.equal(checkA.status, 'waiting');
  });

  it('enforces cap of 200 waiting tickets and returns 409 when full', async () => {
    const { staffToken, business } = await setupBusinessWithStaff('cap200');
    const todayKey = getDateKey(business.timezone);

    await Business.updateOne({ _id: business.id }, { $set: { lastRolloverDateKey: todayKey } });

    const bulkTickets = Array.from({ length: 200 }, (_, i) => ({
      businessId: business.id,
      dateKey: todayKey,
      tokenNumber: i + 1,
      customerName: `Queued ${i + 1}`,
      source: 'staff',
      status: 'waiting'
    }));
    await Ticket.insertMany(bulkTickets);
    await Counter.create({ businessId: business.id, dateKey: todayKey, seq: 200 });

    const overflowRes = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ customerName: 'Patient 201' });

    assert.equal(overflowRes.status, 409);
    assert.equal(overflowRes.body.error.code, 'CONFLICT');
  });

  it('returns 409 on duplicate active phone and allows multiple tickets without phone', async () => {
    const { staffToken } = await setupBusinessWithStaff('phone');

    const p1 = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ customerName: 'Ali', customerPhone: '+923001112233' });
    assert.equal(p1.status, 201);

    const pDup = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ customerName: 'Ali Duplicate', customerPhone: '+923001112233' });
    assert.equal(pDup.status, 409);
    assert.equal(pDup.body.error.code, 'CONFLICT');

    const noPhone1 = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ customerName: 'No Phone 1' });
    const noPhone2 = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ customerName: 'No Phone 2' });
    assert.equal(noPhone1.status, 201);
    assert.equal(noPhone2.status, 201);
  });

  it('rejects invalid transitions with 409 and prevents terminal states from moving', async () => {
    const { staffToken } = await setupBusinessWithStaff('transitions');

    const created = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ customerName: 'State Check' });
    const id = created.body.ticket.id;

    // waiting -> completed (invalid)
    const waitToComplete = await request(app)
      .patch(`/api/queue/tickets/${id}/status`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'completed' });
    assert.equal(waitToComplete.status, 409);

    // waiting -> no_show (invalid)
    const waitToNoShow = await request(app)
      .patch(`/api/queue/tickets/${id}/status`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'no_show' });
    assert.equal(waitToNoShow.status, 409);

    // waiting -> serving (valid)
    const callRes = await request(app)
      .patch(`/api/queue/tickets/${id}/status`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'serving' });
    assert.equal(callRes.status, 200);

    // serving -> waiting (removed, must return 409)
    const serveToWait = await request(app)
      .patch(`/api/queue/tickets/${id}/status`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'waiting' });
    assert.equal(serveToWait.status, 409);

    // serving -> no_show (terminal)
    const skipRes = await request(app)
      .patch(`/api/queue/tickets/${id}/status`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'no_show' });
    assert.equal(skipRes.status, 200);
    assert.equal(skipRes.body.ticket.status, 'no_show');

    // terminal -> completed / serving (must return 409)
    const terminalMove = await request(app)
      .patch(`/api/queue/tickets/${id}/status`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ status: 'completed' });
    assert.equal(terminalMove.status, 409);
  });

  it('rollover cancels yesterday waiting/serving tickets once and pagination/wait helpers work', async () => {
    const { staffToken, business } = await setupBusinessWithStaff('rollover');
    const todayKey = getDateKey(business.timezone);
    const yesterdayKey = '2026-12-01';

    await Business.updateOne({ _id: business.id }, { $set: { lastRolloverDateKey: yesterdayKey } });

    const [oldWait, oldServe] = await Ticket.insertMany([
      {
        businessId: business.id,
        dateKey: yesterdayKey,
        tokenNumber: 1,
        customerName: 'Old Waiting',
        source: 'staff',
        status: 'waiting'
      },
      {
        businessId: business.id,
        dateKey: yesterdayKey,
        tokenNumber: 2,
        customerName: 'Old Serving',
        source: 'staff',
        status: 'serving',
        calledAt: new Date()
      }
    ]);

    // First request of new day triggers rollover once
    const firstList = await request(app)
      .get('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(firstList.status, 200);
    assert.equal(firstList.body.dateKey, todayKey);

    const updatedOldWait = await Ticket.findById(oldWait._id);
    const updatedOldServe = await Ticket.findById(oldServe._id);
    const updatedBiz = await Business.findById(business.id);

    assert.equal(updatedOldWait.status, 'cancelled');
    assert.ok(updatedOldWait.cancelledAt);
    assert.equal(updatedOldServe.status, 'cancelled');
    assert.ok(updatedOldServe.cancelledAt);
    assert.equal(updatedBiz.lastRolloverDateKey, todayKey);

    // Verify rollover does not re-run once lastRolloverDateKey === todayKey
    const sentinel = await Ticket.create({
      businessId: business.id,
      dateKey: yesterdayKey,
      tokenNumber: 99,
      customerName: 'Sentinel',
      source: 'staff',
      status: 'waiting'
    });
    const secondList = await request(app)
      .get('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(secondList.status, 200);
    const sentinelAfter = await Ticket.findById(sentinel._id);
    assert.equal(sentinelAfter.status, 'waiting');

    // Create 3 tickets today and verify pagination + positionAhead/estimatedWaitMinutes helpers
    for (let i = 1; i <= 3; i += 1) {
      const res = await request(app)
        .post('/api/queue/tickets')
        .set('Authorization', `Bearer ${staffToken}`)
        .send({ customerName: `Today ${i}` });
      assert.equal(res.status, 201);
    }

    const page2 = await request(app)
      .get('/api/queue/tickets?page=2&limit=2')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(page2.status, 200);
    assert.equal(page2.body.total, 3);
    assert.equal(page2.body.page, 2);
    assert.equal(page2.body.limit, 2);
    assert.equal(page2.body.tickets.length, 1);
    assert.equal(page2.body.tickets[0].tokenNumber, 3);

    const thirdTicket = await Ticket.findOne({ businessId: business.id, dateKey: todayKey, tokenNumber: 3 });
    const pos = await getPositionAhead({ businessId: business.id, dateKey: todayKey, ticket: thirdTicket });
    assert.equal(pos, 2);
    assert.equal(getEstimatedWaitMinutes({ positionAhead: pos, avgServiceMinutes: 10 }), 20);
  });

  it('a waiting ticket from yesterday with phone X does not block creating a ticket for phone X today', async () => {
    const { staffToken, business } = await setupBusinessWithStaff('ydayphone');
    const todayKey = getDateKey(business.timezone);
    const yesterdayKey = '2026-12-01';
    const phoneX = '+923009876543';

    await Business.updateOne({ _id: business.id }, { $set: { lastRolloverDateKey: todayKey } });

    await Ticket.create({
      businessId: business.id,
      dateKey: yesterdayKey,
      tokenNumber: 1,
      customerName: 'Yesterday Waiting',
      customerPhone: phoneX,
      source: 'staff',
      status: 'waiting'
    });

    const todayRes = await request(app)
      .post('/api/queue/tickets')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({
        customerName: 'Today Same Phone',
        customerPhone: phoneX
      });
    assert.equal(todayRes.status, 201);
    assert.equal(todayRes.body.ticket.dateKey, todayKey);
    assert.equal(todayRes.body.ticket.customerPhone, phoneX);
  });
});
