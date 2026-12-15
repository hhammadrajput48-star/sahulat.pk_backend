import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AuditLog, Category, Service } from '../../src/models/index.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { makeApp } from '../authHelpers.js';
import { ADMIN_ENDPOINTS } from '../adminEndpoints.js';
import {
  API,
  adminAgent,
  customerWithAddress,
  makeCategory,
  oid,
  readyWorker,
} from '../marketplaceHelpers.js';

const app = makeApp();

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

describe('public catalog (no login needed)', () => {
  it('lists only active categories in sort order and hides inactive ones', async () => {
    await makeCategory('Plumber', { sortOrder: 20 });
    await makeCategory('Electrician', { sortOrder: 10 });
    await makeCategory('Retired', { isActive: false });
    const res = await request(app).get(`${API}/categories`);
    expect(res.status).toBe(200);
    expect(res.body.data.categories.map((c) => c.name)).toEqual(['Electrician', 'Plumber']);
  });

  it('gets one category; inactive or unknown ones are 404; bad ids are 422', async () => {
    const active = await makeCategory('Plumber');
    const inactive = await makeCategory('Retired', { isActive: false });
    expect(
      (await request(app).get(`${API}/categories/${active._id}`)).body.data.category.slug,
    ).toBe('plumber');
    expect((await request(app).get(`${API}/categories/${inactive._id}`)).status).toBe(404);
    expect((await request(app).get(`${API}/categories/${oid}`)).status).toBe(404);
    expect((await request(app).get(`${API}/categories/nope`)).status).toBe(422);
  });

  it('lists services by category and text search, hiding inactive services and inactive categories', async () => {
    const electrician = await makeCategory('Electrician');
    const plumber = await makeCategory('Plumber');
    const retired = await makeCategory('Retired', { isActive: false });
    await Service.create({
      category: electrician._id,
      name: 'Fan installation',
      slug: 'fan-installation',
      tags: ['ceiling'],
    });
    await Service.create({
      category: electrician._id,
      name: 'Wiring repair',
      slug: 'wiring-repair',
    });
    await Service.create({
      category: electrician._id,
      name: 'Old service',
      slug: 'old',
      isActive: false,
    });
    await Service.create({ category: plumber._id, name: 'Tap repair', slug: 'tap-repair' });
    await Service.create({ category: retired._id, name: 'Ghost service', slug: 'ghost' });

    const names = async (qs) =>
      (await request(app).get(`${API}/services?${qs}`)).body.data.services.map((s) => s.name);
    expect(await names('')).toEqual(['Fan installation', 'Tap repair', 'Wiring repair']);
    expect(await names(`category=${electrician._id}`)).toEqual([
      'Fan installation',
      'Wiring repair',
    ]);
    expect(await names(`category=${retired._id}`)).toEqual([]);
    expect(await names('q=wiring')).toEqual(['Wiring repair']);
    expect(await names('q=ceiling')).toEqual(['Fan installation']);
    expect((await request(app).get(`${API}/services?limit=1000`)).status).toBe(422);
    expect((await request(app).get(`${API}/services?q[$ne]=x`)).status).toBe(422);
  });
});

describe('admin catalog management', () => {
  it('creates a category (slug generated), writes an audit log entry, and rejects duplicates', async () => {
    const admin = await adminAgent(app, ['content.manage']);
    const res = await admin
      .post(`${API}/admin/categories`)
      .send({ name: 'Solar Installation', supportsEmergency: false });
    expect(res.status).toBe(201);
    expect(res.body.data.category.slug).toBe('solar-installation');

    const audit = await AuditLog.findOne({ action: 'category.create' });
    expect(audit).toBeTruthy();
    expect(audit.actorRole).toBe('admin');
    expect(String(audit.entity.id)).toBe(res.body.data.category.id);

    expect(
      (await admin.post(`${API}/admin/categories`).send({ name: 'Solar Installation' })).status,
    ).toBe(409);
  });

  it('validates input strictly', async () => {
    const admin = await adminAgent(app, ['content.manage']);
    const post = (body) => admin.post(`${API}/admin/categories`).send(body);
    expect((await post({ name: 'X' })).status).toBe(422);
    expect((await post({ name: 'Valid Name', slug: 'Bad Slug!' })).status).toBe(422);
    expect((await post({ name: 'Valid Name', _id: oid })).status).toBe(422);
    expect((await post({ name: '<b>bold</b>' })).status).toBe(422);
    expect((await post({ name: 'اے سی مرمت' })).status).toBe(422); // Urdu-only name needs an explicit slug
    expect((await post({ name: 'اے سی مرمت', slug: 'ac-repair-urdu' })).status).toBe(201);
  });

  it('allows one level of nesting only and no self-parent', async () => {
    const admin = await adminAgent(app, ['content.manage']);
    const parent = (await admin.post(`${API}/admin/categories`).send({ name: 'Cleaning' })).body
      .data.category;
    const child = await admin
      .post(`${API}/admin/categories`)
      .send({ name: 'Sofa Cleaning', parent: parent.id });
    expect(child.status).toBe(201);
    expect(
      (
        await admin
          .post(`${API}/admin/categories`)
          .send({ name: 'Too Deep', parent: child.body.data.category.id })
      ).status,
    ).toBe(422);
    expect(
      (await admin.patch(`${API}/admin/categories/${parent.id}`).send({ parent: parent.id }))
        .status,
    ).toBe(422);
    expect(
      (await admin.post(`${API}/admin/categories`).send({ name: 'Orphan', parent: oid })).status,
    ).toBe(422);
  });

  it('deactivating a category also hides its services (all or nothing)', async () => {
    const admin = await adminAgent(app, ['content.manage']);
    const category = (await admin.post(`${API}/admin/categories`).send({ name: 'Painter' })).body
      .data.category;
    await admin.post(`${API}/admin/services`).send({
      category: category.id,
      name: 'Wall painting',
      pricingType: 'per_unit',
      unitLabel: 'sq ft',
      basePricePaisa: 5000,
    });
    expect((await request(app).get(`${API}/services`)).body.data.services).toHaveLength(1);

    expect(
      (await admin.patch(`${API}/admin/categories/${category.id}`).send({ isActive: false }))
        .status,
    ).toBe(200);
    expect((await request(app).get(`${API}/services`)).body.data.services).toHaveLength(0);
    expect(await Service.countDocuments({ isActive: true })).toBe(0);
    expect((await request(app).get(`${API}/categories`)).body.data.categories).toHaveLength(0);
    const all = await admin.get(`${API}/admin/categories?includeInactive=true`);
    expect(all.body.data.categories).toHaveLength(1);
  });

  it('services: need an active category, money must be whole paisa, and cannot be switched on under an inactive category', async () => {
    const admin = await adminAgent(app, ['content.manage']);
    const category = await makeCategory('Carpenter');
    const dead = await makeCategory('Dead', { isActive: false });
    const post = (body) => admin.post(`${API}/admin/services`).send(body);
    expect(
      (await post({ category: String(category._id), name: 'Door repair', basePricePaisa: 150000 }))
        .status,
    ).toBe(201);
    expect(
      (await post({ category: String(category._id), name: 'Fractional', basePricePaisa: 10.5 }))
        .status,
    ).toBe(422);
    expect((await post({ category: String(dead._id), name: 'In dead category' })).status).toBe(422);
    expect((await post({ category: oid, name: 'No such category' })).status).toBe(422);

    const svc = await Service.create({
      category: dead._id,
      name: 'Old',
      slug: 'old',
      isActive: false,
    });
    expect(
      (await admin.patch(`${API}/admin/services/${svc._id}`).send({ isActive: true })).status,
    ).toBe(422);
  });

  it('is enforced on the server: customers, workers, anonymous users and admins without the permission are refused', async () => {
    const category = await makeCategory();
    const customer = await customerWithAddress(app);
    const worker = await readyWorker(app, [category]);
    const wrongPermission = await adminAgent(app, ['bookings.manage']);
    const body = { name: 'Hacked Category' };

    expect((await request(app).post(`${API}/admin/categories`).send(body)).status).toBe(401);
    expect((await customer.agent.post(`${API}/admin/categories`).send(body)).status).toBe(403);
    expect((await worker.agent.post(`${API}/admin/categories`).send(body)).status).toBe(403);
    expect((await wrongPermission.post(`${API}/admin/categories`).send(body)).status).toBe(403);
    expect(
      (
        await customer.agent
          .patch(`${API}/admin/categories/${category._id}`)
          .send({ isActive: false })
      ).status,
    ).toBe(403);
    expect(await Category.countDocuments({ name: 'Hacked Category' })).toBe(0);
    expect((await Category.findById(category._id)).isActive).toBe(true);
  });

  it('"super" can do everything; permissions do not leak across admin areas', async () => {
    const superAdmin = await adminAgent(app, ['super']);
    const contentAdmin = await adminAgent(app, ['content.manage']);
    const bookingsAdmin = await adminAgent(app, ['bookings.manage']);

    expect(
      (await superAdmin.post(`${API}/admin/categories`).send({ name: 'Cat One' })).status,
    ).toBe(201);
    expect((await superAdmin.get(`${API}/admin/bookings`)).status).toBe(200);
    expect((await contentAdmin.get(`${API}/admin/categories`)).status).toBe(200);
    expect((await contentAdmin.get(`${API}/admin/bookings`)).status).toBe(403);
    expect((await bookingsAdmin.get(`${API}/admin/bookings`)).status).toBe(200);
    expect((await bookingsAdmin.get(`${API}/admin/categories`)).status).toBe(403);
  });

  it.each(ADMIN_ENDPOINTS)(
    '%s %s is closed to anonymous users, customers and workers',
    async (method, path) => {
      const category = await makeCategory();
      const customer = await customerWithAddress(app);
      const worker = await readyWorker(app, [category]);
      const send = (agent) => agent[method](`${API}${path}`).send({});

      expect((await send(request(app))).status).toBe(401);
      expect((await send(customer.agent)).status).toBe(403);
      expect((await send(worker.agent)).status).toBe(403);
    },
  );
});
