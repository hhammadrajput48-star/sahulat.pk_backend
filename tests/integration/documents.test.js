import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import request from 'supertest';
import {
  AuditLog,
  WorkerDocument,
  WorkerProfile,
  WorkerVerification,
} from '../../src/models/index.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { filesIn, pdf, png, uploadFile } from '../fileHelpers.js';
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

const submit = async (agent, type = 'cnic_front', buffer, opts) =>
  uploadFile(agent.post(`${API}/workers/me/documents`), buffer ?? (await png()), {
    ...opts,
    fields: type ? { type } : {},
  });
const sign = (agent, parentId, fileId) =>
  agent.post(`${API}/files/sign`).send({ kind: 'worker.document', parentId, fileId });
const worker = async (name = 'Bilal Ahmed') =>
  readyWorker(app, [await makeCategory()], { fullName: name });
const stored = (userId) => filesIn(`worker-documents/${userId}`);

describe('submitting identity documents', () => {
  it('stores the file privately, returns only metadata and moves the worker to "documents submitted"', async () => {
    const w = await worker();
    const res = await submit(w.agent, 'cnic_front', await png(), { filename: 'cnic-front.png' });
    expect(res.status).toBe(201);
    const doc = res.body.data.document;
    expect(doc).toMatchObject({
      type: 'cnic_front',
      status: 'pending',
      file: { mimeType: 'image/png', access: 'private', originalName: 'cnic-front.png' },
    });
    expect(JSON.stringify(res.body)).not.toMatch(/publicId|worker-documents\/|provider/);
    expect(stored(w.user.id)).toHaveLength(1);

    const profile = await WorkerProfile.findOne({ user: w.user.id });
    expect(profile.verificationLevel).toBe('documents_submitted');
    const verification = await WorkerVerification.findOne({ workerProfile: profile._id });
    expect(verification.level).toBe('documents_submitted');
    expect(verification.history.map((h) => [h.from, h.to])).toEqual([
      ['registered', 'documents_submitted'],
    ]);
  });

  it('a second document does not change the level again; it is never auto-verified', async () => {
    const w = await worker();
    for (const type of ['cnic_front', 'cnic_back', 'selfie'])
      expect((await submit(w.agent, type, await png(20 + type.length, 20))).status).toBe(201);
    const profile = await WorkerProfile.findOne({ user: w.user.id });
    expect(profile.verificationLevel).toBe('documents_submitted');
    expect((await WorkerVerification.findOne({ workerProfile: profile._id })).history).toHaveLength(
      1,
    );
  });

  it('accepts a PDF certificate; PDFs are always served as a download', async () => {
    const w = await worker();
    const res = await submit(w.agent, 'skill_certificate', pdf(), {
      filename: 'diploma.pdf',
      contentType: 'application/pdf',
    });
    expect(res.status).toBe(201);
    expect(res.body.data.document.file.mimeType).toBe('application/pdf');
    const { url } = (await sign(w.agent, res.body.data.document.id, res.body.data.document.file.id))
      .body.data;
    const download = await w.agent
      .get(url)
      .buffer(true)
      .parse((r, cb) => {
        const c = [];
        r.on('data', (d) => c.push(d));
        r.on('end', () => cb(null, Buffer.concat(c)));
      });
    expect(download.headers['content-disposition']).toMatch(/^attachment;/);
    expect(download.headers['content-type']).toBe('application/pdf');
  });

  it('rejects bad input: unknown type, missing type, extra fields, disguised or oversized files, other roles', async () => {
    const w = await worker();
    const customer = await customerWithAddress(app);
    expect((await submit(w.agent, 'passport')).status).toBe(422);
    expect((await submit(w.agent, null)).status).toBe(422);
    expect(
      (
        await uploadFile(w.agent.post(`${API}/workers/me/documents`), await png(), {
          fields: { type: 'cnic_front', status: 'approved' },
        })
      ).status,
    ).toBe(422);
    expect(
      (await submit(w.agent, 'cnic_front', Buffer.from('not an image'), { filename: 'cnic.png' }))
        .status,
    ).toBe(422);
    expect(
      (
        await submit(w.agent, 'cnic_front', Buffer.from('<html></html>'), {
          filename: 'cnic.pdf',
          contentType: 'application/pdf',
        })
      ).status,
    ).toBe(422);
    expect((await submit(w.agent, 'cnic_front', Buffer.alloc(1024 * 1024 + 1024, 1))).status).toBe(
      413,
    );
    expect((await submit(customer.agent)).status).toBe(403);
    expect((await submit(request(app))).status).toBe(401);
    expect(stored(w.user.id)).toHaveLength(0);
    expect(await WorkerDocument.countDocuments()).toBe(0);
  });

  it('one pending/approved identity document per type; a rejected one can be re-submitted', async () => {
    const w = await worker();
    const admin = await adminAgent(app, ['workers.verify']);
    const first = (await submit(w.agent, 'cnic_front')).body.data.document;
    const again = await submit(w.agent, 'cnic_front', await png(30, 30));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('DOCUMENT_EXISTS');
    expect(stored(w.user.id)).toHaveLength(1); // the refused upload left no file behind

    await admin
      .post(`${API}/admin/worker-documents/${first.id}/decision`)
      .send({ decision: 'reject', reason: 'The photo is blurry' });
    expect((await submit(w.agent, 'cnic_front', await png(30, 30))).status).toBe(201);
    expect((await submit(w.agent, 'other')).status).toBe(201);
    expect((await submit(w.agent, 'other', await png(40, 40))).status).toBe(201); // "other" can repeat
  });
});

describe("a worker's own documents", () => {
  it('lists only their own documents, with review status and reason', async () => {
    const w1 = await worker('Bilal Ahmed');
    const w2 = await worker('Chand Khan');
    const admin = await adminAgent(app, ['workers.verify']);
    const doc = (await submit(w1.agent, 'cnic_front')).body.data.document;
    await submit(w2.agent, 'cnic_front');
    await admin
      .post(`${API}/admin/worker-documents/${doc.id}/decision`)
      .send({ decision: 'reject', reason: 'The photo is blurry' });

    const mine = (await w1.agent.get(`${API}/workers/me/documents`)).body.data.documents;
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({ status: 'rejected', rejectionReason: 'The photo is blurry' });
    expect(JSON.stringify(mine)).not.toContain('publicId');
    expect(
      (await (await customerWithAddress(app)).agent.get(`${API}/workers/me/documents`)).status,
    ).toBe(403);
  });

  it("can withdraw a pending or rejected document (file deleted), but not an approved one or someone else's", async () => {
    const w = await worker('Bilal Ahmed');
    const other = await worker('Chand Khan');
    const admin = await adminAgent(app, ['workers.verify']);
    const pending = (await submit(w.agent, 'cnic_front')).body.data.document;
    const approved = (await submit(w.agent, 'cnic_back')).body.data.document;
    await admin
      .post(`${API}/admin/worker-documents/${approved.id}/decision`)
      .send({ decision: 'approve' });

    expect((await other.agent.delete(`${API}/workers/me/documents/${pending.id}`)).status).toBe(
      404,
    );
    expect((await w.agent.delete(`${API}/workers/me/documents/${approved.id}`)).status).toBe(409);
    expect(stored(w.user.id)).toHaveLength(2);

    expect((await w.agent.delete(`${API}/workers/me/documents/${pending.id}`)).status).toBe(200);
    expect(stored(w.user.id)).toHaveLength(1);
    expect(await WorkerDocument.countDocuments({ _id: pending.id })).toBe(0);
    expect((await w.agent.delete(`${API}/workers/me/documents/${pending.id}`)).status).toBe(404);
  });
});

describe('who may open a CNIC image', () => {
  async function submitted() {
    const owner = await worker('Bilal Ahmed');
    const doc = (await submit(owner.agent, 'cnic_front')).body.data.document;
    return { owner, doc };
  }

  it('the owner and verification admins can; everyone else gets 404 or 401', async () => {
    const { owner, doc } = await submitted();
    const otherWorker = await worker('Chand Khan');
    const customer = await customerWithAddress(app);
    const verifier = await adminAgent(app, ['workers.verify']);
    const superAdmin = await adminAgent(app, ['super']);
    const bookingsAdmin = await adminAgent(app, ['bookings.manage']);
    const contentAdmin = await adminAgent(app, ['content.manage']);

    for (const allowed of [owner.agent, verifier, superAdmin])
      expect((await sign(allowed, doc.id, doc.file.id)).status).toBe(200);
    for (const denied of [otherWorker.agent, customer.agent, bookingsAdmin, contentAdmin])
      expect((await sign(denied, doc.id, doc.file.id)).status).toBe(404);
    expect((await sign(request(app), doc.id, doc.file.id)).status).toBe(401);
    expect((await sign(owner.agent, doc.id, oid)).status).toBe(404); // wrong file id
  });

  it('a signed CNIC link cannot be passed on to anyone else', async () => {
    const { owner, doc } = await submitted();
    const otherWorker = await worker('Chand Khan');
    const { url } = (await sign(owner.agent, doc.id, doc.file.id)).body.data;
    expect((await otherWorker.agent.get(url)).status).toBe(403);
    expect((await request(app).get(url)).status).toBe(401);
    expect((await owner.agent.get(url)).status).toBe(200);
  });

  it('every admin view of a CNIC is audited; the owner viewing it is not', async () => {
    const { owner, doc } = await submitted();
    const verifier = await adminAgent(app, ['workers.verify']);
    await owner.agent.get((await sign(owner.agent, doc.id, doc.file.id)).body.data.url);
    expect(await AuditLog.countDocuments({ action: 'file.admin_access' })).toBe(0);

    const res = await verifier.get((await sign(verifier, doc.id, doc.file.id)).body.data.url);
    expect(res.status).toBe(200);
    const entry = await AuditLog.findOne({ action: 'file.admin_access' });
    expect(entry).toMatchObject({ actorRole: 'admin' });
    expect(entry.entity).toMatchObject({ kind: 'worker.document' });
    expect(String(entry.entity.id)).toBe(doc.id);
  });

  it('after the worker deletes the document the link is dead and the file is gone', async () => {
    const { owner, doc } = await submitted();
    const { url } = (await sign(owner.agent, doc.id, doc.file.id)).body.data;
    await owner.agent.delete(`${API}/workers/me/documents/${doc.id}`);
    expect((await owner.agent.get(url)).status).toBe(404);
    expect(stored(owner.user.id)).toHaveLength(0);
  });
});

describe('admin document review', () => {
  it('lists the queue oldest-first with the worker name, filters and paginates', async () => {
    const w1 = await worker('Bilal Ahmed');
    const w2 = await worker('Chand Khan');
    const admin = await adminAgent(app, ['workers.verify']);
    const first = (await submit(w1.agent, 'cnic_front')).body.data.document;
    await submit(w2.agent, 'selfie');
    await submit(w2.agent, 'cnic_back');
    await admin
      .post(`${API}/admin/worker-documents/${first.id}/decision`)
      .send({ decision: 'approve' });

    const pending = await admin.get(`${API}/admin/worker-documents?status=pending`);
    expect(pending.body.data.documents.map((d) => d.type)).toEqual(['selfie', 'cnic_back']);
    expect(pending.body.data.documents[0].user.fullName).toBe('Chand Khan');
    expect(JSON.stringify(pending.body)).not.toContain('publicId');
    expect(
      (await admin.get(`${API}/admin/worker-documents?type=cnic_front`)).body.data.documents,
    ).toHaveLength(1);
    const page = await admin.get(`${API}/admin/worker-documents?limit=2&page=2`);
    expect(page.body.data.documents).toHaveLength(1);
    expect(page.body.meta).toMatchObject({ total: 3, totalPages: 2 });
    expect((await admin.get(`${API}/admin/worker-documents?status=bogus`)).status).toBe(422);
    expect(
      (await admin.get(`${API}/admin/worker-documents/${first.id}`)).body.data.document.status,
    ).toBe('approved');
    expect((await admin.get(`${API}/admin/worker-documents/${oid}`)).status).toBe(404);
  });

  it('approve/reject records the reviewer and an audit entry; rejection needs a reason', async () => {
    const w = await worker();
    const admin = await adminAgent(app, ['workers.verify']);
    const doc = (await submit(w.agent, 'cnic_front')).body.data.document;
    const decide = (body) =>
      admin.post(`${API}/admin/worker-documents/${doc.id}/decision`).send(body);

    expect((await decide({ decision: 'reject' })).status).toBe(422);
    expect((await decide({ decision: 'reject', reason: 'bad' })).status).toBe(422);
    expect((await decide({ decision: 'maybe' })).status).toBe(422);
    expect((await decide({ decision: 'approve', status: 'approved' })).status).toBe(422);

    const res = await decide({ decision: 'reject', reason: 'The photo is blurry' });
    expect(res.status).toBe(200);
    const stored = await WorkerDocument.findById(doc.id);
    expect(stored).toMatchObject({ status: 'rejected', rejectionReason: 'The photo is blurry' });
    expect(stored.reviewedBy).toBeTruthy();
    expect((await AuditLog.findOne({ action: 'worker_document.reject' })).actorRole).toBe('admin');
    expect((await decide({ decision: 'approve' })).status).toBe(409); // already reviewed
  });

  it('approving never verifies the worker by itself', async () => {
    const w = await worker();
    const admin = await adminAgent(app, ['workers.verify']);
    const doc = (await submit(w.agent, 'cnic_front')).body.data.document;
    await admin
      .post(`${API}/admin/worker-documents/${doc.id}/decision`)
      .send({ decision: 'approve' });
    expect((await WorkerProfile.findOne({ user: w.user.id })).verificationLevel).toBe(
      'documents_submitted',
    );
  });

  it('two admins deciding at the same moment: exactly one decision is recorded', async () => {
    const w = await worker();
    const a1 = await adminAgent(app, ['workers.verify']);
    const a2 = await adminAgent(app, ['super']);
    const doc = (await submit(w.agent, 'cnic_front')).body.data.document;
    const results = await Promise.all([
      a1.post(`${API}/admin/worker-documents/${doc.id}/decision`).send({ decision: 'approve' }),
      a2
        .post(`${API}/admin/worker-documents/${doc.id}/decision`)
        .send({ decision: 'reject', reason: 'Not readable' }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(
      await AuditLog.countDocuments({
        action: mongoose.trusted({ $in: ['worker_document.approve', 'worker_document.reject'] }),
      }),
    ).toBe(1);
  });

  it('is closed to customers, workers, anonymous users and admins without workers.verify', async () => {
    const w = await worker();
    const wrongAdmin = await adminAgent(app, ['content.manage', 'bookings.manage']);
    for (const agent of [w.agent, (await customerWithAddress(app)).agent, wrongAdmin]) {
      expect((await agent.get(`${API}/admin/worker-documents`)).status).toBe(403);
    }
    expect((await request(app).get(`${API}/admin/worker-documents`)).status).toBe(401);
  });
});
