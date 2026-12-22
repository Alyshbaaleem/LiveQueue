import assert from 'node:assert/strict';
import { after, before, beforeEach, describe, it } from 'node:test';
import dotenv from 'dotenv';
import request from 'supertest';

dotenv.config({ path: new URL('../.env', import.meta.url), quiet: true });

process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  process.env.JWT_SECRET = 'test-only-jwt-secret-at-least-32-characters-long';
}

const [{ connectDB, disconnectDB }, { loadEnv }, { createApp }, { Business }, { User }, { Ticket }, { Counter }, { registerBusinessAndOwner }, { slugifyBusinessName }, { isValidTimeZone }] =
  await Promise.all([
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
  });
});

const mongoTestUri = process.env.MONGODB_TEST_URI;

describe('Phase 1 Auth & Multi-Tenancy Integration Tests (Atlas Test DB)', { skip: !mongoTestUri }, () => {
  let app;

  before(async () => {
    await connectDB(mongoTestUri);
    await Promise.all([Business.init(), User.init(), Ticket.init(), Counter.init()]);
    app = createApp();
  });

  beforeEach(async () => {
    await Promise.all([
      User.deleteMany({}),
      Business.deleteMany({}),
      Ticket.deleteMany({}),
      Counter.deleteMany({})
    ]);
  });

  after(async () => {
    await Promise.all([
      User.deleteMany({}),
      Business.deleteMany({}),
      Ticket.deleteMany({}),
      Counter.deleteMany({})
    ]);
    await disconnectDB();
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

  it('enforces tenant isolation: Business A owner cannot read or modify Business B staff', async () => {
    const ownerA = await registerOwner({ businessName: 'Clinic Alpha', email: 'ownerA@example.com' });
    const ownerB = await registerOwner({ businessName: 'Clinic Beta', email: 'ownerB@example.com' });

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
    assert.equal(listARes.body.staff[0].email, 'ownerA@example.com');

    const patchRes = await request(app)
      .patch(`/api/staff/${staffBId}`)
      .set('Authorization', `Bearer ${ownerA.token}`)
      .send({ isActive: false });
    assert.equal(patchRes.status, 404);
    assert.equal(patchRes.body.error.code, 'NOT_FOUND');

    const verifyB = await User.findById(staffBId);
    assert.equal(verifyB.isActive, true);
  });

  it('rejects a deactivated user old JWT immediately and returns generic 401 on login', async () => {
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

  it('prevents staff from calling owner-only routes', async () => {
    const owner = await registerOwner({ email: 'owner2@example.com' });
    await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${owner.token}`)
      .send({
        name: 'Front Desk',
        email: 'desk@example.com',
        password: 'StaffPassword123!'
      });

    const staffLogin = await request(app).post('/api/auth/login').send({
      email: 'desk@example.com',
      password: 'StaffPassword123!'
    });
    const staffToken = staffLogin.body.token;

    const getStaff = await request(app).get('/api/staff').set('Authorization', `Bearer ${staffToken}`);
    assert.equal(getStaff.status, 403);

    const postStaff = await request(app)
      .post('/api/staff')
      .set('Authorization', `Bearer ${staffToken}`)
      .send({ name: 'Hacker', email: 'h@example.com', password: 'StrongPassword123!' });
    assert.equal(postStaff.status, 403);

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
});
