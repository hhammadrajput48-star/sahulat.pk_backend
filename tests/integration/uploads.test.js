import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { AuditLog, Booking } from '../../src/models/index.js';
import { signFileToken } from '../../src/modules/files/files.service.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { filesIn, jpegWithExif, pdf, png, uploadFile } from '../fileHelpers.js';
import {
  API,
  adminAgent,
  assignedBooking,
  bookingWithQuote,
  createBooking,
  customerWithAddress,
  makeCategory,
  oid,
  readyWorker,
} from '../marketplaceHelpers.js';

const app = makeApp();

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

const attach = async (agent, bookingId, buffer, opts) =>
  uploadFile(agent.post(`${API}/bookings/${bookingId}/attachments`), buffer ?? (await png()), opts);
const addPhoto = async (agent, bookingId, kind = 'before', buffer, opts = {}) =>
  uploadFile(agent.post(`${API}/bookings/${bookingId}/photos`), buffer ?? (await png()), {
    ...opts,
    fields: kind ? { kind } : {},
  });
const sign = (agent, kind, parentId, fileId) =>
  agent.post(`${API}/files/sign`).send({ kind, parentId, fileId });

async function openBooking() {
  const category = await makeCategory();
  const customer = await customerWithAddress(app);
  const booking = await createBooking(customer, category);
  return { category, customer, booking };
}

describe('booking attachments (photos of the problem)', () => {
  it('the customer uploads a photo: metadata is returned, the storage key is not, the file is stored privately', async () => {
    const { customer, booking } = await openBooking();
    const res = await attach(customer.agent, booking.id, await png(), { filename: 'sparks.png' });
    expect(res.status).toBe(201);
    const file = res.body.data.attachment;
    expect(file).toMatchObject({
      mimeType: 'image/png',
      originalName: 'sparks.png',
      access: 'private',
    });
    expect(file.bytes).toBeGreaterThan(0);
    for (const hidden of ['publicId', 'provider', '_id']) expect(file).not.toHaveProperty(hidden);
    expect(JSON.stringify(res.body)).not.toMatch(/bookings\/[0-9a-f]{24}\//); // no storage path anywhere
    expect(filesIn(`bookings/${booking.id}`)).toHaveLength(1);

    const view = (await customer.agent.get(`${API}/bookings/${booking.id}`)).body.data.booking;
    expect(view.attachments).toHaveLength(1);
    expect(JSON.stringify(view)).not.toContain('publicId');
  });

  it('removes the location data from phone photos before storing them', async () => {
    const { customer, booking } = await openBooking();
    const res = await attach(customer.agent, booking.id, await jpegWithExif(), {
      filename: 'phone.jpg',
      contentType: 'image/jpeg',
    });
    expect(res.status).toBe(201);
    const stored = (await Booking.findById(booking.id)).attachments[0];
    const sign1 = await sign(
      customer.agent,
      'booking.attachment',
      booking.id,
      res.body.data.attachment.id,
    );
    const download = await customer.agent
      .get(sign1.body.data.url)
      .buffer(true)
      .parse((r, cb) => {
        const c = [];
        r.on('data', (d) => c.push(d));
        r.on('end', () => cb(null, Buffer.concat(c)));
      });
    expect(download.body.includes(Buffer.from('SECRET-HOME-LOCATION'))).toBe(false);
    expect(stored.mimeType).toBe('image/jpeg');
  });

  it('only the booking owner can upload: workers 403, other customers 404, anonymous 401', async () => {
    const { category, customer, booking } = await openBooking();
    const stranger = await customerWithAddress(app);
    const worker = await readyWorker(app, [category]);
    expect((await attach(worker.agent, booking.id)).status).toBe(403);
    expect((await attach(stranger.agent, booking.id)).status).toBe(404);
    expect((await attach(request(app), booking.id)).status).toBe(401);
    expect((await attach(customer.agent, oid)).status).toBe(404);
    expect(filesIn(`bookings/${booking.id}`)).toHaveLength(0);
  });

  it('rejects bad uploads with clear errors and stores nothing', async () => {
    const { customer, booking } = await openBooking();
    const url = `${API}/bookings/${booking.id}/attachments`;
    expect((await customer.agent.post(url)).status).toBe(422); // no file
    expect((await customer.agent.post(url).send({ file: 'hello' })).status).toBe(422); // JSON instead of a file
    expect(
      (await attach(customer.agent, booking.id, Buffer.from('plain text'), { filename: 'a.png' }))
        .status,
    ).toBe(422); // lying name
    expect(
      (
        await attach(
          customer.agent,
          booking.id,
          Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
          { filename: 'a.svg', contentType: 'image/svg+xml' },
        )
      ).status,
    ).toBe(422);
    expect(
      (
        await attach(customer.agent, booking.id, pdf(), {
          filename: 'a.pdf',
          contentType: 'application/pdf',
        })
      ).status,
    ).toBe(422); // photos only
    expect(
      (await uploadFile(customer.agent.post(url), await png(), { fields: { owner: oid } })).status,
    ).toBe(201); // extra text fields are ignored for attachments
    const wrongField = await customer.agent.post(url).attach('document', await png(), 'a.png');
    expect(wrongField.status).toBe(422);
    expect(filesIn(`bookings/${booking.id}`)).toHaveLength(1);
  });

  it('rejects files over the size limit with 413', async () => {
    const { customer, booking } = await openBooking();
    const tooBig = Buffer.alloc(1024 * 1024 + 1024, 1);
    const res = await attach(customer.agent, booking.id, tooBig, { filename: 'huge.png' });
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('FILE_TOO_LARGE');
    expect(filesIn(`bookings/${booking.id}`)).toHaveLength(0);
  });

  it('allows at most 10 photos and leaves no orphan file when refusing', async () => {
    const { customer, booking } = await openBooking();
    for (let i = 0; i < 10; i += 1)
      expect((await attach(customer.agent, booking.id, await png(16 + i, 16))).status).toBe(201);
    const eleventh = await attach(customer.agent, booking.id);
    expect(eleventh.status).toBe(409);
    expect(eleventh.body.code).toBe('UPLOAD_NOT_ALLOWED');
    expect(filesIn(`bookings/${booking.id}`)).toHaveLength(10);
    expect((await Booking.findById(booking.id)).attachments).toHaveLength(10);
  });

  it('is refused (and cleaned up) once the booking is closed', async () => {
    const { customer, booking } = await openBooking();
    await customer.agent.post(`${API}/bookings/${booking.id}/cancel`).send({});
    const res = await attach(customer.agent, booking.id);
    expect(res.status).toBe(409);
    expect(filesIn(`bookings/${booking.id}`)).toHaveLength(0);
  });

  it('the owner can remove a photo (file deleted); others cannot; not after the booking closes', async () => {
    const { customer, booking } = await openBooking();
    const stranger = await customerWithAddress(app);
    const id = (await attach(customer.agent, booking.id)).body.data.attachment.id;
    expect(
      (await stranger.agent.delete(`${API}/bookings/${booking.id}/attachments/${id}`)).status,
    ).toBe(404);
    expect(filesIn(`bookings/${booking.id}`)).toHaveLength(1);
    expect(
      (await customer.agent.delete(`${API}/bookings/${booking.id}/attachments/${id}`)).status,
    ).toBe(200);
    expect(filesIn(`bookings/${booking.id}`)).toHaveLength(0);
    expect(
      (await customer.agent.delete(`${API}/bookings/${booking.id}/attachments/${id}`)).status,
    ).toBe(404);

    const again = (await attach(customer.agent, booking.id)).body.data.attachment.id;
    await customer.agent.post(`${API}/bookings/${booking.id}/cancel`).send({});
    expect(
      (await customer.agent.delete(`${API}/bookings/${booking.id}/attachments/${again}`)).status,
    ).toBe(409);
  });

  it('workers who can only quote never see the attachments', async () => {
    const { category, customer, booking } = await openBooking();
    await attach(customer.agent, booking.id);
    const worker = await readyWorker(app, [category]);
    const view = (await worker.agent.get(`${API}/bookings/${booking.id}`)).body.data.booking;
    expect(view).not.toHaveProperty('attachments');
  });
});

describe('work photos (before / after)', () => {
  it('the assigned worker uploads before/after photos; they show in the booking', async () => {
    const { customer, worker, booking } = await assignedBooking(app);
    const before = await addPhoto(worker.agent, booking.id, 'before');
    expect(before.status).toBe(201);
    expect(before.body.data.photo).toMatchObject({
      kind: 'before',
      file: { mimeType: 'image/png' },
    });
    expect(before.body.data.photo.file).not.toHaveProperty('publicId');

    await worker.agent.post(`${API}/bookings/${booking.id}/start`);
    expect((await addPhoto(worker.agent, booking.id, 'after')).status).toBe(201);
    const view = (await customer.agent.get(`${API}/bookings/${booking.id}`)).body.data.booking;
    expect(view.workPhotos.map((p) => p.kind)).toEqual(['before', 'after']);
  });

  it('validates the kind and the role', async () => {
    const { customer, worker, booking, category } = await assignedBooking(app);
    const other = await readyWorker(app, [category], { fullName: 'Other Omar' });
    expect((await addPhoto(worker.agent, booking.id, 'sideways')).status).toBe(422);
    expect((await addPhoto(worker.agent, booking.id, null)).status).toBe(422);
    expect(
      (
        await uploadFile(worker.agent.post(`${API}/bookings/${booking.id}/photos`), await png(), {
          fields: { kind: 'before', uploadedBy: oid },
        })
      ).status,
    ).toBe(422);
    expect((await addPhoto(customer.agent, booking.id)).status).toBe(403);
    expect((await addPhoto(other.agent, booking.id)).status).toBe(404);
    expect((await addPhoto(request(app), booking.id)).status).toBe(401);
    expect(filesIn(`bookings/${booking.id}/work`)).toHaveLength(0);
  });

  it('is only possible while the job is active', async () => {
    const { worker, booking } = await bookingWithQuote(app);
    expect((await addPhoto(worker.agent, booking.id)).status).toBe(404); // not assigned yet
    const done = await assignedBooking(app);
    await done.worker.agent.post(`${API}/bookings/${done.booking.id}/start`);
    await done.worker.agent.post(`${API}/bookings/${done.booking.id}/complete`);
    await done.customer.agent.post(`${API}/bookings/${done.booking.id}/confirm`);
    const late = await addPhoto(done.worker.agent, done.booking.id);
    expect(late.status).toBe(409);
    expect(filesIn(`bookings/${done.booking.id}/work`)).toHaveLength(0);
  });
});

describe('signed download links', () => {
  async function withPhoto() {
    const ctx = await assignedBooking(app);
    const photo = (await addPhoto(ctx.worker.agent, ctx.booking.id, 'before', await png(20, 20)))
      .body.data.photo;
    const attachment = (await attach(ctx.customer.agent, ctx.booking.id, await png(24, 24))).body
      .data.attachment;
    return { ...ctx, photo, attachment };
  }
  const bytes = (agent, url) =>
    agent
      .get(url)
      .buffer(true)
      .parse((r, cb) => {
        const c = [];
        r.on('data', (d) => c.push(d));
        r.on('end', () => cb(null, Buffer.concat(c)));
      });

  it('signs a link, then serves the exact stored image with hardened headers', async () => {
    const { customer, booking, attachment } = await withPhoto();
    const link = await sign(customer.agent, 'booking.attachment', booking.id, attachment.id);
    expect(link.status).toBe(200);
    expect(link.body.data.url).toMatch(/^\/api\/v1\/files\/[\w-]+\.[\w-]+$/);
    const minutes = (new Date(link.body.data.expiresAt) - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(4.5);
    expect(minutes).toBeLessThanOrEqual(5);

    const res = await bytes(customer.agent, link.body.data.url);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('image/png');
    expect(res.headers['content-disposition']).toMatch(/^inline; filename="photo\.png"/);
    expect(res.headers['cache-control']).toBe('private, no-store');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toBe("default-src 'none'; sandbox");
    expect(res.headers['cross-origin-resource-policy']).toBe('same-site');
    expect(res.body.subarray(1, 4).toString()).toBe('PNG');
  });

  it('the link is useless without the owner session, for anyone else, or after tampering/expiry', async () => {
    const { customer, worker, booking, attachment } = await withPhoto();
    const { url } = (await sign(customer.agent, 'booking.attachment', booking.id, attachment.id))
      .body.data;

    expect((await request(app).get(url)).status).toBe(401); // anonymous holding the link
    expect((await worker.agent.get(url)).status).toBe(403); // another logged-in user holding the link
    expect((await customer.agent.get(`${url}x`)).status).toBe(403); // tampered signature
    const [body, sig] = url.split('/').pop().split('.');
    const forged = Buffer.from(
      JSON.stringify({ ...JSON.parse(Buffer.from(body, 'base64url')), u: worker.user.id }),
    ).toString('base64url');
    expect((await worker.agent.get(`${API}/files/${forged}.${sig}`)).status).toBe(403); // re-targeted at another user
    expect((await customer.agent.get(`${API}/files/short`)).status).toBe(422);

    const expired = signFileToken(
      {
        kind: 'booking.attachment',
        parentId: booking.id,
        fileId: attachment.id,
        userId: customer.user.id,
      },
      Date.now() - 10 * 60_000,
    );
    expect((await customer.agent.get(`${API}/files/${expired.token}`)).status).toBe(403);
    expect((await customer.agent.get(url)).status).toBe(200); // the real link still works
  });

  it('only people with access to the booking can get a link; everyone else sees 404', async () => {
    const { category, customer, worker, booking, photo, attachment } = await withPhoto();
    const stranger = await customerWithAddress(app);
    const otherWorker = await readyWorker(app, [category], { fullName: 'Other Omar' });
    const bookingsAdmin = await adminAgent(app, ['bookings.manage']);
    const contentAdmin = await adminAgent(app, ['content.manage']);
    const attempts = (agent) => [
      sign(agent, 'booking.attachment', booking.id, attachment.id),
      sign(agent, 'booking.photo', booking.id, photo.id),
    ];

    for (const allowed of [customer.agent, worker.agent, bookingsAdmin]) {
      for (const r of await Promise.all(attempts(allowed))) expect(r.status).toBe(200);
    }
    for (const denied of [stranger.agent, otherWorker.agent, contentAdmin, request(app)]) {
      const results = await Promise.all(attempts(denied));
      for (const r of results) expect([401, 404]).toContain(r.status);
      expect(results.filter((r) => r.status === 200)).toHaveLength(0);
    }
  });

  it('rejects unknown kinds and mismatched ids; the same file id under another booking does not work', async () => {
    const { customer, booking, attachment } = await withPhoto();
    const other = await openBooking();
    expect((await sign(customer.agent, 'made.up', booking.id, attachment.id)).status).toBe(422);
    expect((await sign(customer.agent, 'booking.attachment', booking.id, oid)).status).toBe(404);
    expect((await sign(customer.agent, 'booking.attachment', 'nope', attachment.id)).status).toBe(
      422,
    );
    expect(
      (await sign(other.customer.agent, 'booking.attachment', other.booking.id, attachment.id))
        .status,
    ).toBe(404);
    expect((await sign(customer.agent, 'booking.photo', booking.id, attachment.id)).status).toBe(
      404,
    ); // right id, wrong kind
  });

  it('access is checked again at download: a link stops working when access is withdrawn', async () => {
    const { customer, worker, booking, photo } = await withPhoto();
    const { url } = (await sign(customer.agent, 'booking.photo', booking.id, photo.id)).body.data;
    const workerLink = (await sign(worker.agent, 'booking.photo', booking.id, photo.id)).body.data
      .url;
    expect((await worker.agent.get(workerLink)).status).toBe(200);

    expect(
      (await worker.agent.post(`${API}/bookings/${booking.id}/withdraw`).send({})).status,
    ).toBe(200); // worker no longer assigned
    expect((await worker.agent.get(workerLink)).status).toBe(404);
    expect((await customer.agent.get(url)).status).toBe(200); // the owner is unaffected
  });

  it('an admin opening a customer file is written to the audit log; the owner is not', async () => {
    const { customer, booking, attachment } = await withPhoto();
    const admin = await adminAgent(app, ['bookings.manage']);
    const ownerLink = (await sign(customer.agent, 'booking.attachment', booking.id, attachment.id))
      .body.data.url;
    await customer.agent.get(ownerLink);
    expect(await AuditLog.countDocuments({ action: 'file.admin_access' })).toBe(0);

    const adminLink = (await sign(admin, 'booking.attachment', booking.id, attachment.id)).body.data
      .url;
    expect((await admin.get(adminLink)).status).toBe(200);
    const entry = await AuditLog.findOne({ action: 'file.admin_access' }).select('+changes');
    expect(entry).toMatchObject({ actorRole: 'admin' });
    expect(String(entry.entity.id)).toBe(booking.id);
    expect(entry.changes.fileId).toBe(attachment.id);
  });

  it('a file missing from storage is a clean 404, not a crash', async () => {
    const { customer, booking, attachment } = await withPhoto();
    const fs = await import('node:fs');
    const path = await import('node:path');
    const stored = (await Booking.findById(booking.id)).attachments[0];
    fs.rmSync(path.resolve(process.env.UPLOAD_DIR, stored.publicId));
    const { url } = (await sign(customer.agent, 'booking.attachment', booking.id, attachment.id))
      .body.data;
    expect((await customer.agent.get(url)).status).toBe(404);
  });
});
