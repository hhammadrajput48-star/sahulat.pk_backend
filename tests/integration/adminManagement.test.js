import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  AuditLog,
  User,
  WorkerDocument,
  WorkerProfile,
  WorkerVerification,
} from '../../src/models/index.js';
import { PASSWORD, makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import {
  API,
  adminAgent,
  customerWithAddress,
  makeCategory,
  readyWorker,
} from '../marketplaceHelpers.js';

const app = makeApp();
beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

const post = (agent, path, data = {}) => agent.post(`${API}${path}`).send(data);
const latestAdminId = async () =>
  String((await User.findOne({ role: 'admin' }).sort({ createdAt: -1 }))._id);
const REASON = { reason: 'Reported by several customers' };

describe('admin users', () => {
  it('lists, filters and searches users, only for admins with users.manage', async () => {
    const customer = await customerWithAddress(app);
    await readyWorker(app, [await makeCategory()]);
    const admin = await adminAgent(app, ['users.manage']);
    const all = await admin.get(`${API}/admin/users`);
    expect(all.status).toBe(200);
    expect(JSON.stringify(all.body)).not.toMatch(/passwordHash|tokenVersion/);
    expect((await admin.get(`${API}/admin/users?role=worker`)).body.data.users).toHaveLength(1);
    expect(
      (await admin.get(`${API}/admin/users?q=${customer.user.email.slice(0, 6)}`)).body.data.users
        .length,
    ).toBeGreaterThan(0);
    expect((await admin.get(`${API}/admin/users?q=.*`)).body.data.users).toHaveLength(0); // regex characters are literal
    expect(
      (await admin.get(`${API}/admin/users/${customer.user.id}`)).body.data.user.activity,
    ).toBeDefined();
    const other = await adminAgent(app, ['content.manage']);
    expect((await other.get(`${API}/admin/users`)).status).toBe(403);
    expect((await customer.agent.get(`${API}/admin/users`)).status).toBe(403);
    expect((await request(app).get(`${API}/admin/users`)).status).toBe(401);
  });

  it('suspends a user: all sessions die at once, login is refused, and reinstating restores access', async () => {
    const customer = await customerWithAddress(app);
    const admin = await adminAgent(app, ['users.manage']);
    expect((await customer.agent.get(`${API}/addresses`)).status).toBe(200);

    expect(
      (await post(admin, `/admin/users/${customer.user.id}/suspend`, { reason: 'x' })).status,
    ).toBe(422);
    expect((await post(admin, `/admin/users/${customer.user.id}/suspend`, REASON)).status).toBe(
      200,
    );
    expect((await post(admin, `/admin/users/${customer.user.id}/suspend`, REASON)).status).toBe(
      409,
    );
    expect((await customer.agent.get(`${API}/addresses`)).status).toBeGreaterThanOrEqual(401);
    const login = () =>
      request(app)
        .post(`${API}/auth/login`)
        .send({ identifier: customer.body.email, password: PASSWORD });
    expect((await login()).status).toBe(403);

    expect(
      (
        await post(admin, `/admin/users/${customer.user.id}/reinstate`, {
          reason: 'Appeal accepted',
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await post(admin, `/admin/users/${customer.user.id}/reinstate`, {
          reason: 'Appeal accepted',
        })
      ).status,
    ).toBe(409);
    expect((await login()).status).toBe(200);
  });

  it('hides a suspended worker from search', async () => {
    const worker = await readyWorker(app, [await makeCategory()]);
    const admin = await adminAgent(app, ['users.manage']);
    await post(admin, `/admin/users/${worker.user.id}/suspend`, REASON);
    const profile = await WorkerProfile.findOne({ user: worker.user.id });
    expect(profile.isListed).toBe(false);
    await post(admin, `/admin/users/${worker.user.id}/reinstate`, REASON);
    expect((await WorkerProfile.findOne({ user: worker.user.id })).isListed).toBe(true);
  });

  it('protects admins: no self-action, only super admins touch admins and permissions', async () => {
    const plain = await adminAgent(app, ['users.manage']);
    const plainId = await latestAdminId();
    const superA = await adminAgent(app, ['super']);
    const superId = await latestAdminId();
    expect((await post(plain, `/admin/users/${plainId}/suspend`, REASON)).body.code).toBe(
      'SELF_ACTION',
    );
    expect((await post(plain, `/admin/users/${superId}/suspend`, REASON)).body.code).toBe(
      'ADMIN_PROTECTED',
    );
    expect(
      (
        await post(plain, `/admin/users/${plainId}/permissions`, {
          permissions: ['super'],
          reason: 'make me super',
        })
      ).status,
    ).toBe(403);

    // the only super admin cannot be demoted, and cannot demote themselves
    expect(
      (
        await post(superA, `/admin/users/${superId}/permissions`, {
          permissions: ['users.manage'],
          reason: 'demote myself',
        })
      ).status,
    ).toBe(403);
    const second = await adminAgent(app, ['super']);
    const secondId = await latestAdminId();
    expect(
      (
        await post(second, `/admin/users/${superId}/permissions`, {
          permissions: ['users.manage'],
          reason: 'rotate duties',
        })
      ).status,
    ).toBe(200);
    // the demoted admin's old session stops working (rights changed)
    expect((await superA.get(`${API}/admin/users`)).status).toBeGreaterThanOrEqual(401);
    // now only one super remains: it cannot be removed
    const third = await adminAgent(app, ['users.manage', 'super']);
    expect(
      (
        await post(third, `/admin/users/${secondId}/permissions`, {
          permissions: ['users.manage'],
          reason: 'one fewer super',
        })
      ).status,
    ).toBe(200);
    const last = await User.countDocuments({ role: 'admin', adminPermissions: 'super' });
    expect(last).toBe(1);
    expect(
      (
        await post(third, `/admin/users/${await latestAdminId()}/permissions`, {
          permissions: [],
          reason: 'remove last',
        })
      ).status,
    ).toBe(403); // self
    expect(
      (
        await post(third, `/admin/users/${plainId}/permissions`, {
          permissions: ['nonsense'],
          reason: 'bad value',
        })
      ).status,
    ).toBe(422);
  });
});

describe('worker verification', () => {
  const setup = async () => {
    const worker = await readyWorker(app, [await makeCategory()]);
    const admin = await adminAgent(app, ['workers.verify']);
    const patch = (body) =>
      admin
        .patch(`${API}/admin/worker-verification/${worker.user.id}`)
        .send({ reason: 'Checked documents', ...body });
    return { worker, admin, patch };
  };
  const approveIdentityDocs = async (worker) => {
    const profile = await WorkerProfile.findOne({ user: worker.user.id });
    await WorkerDocument.collection.insertMany(
      ['cnic_front', 'cnic_back', 'selfie'].map((type) => ({
        user: profile.user,
        workerProfile: profile._id,
        type,
        status: 'approved',
        file: { publicId: `x/${type}`, mimeType: 'image/png', bytes: 10 },
        createdAt: new Date(),
        updatedAt: new Date(),
      })),
    );
  };

  it('never verifies by itself and needs approved documents before identity can be marked verified', async () => {
    const { worker, admin, patch } = await setup();
    const view = await admin.get(`${API}/admin/worker-verification/${worker.user.id}`);
    expect(view.body.data.verification.level).not.toBe('verified');
    expect(view.body.data.verification.evidence.missingIdentityDocuments).toHaveLength(3);
    expect((await patch({ identityVerified: true })).status).toBe(409);
    expect((await patch({ level: 'verified' })).status).toBe(409);
    expect((await patch({})).status).toBe(422);
  });

  it('moves a worker to verified, then enforces the trusted requirements', async () => {
    const { worker, patch } = await setup();
    await approveIdentityDocs(worker);
    expect(
      (await patch({ identityVerified: true, skillsVerified: true, level: 'verified' })).status,
    ).toBe(200);
    expect((await WorkerProfile.findOne({ user: worker.user.id })).verificationLevel).toBe(
      'verified',
    );

    expect((await patch({ level: 'trusted' })).status).toBe(409); // not enough jobs/rating
    await WorkerProfile.updateOne(
      { user: worker.user.id },
      { $set: { completedJobs: 12, ratingAverage: 4.6, ratingCount: 6 } },
    );
    expect((await patch({ level: 'trusted' })).status).toBe(200);

    // losing the identity check drops the badge back to "under review"
    const dropped = await patch({ identityVerified: false });
    expect(dropped.body.data.verification.level).toBe('under_review');
    const record = await WorkerVerification.findOne({ user: worker.user.id });
    expect(record.history.map((h) => h.to)).toEqual(['verified', 'trusted', 'under_review']);
    expect(await AuditLog.countDocuments({ action: 'worker.verification' })).toBeGreaterThanOrEqual(
      3,
    );
  });

  it('is limited to admins with workers.verify', async () => {
    const { worker } = await setup();
    const other = await adminAgent(app, ['content.manage']);
    expect((await other.get(`${API}/admin/worker-verification`)).status).toBe(403);
    expect((await worker.agent.get(`${API}/admin/worker-verification`)).status).toBe(403);
    const queue = await (
      await adminAgent(app, ['workers.verify'])
    ).get(`${API}/admin/worker-verification?level=registered`);
    expect(queue.status).toBe(200);
  });
});

describe('dashboard and audit log', () => {
  it('shows each admin only the sections they have permission for', async () => {
    await customerWithAddress(app);
    const usersOnly = await adminAgent(app, ['users.manage']);
    const dash = (await usersOnly.get(`${API}/admin/dashboard`)).body.data.dashboard;
    expect(dash.users.byRole.customer).toBe(1);
    expect(dash.finance).toBeUndefined();
    expect(dash.complaints).toBeUndefined();
    const superAdmin = await adminAgent(app, ['super']);
    const full = (await superAdmin.get(`${API}/admin/dashboard`)).body.data.dashboard;
    expect(Object.keys(full).sort()).toEqual([
      'bookings',
      'complaints',
      'finance',
      'users',
      'verification',
    ]);
    const customer = await customerWithAddress(app);
    expect((await customer.agent.get(`${API}/admin/dashboard`)).status).toBe(403);
  });

  it('lets only audit.read admins read the log, hides details in lists, and is read-only', async () => {
    const customer = await customerWithAddress(app);
    const actor = await adminAgent(app, ['users.manage']);
    await post(actor, `/admin/users/${customer.user.id}/suspend`, REASON);
    const reader = await adminAgent(app, ['audit.read']);
    const list = await reader.get(`${API}/admin/audit-logs?action=user.suspend`);
    expect(list.status).toBe(200);
    expect(list.body.data.logs).toHaveLength(1);
    expect(list.body.data.logs[0].changes).toBeUndefined();
    const detail = await reader.get(`${API}/admin/audit-logs/${list.body.data.logs[0].id}`);
    expect(detail.body.data.log.changes.reason).toBe(REASON.reason);
    expect(
      (await reader.get(`${API}/admin/audit-logs?from=2999-01-01T00:00:00Z`)).body.data.logs,
    ).toHaveLength(0);
    expect((await reader.get(`${API}/admin/audit-logs?outcome=hacked`)).status).toBe(422);
    expect((await actor.get(`${API}/admin/audit-logs`)).status).toBe(403);
    expect(
      (await reader.delete(`${API}/admin/audit-logs/${list.body.data.logs[0].id}`)).status,
    ).toBe(404);
    expect(
      (await reader.patch(`${API}/admin/audit-logs/${list.body.data.logs[0].id}`).send({})).status,
    ).toBe(404);
  });
});
