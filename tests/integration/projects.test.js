import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { Project, ProjectTask } from '../../src/models/index.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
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

const body = (addressId, over = {}) => ({
  title: 'Renovate kitchen',
  description: 'Full kitchen renovation with new cabinets',
  type: 'home_renovation',
  addressId,
  budgetPaisa: 50_000_000,
  ...over,
});
const post = (who, path, data = {}) => who.agent.post(`${API}${path}`).send(data);

async function setup() {
  const category = await makeCategory();
  const customer = await customerWithAddress(app);
  const worker = await readyWorker(app, [category]);
  const created = await post(customer, '/projects', body(customer.addressId));
  return { category, customer, worker, id: created.body.data.project.id };
}
async function running() {
  const ctx = await setup();
  await post(ctx.customer, `/projects/${ctx.id}/publish`);
  await post(ctx.customer, `/projects/${ctx.id}/participants`, { workerId: ctx.worker.user.id });
  await post(ctx.customer, `/projects/${ctx.id}/start`);
  return ctx;
}

describe('projects', () => {
  it('creates a draft with an address snapshot, owned by the logged-in customer', async () => {
    const { customer, id } = await setup();
    const p = await Project.findById(id);
    expect(p).toMatchObject({ status: 'draft' });
    expect(String(p.customer)).toBe(customer.user.id);
    expect(p.location.area).toBe('DHA');
    expect(p.activity.map((a) => a.action)).toEqual(['project.created']);
  });

  it("refuses another customer's address, unknown fields and a worker creating projects", async () => {
    const a = await customerWithAddress(app);
    const b = await customerWithAddress(app);
    expect((await post(b, '/projects', body(a.addressId))).status).toBe(422);
    expect((await post(a, '/projects', { ...body(a.addressId), customer: oid })).status).toBe(422);
    const worker = await readyWorker(app, [await makeCategory()]);
    expect((await post(worker, '/projects', body(a.addressId))).status).toBe(403);
  });

  it('goes draft -> open -> in_progress (needs a worker) -> on_hold -> in_progress', async () => {
    const ctx = await setup();
    expect((await post(ctx.customer, `/projects/${ctx.id}/start`)).status).toBe(409);
    await post(ctx.customer, `/projects/${ctx.id}/publish`);
    expect((await post(ctx.customer, `/projects/${ctx.id}/start`)).body.code).toBe(
      'NO_PARTICIPANTS',
    );
    await post(ctx.customer, `/projects/${ctx.id}/participants`, { workerId: ctx.worker.user.id });
    expect((await post(ctx.customer, `/projects/${ctx.id}/start`)).body.data.project.status).toBe(
      'in_progress',
    );
    expect(
      (await post(ctx.customer, `/projects/${ctx.id}/hold`, { reason: 'Waiting for tiles' })).body
        .data.project.status,
    ).toBe('on_hold');
    expect((await post(ctx.customer, `/projects/${ctx.id}/resume`)).body.data.project.status).toBe(
      'in_progress',
    );
  });

  it('only the customer and active participants can see it; everyone else gets 404', async () => {
    const ctx = await running();
    const stranger = await customerWithAddress(app);
    const otherWorker = await readyWorker(app, [ctx.category]);
    expect((await ctx.customer.agent.get(`${API}/projects/${ctx.id}`)).status).toBe(200);
    expect((await ctx.worker.agent.get(`${API}/projects/${ctx.id}`)).status).toBe(200);
    expect((await stranger.agent.get(`${API}/projects/${ctx.id}`)).status).toBe(404);
    expect((await otherWorker.agent.get(`${API}/projects/${ctx.id}`)).status).toBe(404);
    expect((await stranger.agent.get(`${API}/projects`)).body.data.projects).toHaveLength(0);
    expect((await ctx.worker.agent.get(`${API}/projects`)).body.data.projects).toHaveLength(1);
    expect(
      (await post(otherWorker, `/projects/${ctx.id}/cancel`, { reason: 'I want to' })).status,
    ).toBe(403);
  });

  it('a removed worker loses access at once and their open tasks become unassigned', async () => {
    const ctx = await running();
    const task = await post(ctx.customer, '/project-tasks', {
      projectId: ctx.id,
      title: 'Remove old cabinets',
      assignedTo: ctx.worker.user.id,
    });
    expect(task.status).toBe(201);
    const removed = await ctx.customer.agent.delete(
      `${API}/projects/${ctx.id}/participants/${ctx.worker.user.id}`,
    );
    expect(removed.status).toBe(200);
    expect((await ctx.worker.agent.get(`${API}/projects/${ctx.id}`)).status).toBe(404);
    expect(
      (await ProjectTask.findById(task.body.data.task._id ?? task.body.data.task.id)).assignedTo,
    ).toBeUndefined();
    expect(
      (
        await post(ctx.customer, `/projects/${ctx.id}/participants`, {
          workerId: ctx.worker.user.id,
        })
      ).status,
    ).toBe(201); // can be added back
  });

  it('a customer cannot be added as a worker, and nobody can be added twice', async () => {
    const ctx = await setup();
    await post(ctx.customer, `/projects/${ctx.id}/publish`);
    const own = await post(ctx.customer, `/projects/${ctx.id}/participants`, {
      workerId: ctx.customer.user.id,
    });
    expect(own.status).toBe(422);
    await post(ctx.customer, `/projects/${ctx.id}/participants`, { workerId: ctx.worker.user.id });
    expect(
      (
        await post(ctx.customer, `/projects/${ctx.id}/participants`, {
          workerId: ctx.worker.user.id,
        })
      ).status,
    ).toBe(409);
  });
});

describe('project tasks and progress', () => {
  it('progress follows finished task weights; completion needs every task finished', async () => {
    const ctx = await running();
    const mk = async (title, weight) =>
      (
        await post(ctx.customer, '/project-tasks', {
          projectId: ctx.id,
          title,
          weight,
          assignedTo: ctx.worker.user.id,
        })
      ).body.data.task;
    const t1 = await mk('Demolition', 1);
    const t2 = await mk('Plumbing', 3);
    const progress = async () => (await Project.findById(ctx.id)).progressPercent;
    expect(await progress()).toBe(0);
    await ctx.customer.agent.patch(`${API}/project-tasks/${t2.id}`).send({ status: 'done' });
    expect(await progress()).toBe(75);
    expect((await post(ctx.customer, `/projects/${ctx.id}/complete`)).body.code).toBe(
      'TASKS_UNFINISHED',
    );
    await ctx.customer.agent.patch(`${API}/project-tasks/${t1.id}`).send({ status: 'done' });
    expect(
      (await post(ctx.customer, `/projects/${ctx.id}/complete`)).body.data.project.status,
    ).toBe('completed');
  });

  it('a worker updates only the status of their own task and cannot mark it done', async () => {
    const ctx = await running();
    const own = (
      await post(ctx.customer, '/project-tasks', {
        projectId: ctx.id,
        title: 'Tiles',
        assignedTo: ctx.worker.user.id,
      })
    ).body.data.task;
    const free = (await post(ctx.customer, '/project-tasks', { projectId: ctx.id, title: 'Paint' }))
      .body.data.task;
    const patch = (id, data) => ctx.worker.agent.patch(`${API}/project-tasks/${id}`).send(data);
    expect((await patch(own.id, { status: 'in_progress' })).status).toBe(200);
    expect((await patch(own.id, { status: 'done' })).status).toBe(403);
    expect((await patch(own.id, { title: 'Hacked' })).status).toBe(403);
    expect((await patch(free.id, { status: 'in_progress' })).status).toBe(403);
  });

  it('outsiders cannot read, create or change tasks', async () => {
    const ctx = await running();
    const stranger = await customerWithAddress(app);
    const task = (await post(ctx.customer, '/project-tasks', { projectId: ctx.id, title: 'Tiles' }))
      .body.data.task;
    expect((await stranger.agent.get(`${API}/project-tasks?projectId=${ctx.id}`)).status).toBe(404);
    expect(
      (await post(stranger, '/project-tasks', { projectId: ctx.id, title: 'x1' })).status,
    ).toBe(404);
    expect(
      (await stranger.agent.patch(`${API}/project-tasks/${task.id}`).send({ status: 'done' }))
        .status,
    ).toBe(404);
  });
});

describe('project disputes', () => {
  it('either side can open one; an admin with the right permission decides', async () => {
    const ctx = await running();
    const opened = await post(ctx.worker, `/projects/${ctx.id}/dispute`, {
      reason: 'Customer changed the plan midway',
    });
    expect(opened.body.data.project.status).toBe('disputed');
    expect(
      (await post(ctx.customer, `/projects/${ctx.id}/dispute`, { reason: 'Second dispute' }))
        .status,
    ).toBe(409);
    expect(
      (await post(ctx.customer, '/project-tasks', { projectId: ctx.id, title: 'More work' }))
        .status,
    ).toBe(409); // frozen

    const disputeId =
      opened.body.data.project.disputes[0]._id ?? opened.body.data.project.disputes[0].id;
    const url = `/admin/projects/${ctx.id}/disputes/${disputeId}/resolve`;
    const wrong = await adminAgent(app, ['content.manage']);
    expect(
      (await wrong.post(`${API}${url}`).send({ resolution: 'Resume work', action: 'resume' }))
        .status,
    ).toBe(403);
    const admin = await adminAgent(app, ['complaints.manage', 'bookings.manage']);
    const done = await admin
      .post(`${API}${url}`)
      .send({ resolution: 'Agreed plan, resume work', action: 'resume' });
    expect(done.body.data.project.status).toBe('in_progress');
    expect(
      (await admin.post(`${API}${url}`).send({ resolution: 'Again', action: 'cancel' })).status,
    ).toBe(409);
  });
});
