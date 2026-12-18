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
  { loadEnv },
  { createApp },
  { Business },
  { User },
  { Ticket },
  { Counter },
  { registerBusinessAndOwner },
  { slugifyBusinessName },
  { isValidTimeZone }
] = await Promise.all([
  import('../src/config/db.js'),
  import('../src/config/env.js'),
  import('../src/app.js'),
  import('../src/models/Business.js'),
  import('../src/models/User.js'),
  import('../src/models/Ticket.js'),
  import('../src/models/Counter.js'),
  import('../src/services/auth.service.js'),
  import('../src/utils/slug.js'),
  import('../src/utils/dateKey.js')
]);

describe('Phase 1 Unit Checks', () => {
  it('refuses to load env when JWT_SECRET is missing or < 32 chars', () => {
    assert.throws(
      () => loadEnv({ NODE_ENV: 'production', MONGODB_URI: 'mongodb://localhost/x', JWT_SECRET: 'short' }),
      /JWT_SECRET/
    );
    assert.throws(
      () => loadEnv({ NODE_ENV: 'production', MONGODB_URI: 'mongodb://localhost/x' }),
      /Invalid environment configuration/
    );
  });

  it('validates IANA timezones and rejects abbreviations', () => {
    assert.equal(isValidTimeZone('Asia/Karachi'), true);
    assert.equal(isValidTimeZone('UTC'), true);
    assert.equal(isValidTimeZone('PKT'), false);
    assert.equal(isValidTimeZone('Mars/Olympus'), false);
  });

  it('falls back to biz-xxxx for empty or reserved slugs', () => {
    assert.match(slugifyBusinessName('!!!'), /^biz-[a-z0-9]{4}$/);
    assert.match(slugifyBusinessName('admin'), /^biz-[a-z0-9]{4}$/);
    assert.equal(slugifyBusinessName('CarePlus Clinic!'), 'careplus-clinic');
  });

  it('executes compensating delete when User.create fails during registration', async () => {
    const deletedIds = [];
    const fakeBusinessId = '65f000000000000000000001';

    const fakeBusinessModel = {
      async create(doc) {
        return { _id: fakeBusinessId, ...doc };
      },
      async deleteOne(filter) {
        deletedIds.push(filter._id);
      }
    };

    const fakeUserModel = {
      findOne() {
        return { lean: async () => null };
      },
      async create() {
        throw new Error('Simulated User.create failure');
      }
    };

    await assert.rejects(
      () =>
        registerBusinessAndOwner(
          {
            businessName: 'Rollback Clinic',
            businessType: 'clinic',
            timezone: 'Asia/Karachi',
            avgServiceMinutes: 10,
            ownerName: 'Dr. Test',
            email: 'rollback@example.com',
            password: 'StrongPassword123!'
          },
          { BusinessModel: fakeBusinessModel, UserModel: fakeUserModel }
        ),
      /Simulated User\.create failure/
    );

    assert.deepEqual(deletedIds, [fakeBusinessId]);
  });

  it('enforces 10kb JSON limit, Zod strict bodies, 401 auth check, and 404 envelope', async () => {
    const app = createApp();

    const oversized = await request(app)
      .post('/api/auth/login')
      .send({ email: 'a@b.com', password: 'x'.repeat(11 * 1024) });
    assert.equal(oversized.status, 413);
    assert.equal(oversized.body.error.code, 'VALIDATION_ERROR');

    const strictReject = await request(app).post('/api/auth/register').send({
      businessName: 'Strict Clinic',
      businessType: 'clinic',
      ownerName: 'Dr. Strict',
      email: 'strict@example.com',
      password: 'StrongPassword123!',
      role: 'owner'
    });
    assert.equal(strictReject.status, 400);
    assert.equal(strictReject.body.error.code, 'VALIDATION_ERROR');

    const noToken = await request(app).get('/api/staff');
    assert.equal(noToken.status, 401);
    assert.equal(noToken.body.error.code, 'UNAUTHORIZED');

    const notFound = await request(app).get('/api/nonexistent');
    assert.equal(notFound.status, 404);
    assert.equal(notFound.body.error.code, 'NOT_FOUND');

    const health = await request(app).get('/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, { ok: true });
  });
});

const mongoTestUri = process.env.MONGODB_TEST_URI;

describe('Phase 1 Auth & Multi-Tenancy Integration Tests (Atlas Test DB)', () => {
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

  async function registerOwner(overrides = {}) {
    const payload = {
      businessName: 'CarePlus Clinic',
      businessType: 'clinic',
      timezone: 'Asia/Karachi',
      ownerName: 'Dr. Sara',
      email: `sara+${Date.now()}${Math.random().toString(16).slice(2)}@example.com`,
      password: 'StrongPassword123!',
      ...overrides
    };
    const res = await request(app).post('/api/auth/register').send(payload);
    assert.equal(res.status, 201);
    return res.body;
  }

  it('enforces tenant isolation: Business A owner cannot read or PATCH Business B staff (404)', async () => {
    const ownerA = await registerOwner({ businessName: 'Clinic Alpha', email: 'ownera@example.com' });
    const ownerB = await registerOwner({ businessName: 'Clinic Beta', email: 'ownerb@example.com' });

    const staffBRes = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${ownerB.token}`)
      .send({
        name: 'Beta Staff',
        email: 'staffb@example.com',
        password: 'StaffPassword123!'
      });
    assert.equal(staffBRes.status, 201);
    const staffBId = staffBRes.body.user.id;

    const listARes = await request(app)
      .get('/api/staff')
      .set('Authorization', `Bearer ${ownerA.token}`);
    assert.equal(listARes.status, 200);
    assert.equal(listARes.body.staff.length, 1);
    assert.equal(listARes.body.staff[0].email, 'ownera@example.com');

    const patchRes = await request(app)
      .patch(`/api/staff/${staffBId}`)
      .set('Authorization', `Bearer ${ownerA.token}`)
      .send({ isActive: false });
    assert.equal(patchRes.status, 404);
    assert.equal(patchRes.body.error.code, 'NOT_FOUND');

    const verifyB = await User.findById(staffBId);
    assert.equal(verifyB.isActive, true);
  });

  it('rejects a deactivated staff old JWT immediately and returns generic 401 on login', async () => {
    const owner = await registerOwner({ email: 'owner@example.com' });

    const createStaffRes = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Ayesha',
        email: 'ayesha@example.com',
        password: 'StaffPassword123!'
      });
    assert.equal(createStaffRes.status, 201);
    const staffId = createStaffRes.body.user.id;

    const loginRes = await request(app).post('/api/auth/login').send({
      email: 'ayesha@example.com',
      password: 'StaffPassword123!'
    });
    assert.equal(loginRes.status, 200);
    assert.equal(loginRes.body.business.joinCode, undefined);

    const deactivateRes = await request(app)
      .patch(`/api/staff/${staffId}`)
      .set('Authorization', `Bearer ${owner.token}`)
      .send({ isActive: false });
    assert.equal(deactivateRes.status, 200);
    assert.equal(deactivateRes.body.user.isActive, false);

    const meRes = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${loginRes.body.token}`);
    assert.equal(meRes.status, 403);
    assert.equal(meRes.body.error.code, 'FORBIDDEN');

    const blockedLoginRes = await request(app).post('/api/auth/login').send({
      email: 'ayesha@example.com',
      password: 'StaffPassword123!'
    });
    assert.equal(blockedLoginRes.status, 401);
    assert.equal(blockedLoginRes.body.error.message, 'Invalid email or password');
  });

  it('prevents staff from calling owner-only routes (403)', async () => {
    const owner = await registerOwner({ email: 'owner2@example.com' });
    const createdStaff = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Front Desk',
        email: 'desk@example.com',
        password: 'StaffPassword123!'
      });
    assert.equal(createdStaff.status, 201);
    const staffId = createdStaff.body.user.id;

    const staffLogin = await request(app).post('/api/auth/login').send({
      email: 'desk@example.com',
      password: 'StaffPassword123!'
    });
    assert.equal(staffLogin.status, 200);
    const staffToken = staffLogin.body.token;

    const getStaff = await request(app).get('/api/staff').set('Authorization', `Bearer ${staffToken}`);
    assert.equal(getStaff.status, 403);

    const postStaff = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ name: 'Hacker', email: 'h@example.com', password: 'StrongPassword123!' });
    assert.equal(postStaff.status, 403);

    const patchStaff = await request(app)
      .patch(`/api/staff/${staffId}`)
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ isActive: false });
    assert.equal(patchStaff.status, 403);

    const rotate = await request(app)
      .post('/api/business/join-code/rotate')
      .set('Authorization', `Bearer ${staffToken}`);
    assert.equal(rotate.status, 403);

    const toggle = await request(app)
      .patch('/api/business/public-join')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ enabled: false });
    assert.equal(toggle.status, 403);
  });

  it('allows two staff tickets without phone and enforces partial unique indexes on Atlas', async () => {
    const owner = await registerOwner({ email: 'owner-tickets@example.com' });
    const businessId = owner.business.id;
    const dateKey = '2026-12-08';

    // Two staff tickets without customerPhone (both null/omitted) and without publicTokenHash
    const t1 = await Ticket.create({
      businessId,
      dateKey,
      tokenNumber: 1,
      customerName: 'Walk-in One',
      source: 'staff'
    });
    const t2 = await Ticket.create({
      businessId,
      dateKey,
      tokenNumber: 2,
      customerName: 'Walk-in Two',
      customerPhone: null,
      source: 'staff'
    });
    assert.equal(t1.tokenNumber, 1);
    assert.equal(t2.tokenNumber, 2);

    // Partial unique index on active phone must allow one active ticket and reject duplicate active phone
    const p1 = await Ticket.create({
      businessId,
      dateKey,
      tokenNumber: 3,
      customerName: 'Phone One',
      customerPhone: '+923001234567',
      source: 'staff'
    });
    await assert.rejects(
      () =>
        Ticket.create({
          businessId,
          dateKey,
          tokenNumber: 4,
          customerName: 'Phone Duplicate',
          customerPhone: '+923001234567',
          source: 'staff'
        }),
      (err) => err?.code === 11000
    );

    // Once completed, the same phone can hold a new active ticket
    await Ticket.updateOne({ _id: p1._id }, { $set: { status: 'completed', completedAt: new Date() } });
    const p2 = await Ticket.create({
      businessId,
      dateKey,
      tokenNumber: 5,
      customerName: 'Phone Rejoin',
      customerPhone: '+923001234567',
      source: 'staff'
    });
    assert.equal(p2.tokenNumber, 5);
  });

  it('returns 409 on duplicate email during registration and staff creation', async () => {
    const owner = await registerOwner({ businessName: 'Clinic One', email: 'dup@example.com' });

    const dupRegister = await request(app).post('/api/auth/register').send({
      businessName: 'Clinic Two',
      businessType: 'salon',
      timezone: 'Asia/Karachi',
      ownerName: 'Second Owner',
      email: 'DUP@example.com',
      password: 'StrongPassword123!'
    });
    assert.equal(dupRegister.status, 409);
    assert.equal(dupRegister.body.error.code, 'CONFLICT');

    const businessCount = await Business.countDocuments({});
    assert.equal(businessCount, 1);

    const dupStaff = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Dup Staff',
        email: 'dup@example.com',
        password: 'StaffPassword123!'
      });
    assert.equal(dupStaff.status, 409);
    assert.equal(dupStaff.body.error.code, 'CONFLICT');
  });

  it('executes compensating delete in MongoDB when User.create fails', async () => {
    const originalCreate = User.create.bind(User);
    User.create = async () => {
      throw new Error('DB insert failure');
    };

    try {
      const res = await request(app).post('/api/auth/register').send({
        businessName: 'Compensating Clinic',
        businessType: 'clinic',
        timezone: 'Asia/Karachi',
        ownerName: 'Dr. Fail',
        email: 'fail@example.com',
        password: 'StrongPassword123!'
      });
      assert.equal(res.status, 500);
      const count = await Business.countDocuments({});
      assert.equal(count, 0);
    } finally {
      User.create = originalCreate;
    }
  });

  it('rejects unknown body keys, >72-byte passwords, and invalid timezones', async () => {
    const unknownKeyRes = await request(app).post('/api/auth/register').send({
      businessName: 'Strict Clinic',
      businessType: 'clinic',
      ownerName: 'Dr. Strict',
      email: 'strict@example.com',
      password: 'StrongPassword123!',
      role: 'admin'
    });
    assert.equal(unknownKeyRes.status, 400);
    assert.equal(unknownKeyRes.body.error.code, 'VALIDATION_ERROR');

    const longPassRes = await request(app).post('/api/auth/register').send({
      businessName: 'Long Pass Clinic',
      businessType: 'clinic',
      ownerName: 'Dr. Long',
      email: 'long@example.com',
      password: 'a'.repeat(73)
    });
    assert.equal(longPassRes.status, 400);

    const badTzRes = await request(app).post('/api/auth/register').send({
      businessName: 'Bad TZ Clinic',
      businessType: 'clinic',
      timezone: 'PKT',
      ownerName: 'Dr. TZ',
      email: 'tz@example.com',
      password: 'StrongPassword123!'
    });
    assert.equal(badTzRes.status, 400);
  });

  it('includes joinCode on owner register/login/me and omits it on staff login and GET /api/auth/me', async () => {
    const owner = await registerOwner({ email: 'owner-joincode@example.com' });
    assert.equal(typeof owner.business.joinCode, 'string');
    assert.equal(owner.business.joinCode.length, 6);

    const ownerLogin = await request(app).post('/api/auth/login').send({
      email: 'owner-joincode@example.com',
      password: 'StrongPassword123!'
    });
    assert.equal(ownerLogin.status, 200);
    assert.equal(ownerLogin.body.business.joinCode, owner.business.joinCode);

    const ownerMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${ownerLogin.body.token}`);
    assert.equal(ownerMe.status, 200);
    assert.equal(ownerMe.body.business.joinCode, owner.business.joinCode);

    const staffCreate = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Staff NoCode',
        email: 'staff-nocode@example.com',
        password: 'StaffPassword123!'
      });
    assert.equal(staffCreate.status, 201);

    const staffLogin = await request(app).post('/api/auth/login').send({
      email: 'staff-nocode@example.com',
      password: 'StaffPassword123!'
    });
    assert.equal(staffLogin.status, 200);
    assert.equal('joinCode' in staffLogin.body.business, false);

    const staffMe = await request(app)
      .get('/api/auth/me')
      .set('Authorization', `Bearer ${staffLogin.body.token}`);
    assert.equal(staffMe.status, 200);
    assert.equal('joinCode' in staffMe.body.business, false);
  });
});
