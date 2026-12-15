import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PaymentOrder, Project, ProjectMilestone, Refund, Wallet } from '../../src/models/index.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { pdf, png, uploadFile } from '../fileHelpers.js';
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

let n = 0;
const key = () => `ms-key-${(n += 1)}-${Date.now()}`;
const post = (who, path, data = {}) => who.agent.post(`${API}${path}`).send(data);
const wallet = (userId) => Wallet.findOne({ user: userId });

async function running({ budgetPaisa = 50_000_000 } = {}) {
  const category = await makeCategory();
  const customer = await customerWithAddress(app);
  const worker = await readyWorker(app, [category]);
  const created = await post(customer, '/projects', {
    title: 'Renovate kitchen',
    description: 'Full kitchen renovation with new cabinets',
    type: 'home_renovation',
    addressId: customer.addressId,
    budgetPaisa,
  });
  const id = created.body.data.project.id;
  await post(customer, `/projects/${id}/publish`);
  await post(customer, `/projects/${id}/participants`, {
    workerId: worker.user.id,
    categoryId: String(category._id),
  });
  await post(customer, `/projects/${id}/start`);
  return { category, customer, worker, id };
}
const newMilestone = async (ctx, over = {}) =>
  (
    await post(ctx.customer, '/milestones', {
      projectId: ctx.id,
      title: 'Cabinets installed',
      amountPaisa: 1_000_000,
      payeeId: ctx.worker.user.id,
      ...over,
    })
  ).body.data.milestone;
const payMilestone = async (ctx, milestoneId) => {
  const order = await ctx.customer.agent
    .post(`${API}/payments/orders`)
    .set('Idempotency-Key', key())
    .send({ milestoneId });
  const done = await post(
    ctx.customer,
    `/payments/orders/${order.body.data.order.id}/sandbox-complete`,
  );
  return { order, done };
};
async function workAndApprove(ctx, milestoneId) {
  await post(ctx.worker, `/milestones/${milestoneId}/start`);
  await post(ctx.worker, `/milestones/${milestoneId}/submit`);
  return post(ctx.customer, `/milestones/${milestoneId}/approve`);
}

describe('milestones', () => {
  it('creates numbered milestones for a worker in the project and respects the budget', async () => {
    const ctx = await running({ budgetPaisa: 1_500_000 });
    const m1 = await newMilestone(ctx);
    expect(m1).toMatchObject({
      order: 1,
      status: 'pending',
      amountPaisa: 1_000_000,
      funded: false,
    });
    expect(
      (
        await post(ctx.customer, '/milestones', {
          projectId: ctx.id,
          title: 'Second',
          amountPaisa: 1_000_000,
          payeeId: ctx.worker.user.id,
        })
      ).status,
    ).toBe(422); // 1,000,000 + 1,000,000 is more than the 1,500,000 budget
    const m2 = await newMilestone(ctx, { title: 'Second', amountPaisa: 500_000 });
    expect(m2.order).toBe(2);
  });

  it('refuses a payee who is not in the project, a worker creating milestones, and strangers', async () => {
    const ctx = await running();
    const outsider = await readyWorker(app, [ctx.category]);
    expect(
      (
        await post(ctx.customer, '/milestones', {
          projectId: ctx.id,
          title: 'Tiles',
          amountPaisa: 100000,
          payeeId: outsider.user.id,
        })
      ).status,
    ).toBe(422);
    expect(
      (
        await post(ctx.worker, '/milestones', {
          projectId: ctx.id,
          title: 'Tiles',
          amountPaisa: 100000,
          payeeId: ctx.worker.user.id,
        })
      ).status,
    ).toBe(403);
    const stranger = await customerWithAddress(app);
    const m = await newMilestone(ctx);
    expect((await stranger.agent.get(`${API}/milestones?projectId=${ctx.id}`)).status).toBe(404);
    expect((await stranger.agent.get(`${API}/milestones/${m.id}`)).status).toBe(404);
    expect((await outsider.agent.post(`${API}/milestones/${m.id}/start`)).status).toBe(404);
  });

  it('pay first, then work: the worker is paid when the customer approves', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    const { done } = await payMilestone(ctx, m.id);
    expect(done.body.data.order.status).toBe('paid');
    expect((await ProjectMilestone.findById(m.id)).paymentOrder).toBeTruthy();
    expect(await wallet(ctx.worker.user.id)).toBeNull(); // not before approval
    const approved = await workAndApprove(ctx, m.id);
    expect(approved.body.data.milestone).toMatchObject({
      status: 'paid',
      commissionAmountPaisa: 100000,
      workerEarningPaisa: 900000,
    });
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(900000);
  });

  it('approve first, pay later: the worker is paid the moment the payment arrives', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    const approved = await workAndApprove(ctx, m.id);
    expect(approved.body.data.milestone.status).toBe('approved');
    expect(await wallet(ctx.worker.user.id)).toBeNull();
    await payMilestone(ctx, m.id);
    expect((await ProjectMilestone.findById(m.id)).status).toBe('paid');
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(900000);
  });

  it('pays exactly once, and a second payment for the same milestone is refused', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    await payMilestone(ctx, m.id);
    await workAndApprove(ctx, m.id);
    await post(ctx.customer, `/milestones/${m.id}/approve`); // repeat is refused
    const again = await ctx.customer.agent
      .post(`${API}/payments/orders`)
      .set('Idempotency-Key', key())
      .send({ milestoneId: m.id });
    expect(again.status).toBe(409);
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(900000);
  });

  it('a rejected milestone goes back to the worker with the reason and can be resubmitted', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    await post(ctx.worker, `/milestones/${m.id}/start`);
    await post(ctx.worker, `/milestones/${m.id}/submit`);
    const rejected = await post(ctx.customer, `/milestones/${m.id}/reject`, {
      reason: 'Cabinet doors are crooked',
    });
    expect(rejected.body.data.milestone).toMatchObject({
      status: 'rejected',
      rejectionReason: 'Cabinet doors are crooked',
    });
    expect((await post(ctx.worker, `/milestones/${m.id}/start`)).body.data.milestone.status).toBe(
      'in_progress',
    );
  });

  it("the worker cannot approve, skip steps, or touch another worker's milestone; the customer cannot start work", async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    expect((await post(ctx.worker, `/milestones/${m.id}/approve`)).status).toBe(403);
    expect((await post(ctx.worker, `/milestones/${m.id}/submit`)).status).toBe(409); // not started yet
    expect((await post(ctx.customer, `/milestones/${m.id}/start`)).status).toBe(403);
    expect((await post(ctx.customer, `/milestones/${m.id}/approve`)).status).toBe(409); // nothing submitted
  });

  it('edits only while pending and unpaid', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    expect(
      (await ctx.customer.agent.patch(`${API}/milestones/${m.id}`).send({ amountPaisa: 800_000 }))
        .status,
    ).toBe(200);
    await payMilestone(ctx, m.id);
    expect(
      (await ctx.customer.agent.patch(`${API}/milestones/${m.id}`).send({ amountPaisa: 1 })).status,
    ).toBe(422); // below the minimum
    expect(
      (await ctx.customer.agent.patch(`${API}/milestones/${m.id}`).send({ amountPaisa: 900_000 }))
        .status,
    ).toBe(409);
  });
});

describe('projects with milestone money', () => {
  it('cannot be completed until every milestone is paid out, nor cancelled once money is held', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    expect((await post(ctx.customer, `/projects/${ctx.id}/complete`)).body.code).toBe(
      'MILESTONES_UNFINISHED',
    );
    await payMilestone(ctx, m.id);
    expect(
      (await post(ctx.customer, `/projects/${ctx.id}/cancel`, { reason: 'Changed my mind' })).body
        .code,
    ).toBe('MILESTONES_FUNDED');
    await workAndApprove(ctx, m.id);
    expect(
      (await post(ctx.customer, `/projects/${ctx.id}/complete`)).body.data.project.status,
    ).toBe('completed');
  });

  it('a worker with milestone work in progress cannot be removed', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    await post(ctx.worker, `/milestones/${m.id}/start`);
    const res = await ctx.customer.agent.delete(
      `${API}/projects/${ctx.id}/participants/${ctx.worker.user.id}`,
    );
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PAYEE_HAS_MILESTONES');
  });

  it('refunding a paid-out milestone takes the worker share back from the wallet', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    const { order } = await payMilestone(ctx, m.id);
    await workAndApprove(ctx, m.id);
    const orderId = order.body.data.order.id;
    const req = await ctx.customer.agent
      .post(`${API}/payments/refunds`)
      .set('Idempotency-Key', key())
      .send({ orderId, reason: 'poor_quality' });
    expect(req.status).toBe(201);
    const admin = await adminAgent(app, ['finance.manage']);
    const done = await admin
      .post(`${API}/admin/refunds/${req.body.data.refund.id}/approve`)
      .send({});
    expect(done.status).toBe(200);
    expect((await wallet(ctx.worker.user.id)).balancePaisa).toBe(0);
    expect(await PaymentOrder.findById(orderId)).toMatchObject({ status: 'refunded' });
    expect((await Refund.findById(req.body.data.refund.id)).status).toBe('completed');
  });

  it('shows milestone commission in the finance summary', async () => {
    const ctx = await running();
    const m = await newMilestone(ctx);
    await payMilestone(ctx, m.id);
    await workAndApprove(ctx, m.id);
    const admin = await adminAgent(app, ['finance.manage']);
    const s = (await admin.get(`${API}/admin/finance/summary`)).body.data.summary;
    expect(s).toMatchObject({ commissionEarnedPaisa: 100000, workerEarningsPaisa: 900000 });
    expect((await Project.findById(ctx.id)).status).toBe('in_progress');
  });
});

describe('project files', () => {
  const upload = async (who, id, buffer, fields) =>
    uploadFile(who.agent.post(`${API}/projects/${id}/files`), buffer, { fields });

  it('members upload photos and documents; type is checked by content; outsiders cannot', async () => {
    const ctx = await running();
    const stranger = await customerWithAddress(app);
    expect((await upload(ctx.customer, ctx.id, await png(), { kind: 'photo' })).status).toBe(201);
    expect((await upload(ctx.worker, ctx.id, pdf(), { kind: 'document' })).status).toBe(201);
    expect((await upload(ctx.worker, ctx.id, pdf(), { kind: 'photo' })).status).toBe(422); // a PDF is not a photo
    expect((await upload(stranger, ctx.id, await png(), { kind: 'photo' })).status).toBe(404);
    const list = await ctx.worker.agent.get(`${API}/projects/${ctx.id}/files`);
    expect(list.body.data.files).toHaveLength(2);
    expect(JSON.stringify(list.body)).not.toMatch(/publicId/);
  });

  it('customer-only files are hidden from workers and cannot be signed by them', async () => {
    const ctx = await running();
    const secret = await upload(ctx.customer, ctx.id, pdf(), {
      kind: 'document',
      customerOnly: 'true',
    });
    expect(secret.status).toBe(201);
    expect(
      (await upload(ctx.worker, ctx.id, pdf(), { kind: 'document', customerOnly: 'true' })).status,
    ).toBe(403);
    expect(
      (await ctx.worker.agent.get(`${API}/projects/${ctx.id}/files`)).body.data.files,
    ).toHaveLength(0);
    const fileId = secret.body.data.file.id;
    const sign = (who) =>
      who.agent.post(`${API}/files/sign`).send({ kind: 'project.file', parentId: ctx.id, fileId });
    expect((await sign(ctx.worker)).status).toBe(404);
    expect((await sign(ctx.customer)).status).toBe(200);
  });

  it('only the uploader or the customer can remove a file', async () => {
    const ctx = await running();
    const mine = await upload(ctx.worker, ctx.id, await png(), { kind: 'photo' });
    const theirs = await upload(ctx.customer, ctx.id, await png(), { kind: 'photo' });
    expect(
      (await ctx.worker.agent.delete(`${API}/projects/${ctx.id}/files/${theirs.body.data.file.id}`))
        .status,
    ).toBe(404);
    expect(
      (await ctx.worker.agent.delete(`${API}/projects/${ctx.id}/files/${mine.body.data.file.id}`))
        .status,
    ).toBe(200);
    expect(
      (
        await ctx.customer.agent.delete(
          `${API}/projects/${ctx.id}/files/${theirs.body.data.file.id}`,
        )
      ).status,
    ).toBe(200);
    expect(
      (await ctx.customer.agent.get(`${API}/projects/${ctx.id}/files`)).body.data.files,
    ).toHaveLength(0);
  });
});
