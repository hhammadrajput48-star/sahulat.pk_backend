import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { Address, Category, User, WorkerProfile } from '../../src/models/index.js';
import { hashPassword } from '../../src/utils/password.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { PASSWORD, customerBody, makeApp, registerAgent, workerBody } from '../authHelpers.js';

const app = makeApp();
const oid = '507f1f77bcf86cd799439011';

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

const addressBody = (over = {}) => ({
  line1: 'House 12, Street 4',
  area: 'Gulshan-e-Iqbal',
  ...over,
});

describe('user profile (/users/me)', () => {
  it('returns and updates only the logged-in user own profile', async () => {
    const { agent } = await registerAgent(app);
    expect((await agent.get('/api/v1/users/me')).body.data.user.fullName).toBe('Ali Khan');
    const res = await agent.patch('/api/v1/users/me').send({ fullName: 'Ali Raza' });
    expect(res.status).toBe(200);
    expect(res.body.data.user.fullName).toBe('Ali Raza');
  });

  it('cannot change role, status, email, phone or verification flags', async () => {
    const { agent, user } = await registerAgent(app);
    for (const bad of [
      { role: 'admin' },
      { status: 'active' },
      { email: 'x@y.com' },
      { phone: '+923001234567' },
      { emailVerified: true },
      { adminPermissions: ['super'] },
    ]) {
      expect((await agent.patch('/api/v1/users/me').send(bad)).status).toBe(422);
    }
    const stored = await User.findById(user.id);
    expect(stored.role).toBe('customer');
    expect(stored.emailVerified).toBe(false);
  });

  it('rejects empty updates and markup in the name, and requires login', async () => {
    const { agent } = await registerAgent(app);
    expect((await agent.patch('/api/v1/users/me').send({})).status).toBe(422);
    expect(
      (await agent.patch('/api/v1/users/me').send({ fullName: '<img src=x onerror=alert(1)>' }))
        .status,
    ).toBe(422);
    expect((await request(app).get('/api/v1/users/me')).status).toBe(401);
  });

  it('has no route that exposes another user by id', async () => {
    const { agent } = await registerAgent(app);
    const other = await registerAgent(app);
    expect((await agent.get(`/api/v1/users/${other.user.id}`)).status).toBe(404);
  });
});

describe('addresses', () => {
  it('first address becomes the default; creating a default replaces it; only one default exists', async () => {
    const { agent, user } = await registerAgent(app);
    const first = (await agent.post('/api/v1/addresses').send(addressBody())).body.data.address;
    expect(first.isDefault).toBe(true);
    const second = (
      await agent.post('/api/v1/addresses').send(addressBody({ line1: 'Flat 5', label: 'office' }))
    ).body.data.address;
    expect(second.isDefault).toBe(false);

    const switched = await agent.post(`/api/v1/addresses/${second.id}/default`);
    expect(switched.body.data.address.isDefault).toBe(true);
    const third = (
      await agent.post('/api/v1/addresses').send(addressBody({ line1: 'Villa 9', isDefault: true }))
    ).body.data.address;
    expect(third.isDefault).toBe(true);
    expect(await Address.countDocuments({ user: user.id, isDefault: true })).toBe(1);
  });

  it('stores GeoJSON coordinates and validates them', async () => {
    const { agent } = await registerAgent(app);
    const ok = await agent
      .post('/api/v1/addresses')
      .send(addressBody({ location: { longitude: 67.09, latitude: 24.92 } }));
    expect(ok.status).toBe(201);
    expect(ok.body.data.address.location.coordinates).toEqual([67.09, 24.92]);
    expect(
      (
        await agent
          .post('/api/v1/addresses')
          .send(addressBody({ location: { longitude: 500, latitude: 24 } }))
      ).status,
    ).toBe(422);
  });

  it('lists with pagination, newest and default first', async () => {
    const { agent } = await registerAgent(app);
    for (let i = 1; i <= 3; i += 1)
      await agent.post('/api/v1/addresses').send(addressBody({ line1: `House ${i}` }));
    const page = await agent.get('/api/v1/addresses?limit=2&page=1');
    expect(page.body.data.addresses).toHaveLength(2);
    expect(page.body.meta).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
    expect(page.body.data.addresses[0].isDefault).toBe(true);
    expect((await agent.get('/api/v1/addresses?limit=500')).status).toBe(422);
  });

  it('updates an address and rejects unknown or empty fields', async () => {
    const { agent } = await registerAgent(app);
    const { id } = (await agent.post('/api/v1/addresses').send(addressBody())).body.data.address;
    expect(
      (await agent.patch(`/api/v1/addresses/${id}`).send({ line2: 'Near park' })).body.data.address
        .line2,
    ).toBe('Near park');
    expect((await agent.patch(`/api/v1/addresses/${id}`).send({ user: oid })).status).toBe(422);
    expect((await agent.patch(`/api/v1/addresses/${id}`).send({})).status).toBe(422);
  });

  it('soft-deletes, hides deleted addresses and promotes another default', async () => {
    const { agent, user } = await registerAgent(app);
    const a = (await agent.post('/api/v1/addresses').send(addressBody({ line1: 'A' }))).body.data
      .address;
    const b = (await agent.post('/api/v1/addresses').send(addressBody({ line1: 'B' }))).body.data
      .address;
    expect((await agent.delete(`/api/v1/addresses/${a.id}`)).status).toBe(200);
    expect((await agent.get(`/api/v1/addresses/${a.id}`)).status).toBe(404);
    expect((await agent.get('/api/v1/addresses')).body.data.addresses.map((x) => x.id)).toEqual([
      b.id,
    ]);
    expect((await agent.get(`/api/v1/addresses/${b.id}`)).body.data.address.isDefault).toBe(true);
    expect(await Address.countDocuments({ _id: a.id })).toBe(1); // kept in the database (soft delete)
    expect(await Address.countDocuments({ user: user.id, isDefault: true })).toBe(1);
  });

  it('limits saved addresses to 10', async () => {
    const { agent } = await registerAgent(app);
    for (let i = 0; i < 10; i += 1)
      expect(
        (await agent.post('/api/v1/addresses').send(addressBody({ line1: `H${i}` }))).status,
      ).toBe(201);
    const res = await agent.post('/api/v1/addresses').send(addressBody());
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ADDRESS_LIMIT');
  });

  it("a customer can never read, change, delete or default another customer's address", async () => {
    const a = await registerAgent(app);
    const b = await registerAgent(app);
    const { id } = (await a.agent.post('/api/v1/addresses').send(addressBody())).body.data.address;

    expect((await b.agent.get(`/api/v1/addresses/${id}`)).status).toBe(404);
    expect((await b.agent.patch(`/api/v1/addresses/${id}`).send({ line1: 'Hacked' })).status).toBe(
      404,
    );
    expect((await b.agent.post(`/api/v1/addresses/${id}/default`)).status).toBe(404);
    expect((await b.agent.delete(`/api/v1/addresses/${id}`)).status).toBe(404);
    expect((await b.agent.get('/api/v1/addresses')).body.data.addresses).toHaveLength(0);

    const stored = await Address.findById(id);
    expect(stored.line1).toBe('House 12, Street 4');
    expect(stored.deletedAt).toBeFalsy();
  });

  it('is for customers only, needs login and a valid id', async () => {
    const worker = await registerAgent(app, workerBody());
    expect((await worker.agent.get('/api/v1/addresses')).status).toBe(403);
    expect((await request(app).get('/api/v1/addresses')).status).toBe(401);
    const { agent } = await registerAgent(app);
    expect((await agent.get('/api/v1/addresses/not-an-id')).status).toBe(422);
    expect((await agent.get(`/api/v1/addresses/${oid}`)).status).toBe(404);
  });
});

describe('worker profile', () => {
  const categories = async () => [
    await Category.create({ name: 'Electrician', slug: 'electrician' }),
    await Category.create({ name: 'Plumber', slug: 'plumber' }),
  ];

  it('a worker reads and updates the own profile', async () => {
    const { agent } = await registerAgent(app, workerBody());
    const [electrician] = await categories();
    const res = await agent.patch('/api/v1/workers/me').send({
      headline: 'Licensed electrician',
      bio: '10 years of home wiring work',
      categories: [String(electrician._id)],
      skills: [{ name: 'Wiring', yearsExperience: 10 }],
      serviceAreas: ['Gulshan-e-Iqbal', 'DHA'],
      hourlyRatePaisa: 150000,
      acceptsEmergency: true,
    });
    expect(res.status).toBe(200);
    expect(res.body.data.profile).toMatchObject({
      headline: 'Licensed electrician',
      acceptsEmergency: true,
      verificationLevel: 'registered',
    });
    expect((await agent.get('/api/v1/workers/me')).body.data.profile.serviceAreas).toEqual([
      'Gulshan-e-Iqbal',
      'DHA',
    ]);
  });

  it('cannot set verification level, ratings or other protected fields', async () => {
    const { agent, user } = await registerAgent(app, workerBody());
    for (const bad of [
      { verificationLevel: 'trusted' },
      { ratingAverage: 5 },
      { completedJobs: 99 },
      { isListed: false },
      { user: oid },
      { hourlyRatePaisa: 10.5 },
    ]) {
      expect((await agent.patch('/api/v1/workers/me').send(bad)).status).toBe(422);
    }
    const stored = await WorkerProfile.findOne({ user: user.id });
    expect(stored.verificationLevel).toBe('registered');
    expect(stored.ratingAverage).toBe(0);
  });

  it('rejects categories that do not exist or are inactive', async () => {
    const { agent } = await registerAgent(app, workerBody());
    const [electrician, plumber] = await categories();
    await Category.updateOne({ _id: plumber._id }, { isActive: false });
    expect((await agent.patch('/api/v1/workers/me').send({ categories: [oid] })).status).toBe(422);
    expect(
      (await agent.patch('/api/v1/workers/me').send({ categories: [String(plumber._id)] })).status,
    ).toBe(422);
    expect(
      (
        await agent
          .patch('/api/v1/workers/me')
          .send({ categories: [String(electrician._id), String(electrician._id)] })
      ).status,
    ).toBe(200);
  });

  it('updates location and availability', async () => {
    const { agent } = await registerAgent(app, workerBody());
    const loc = await agent
      .patch('/api/v1/workers/me/location')
      .send({ longitude: 67.0011, latitude: 24.8607 });
    expect(loc.body.data.profile.location.coordinates).toEqual([67.0011, 24.8607]);
    expect(
      (await agent.patch('/api/v1/workers/me/availability').send({ availability: 'available' }))
        .body.data.profile.availability,
    ).toBe('available');
    expect(
      (await agent.patch('/api/v1/workers/me/availability').send({ availability: 'flying' }))
        .status,
    ).toBe(422);
    expect(
      (await agent.patch('/api/v1/workers/me/location').send({ longitude: 1, latitude: 99 }))
        .status,
    ).toBe(422);
  });

  it("customers and admins cannot use a worker's private profile endpoints", async () => {
    const { agent: customer } = await registerAgent(app);
    expect((await customer.get('/api/v1/workers/me')).status).toBe(403);
    expect((await customer.patch('/api/v1/workers/me').send({ headline: 'x' })).status).toBe(403);
    expect(
      (await customer.patch('/api/v1/workers/me/availability').send({ availability: 'available' }))
        .status,
    ).toBe(403);
    expect((await request(app).get('/api/v1/workers/me')).status).toBe(401);
  });
});

describe('public worker profiles and search', () => {
  async function seedWorkers() {
    const electrician = await Category.create({ name: 'Electrician', slug: 'electrician' });
    const plumber = await Category.create({ name: 'Plumber', slug: 'plumber' });
    const make = async (name, fields) => {
      const { agent, user } = await registerAgent(app, workerBody({ fullName: name }));
      await WorkerProfile.updateOne({ user: user.id }, { $set: fields });
      return { agent, user };
    };
    const w1 = await make('Bilal Ahmed', {
      categories: [electrician._id],
      serviceAreas: ['DHA'],
      ratingAverage: 4.8,
      completedJobs: 40,
      verificationLevel: 'trusted',
      availability: 'available',
      headline: 'Top electrician',
      location: { type: 'Point', coordinates: [67.0, 24.8] },
    });
    const w2 = await make('Chand Khan', {
      categories: [electrician._id, plumber._id],
      serviceAreas: ['Gulshan'],
      ratingAverage: 3.5,
      verificationLevel: 'verified',
    });
    const w3 = await make('Dawood Ali', {
      categories: [plumber._id],
      ratingAverage: 4.0,
      verificationLevel: 'registered',
    });
    return { electrician, plumber, w1, w2, w3 };
  }

  it('a logged-in customer sees limited public fields only', async () => {
    const { w1 } = await seedWorkers();
    const { agent } = await registerAgent(app);
    const profile = await WorkerProfile.findOne({ user: w1.user.id });
    const res = await agent.get(`/api/v1/workers/${profile.id}`);
    expect(res.status).toBe(200);
    expect(res.body.data.worker).toMatchObject({
      fullName: 'Bilal Ahmed',
      verificationLevel: 'trusted',
      ratingAverage: 4.8,
    });
    const text = JSON.stringify(res.body);
    for (const secret of ['location', 'email', 'phone', 'passwordHash', 'documents'])
      expect(text).not.toContain(secret);
  });

  it('requires login', async () => {
    expect((await request(app).get(`/api/v1/workers/${oid}`)).status).toBe(401);
    expect((await request(app).get('/api/v1/workers')).status).toBe(401);
  });

  it('searches by category, area, rating, verification and availability, best rated first', async () => {
    const { electrician, plumber } = await seedWorkers();
    const { agent } = await registerAgent(app);
    const names = async (qs) =>
      (await agent.get(`/api/v1/workers?${qs}`)).body.data.workers.map((w) => w.fullName);

    expect(await names('')).toEqual(['Bilal Ahmed', 'Dawood Ali', 'Chand Khan']);
    expect(await names(`category=${electrician._id}`)).toEqual(['Bilal Ahmed', 'Chand Khan']);
    expect(await names(`category=${plumber._id}&minRating=3.8`)).toEqual(['Dawood Ali']);
    expect(await names('area=DHA')).toEqual(['Bilal Ahmed']);
    expect(await names('verifiedOnly=true')).toEqual(['Bilal Ahmed', 'Chand Khan']);
    expect(await names('availability=available')).toEqual(['Bilal Ahmed']);
    expect((await agent.get('/api/v1/workers?minRating=9')).status).toBe(422);
    expect((await agent.get('/api/v1/workers?unknown=1')).status).toBe(422);
    expect((await agent.get('/api/v1/workers?category[$ne]=x')).status).toBe(422);
  });

  it('hides unlisted and suspended workers, and paginates', async () => {
    const { w2, w3 } = await seedWorkers();
    const { agent } = await registerAgent(app);
    await WorkerProfile.updateOne({ user: w2.user.id }, { $set: { isListed: false } });
    await User.updateOne({ _id: w3.user.id }, { $set: { status: 'suspended' } });
    const res = await agent.get('/api/v1/workers?limit=10');
    expect(res.body.data.workers.map((w) => w.fullName)).toEqual(['Bilal Ahmed']);

    const hidden = await WorkerProfile.findOne({ user: w2.user.id });
    expect((await agent.get(`/api/v1/workers/${hidden.id}`)).status).toBe(404);
    const suspended = await WorkerProfile.findOne({ user: w3.user.id });
    expect((await agent.get(`/api/v1/workers/${suspended.id}`)).status).toBe(404);
  });
});

describe('role separation with a real admin', () => {
  it('an admin session works, but admins have no customer address access', async () => {
    await User.create({
      fullName: 'Site Admin',
      email: 'admin@example.com',
      passwordHash: await hashPassword(PASSWORD),
      role: 'admin',
      adminPermissions: ['super'],
      emailVerified: true,
    });
    const admin = request.agent(app);
    expect(
      (
        await admin
          .post('/api/v1/auth/login')
          .send({ identifier: 'admin@example.com', password: PASSWORD })
      ).status,
    ).toBe(200);
    expect((await admin.get('/api/v1/auth/me')).body.data.user.role).toBe('admin');
    expect((await admin.get('/api/v1/addresses')).status).toBe(403);
    expect((await admin.get('/api/v1/workers/me')).status).toBe(403);
  });

  it('customer registration body cannot produce a worker profile', async () => {
    const { user } = await registerAgent(app, customerBody());
    expect(await WorkerProfile.countDocuments({ user: user.id })).toBe(0);
  });
});
