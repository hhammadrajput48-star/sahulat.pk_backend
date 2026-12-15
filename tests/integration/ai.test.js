import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import sharp from 'sharp';
import { AIConversation, AIDesign, AIDiagnosis, Booking } from '../../src/models/index.js';
import { makeApp } from '../authHelpers.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';
import { png } from '../fileHelpers.js';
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

const post = (who, path, data = {}) => who.agent.post(`${API}${path}`).send(data);
const get = (who, path) => who.agent.get(`${API}${path}`);

const createDesign = async (who, fields = {}, file) => {
  let r = who.agent.post(`${API}/ai/designs`);
  const all = {
    eventType: 'birthday',
    budgetPaisa: '5000000',
    style: 'modern',
    colors: 'gold, white',
    ...fields,
  };
  for (const [k, v] of Object.entries(all)) r = r.field(k, v);
  return r.attach('file', file ?? (await png()), {
    filename: 'room.png',
    contentType: 'image/png',
  });
};

describe('AI decoration designs', () => {
  it('creates suggestions from a photo and saves them as estimates', async () => {
    const customer = await customerWithAddress(app);
    const res = await createDesign(customer);
    expect(res.status).toBe(201);
    const d = res.body.data.design;
    expect(d.status).toBe('completed');
    expect(d.suggestions.length).toBeGreaterThanOrEqual(2);
    expect(d.suggestions.every((s) => s.isEstimate === true)).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/publicId|storage/);
    const row = await AIDesign.findById(d.id);
    expect(String(row.customer)).toBe(customer.user.id);
    expect(row.preferences.colors).toEqual(['gold', 'white']);
  });

  it('rejects non-images, missing files, unknown fields and workers', async () => {
    const customer = await customerWithAddress(app);
    const notImage = await createDesign(customer, {}, Buffer.from('just text, not an image'));
    expect(notImage.status).toBe(422);
    expect((await createDesign(customer, { eventType: 'funeral' })).status).toBe(422);
    expect((await createDesign(customer, { owner: 'x' })).status).toBe(422);
    const noFile = await customer.agent.post(`${API}/ai/designs`).field('eventType', 'birthday');
    expect(noFile.status).toBeGreaterThanOrEqual(400);
    const worker = await readyWorker(app, [await makeCategory()]);
    expect((await createDesign(worker)).status).toBe(403);
    expect((await request(app).get(`${API}/ai/designs`)).status).toBe(401);
  });

  it("keeps one customer's designs and photos private from another", async () => {
    const a = await customerWithAddress(app);
    const b = await customerWithAddress(app);
    const d = (await createDesign(a)).body.data.design;
    expect((await get(b, `/ai/designs/${d.id}`)).status).toBe(404);
    expect((await get(b, '/ai/designs')).body.data.designs).toHaveLength(0);
    expect(
      (await post(b, `/ai/designs/${d.id}/select`, { suggestionId: d.suggestions[0].id })).status,
    ).toBe(404);
    const sign = (who) =>
      post(who, '/files/sign', { kind: 'ai.design', parentId: d.id, fileId: d.imageId });
    expect((await sign(a)).status).toBe(200);
    expect((await sign(b)).status).toBe(404);
  });

  it('selects a suggestion and turns it into an open booking, once', async () => {
    const customer = await customerWithAddress(app);
    const category = await makeCategory('Decoration');
    const d = (await createDesign(customer)).body.data.design;

    expect(
      (
        await post(customer, `/ai/designs/${d.id}/request-quote`, {
          categoryId: category.id,
          addressId: customer.addressId,
        })
      ).status,
    ).toBe(409);
    expect(
      (
        await post(customer, `/ai/designs/${d.id}/select`, {
          suggestionId: '507f1f77bcf86cd799439011',
        })
      ).status,
    ).toBe(409);
    expect(
      (await post(customer, `/ai/designs/${d.id}/select`, { suggestionId: d.suggestions[0].id }))
        .status,
    ).toBe(200);

    const quote = await post(customer, `/ai/designs/${d.id}/request-quote`, {
      categoryId: category.id,
      addressId: customer.addressId,
    });
    expect(quote.status).toBe(201);
    const booking = await Booking.findById(quote.body.data.booking.id);
    expect(booking.status).toBe('open');
    expect(booking.description).toMatch(/AI estimate/);
    expect(
      (
        await post(customer, `/ai/designs/${d.id}/request-quote`, {
          categoryId: category.id,
          addressId: customer.addressId,
        })
      ).status,
    ).toBe(409);
    expect(await Booking.countDocuments()).toBe(1);
  });
});

describe('AI photo checks', () => {
  it('diagnoses a problem photo into a category suggestion without storing the photo', async () => {
    const category = await makeCategory('Plumber');
    const customer = await customerWithAddress(app);
    // random pixels do not compress, so the cleaned photo stays big enough for the mock to treat it as usable
    const big = await sharp(randomBytes(64 * 64 * 3), {
      raw: { width: 64, height: 64, channels: 3 },
    })
      .png()
      .toBuffer();
    const res = await customer.agent
      .post(`${API}/ai/photo-diagnosis`)
      .attach('file', big, { filename: 'leak.png', contentType: 'image/png' });
    expect(res.status).toBe(200);
    const d = res.body.data.diagnosis;
    expect(d.category).toMatchObject({ id: String(category._id) });
    expect(d.urgency).toBe('high');
    expect(d.suggestedBooking.categoryId).toBe(d.category.id);
    expect(d.useEmergencyBooking).toBe(false);
    expect(JSON.stringify(res.body)).not.toMatch(/publicId|storage/);
    expect(await AIDiagnosis.countDocuments()).toBe(1);
    expect(await Booking.countDocuments()).toBe(0);
  });

  it('refuses unusable photos, non-images, workers and logged-out users', async () => {
    await makeCategory('Plumber');
    const customer = await customerWithAddress(app);
    const tiny = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==',
      'base64',
    );
    const unusable = await customer.agent
      .post(`${API}/ai/photo-diagnosis`)
      .attach('file', tiny, { filename: 'x.png', contentType: 'image/png' });
    expect(unusable.status).toBe(422);
    const notImage = await customer.agent
      .post(`${API}/ai/photo-diagnosis`)
      .attach('file', Buffer.from('plain text file'), {
        filename: 'x.png',
        contentType: 'image/png',
      });
    expect(notImage.status).toBe(422);
    const worker = await readyWorker(app, [await makeCategory()]);
    const asWorker = await worker.agent
      .post(`${API}/ai/photo-diagnosis`)
      .attach('file', tiny, { filename: 'x.png', contentType: 'image/png' });
    expect(asWorker.status).toBe(403);
    expect((await request(app).post(`${API}/ai/photo-diagnosis`)).status).toBe(401);
  });
});

describe('AI voice booking assistant', () => {
  const setup = async () => {
    const category = await makeCategory('Plumber');
    const customer = await customerWithAddress(app);
    return { category, customer };
  };
  const start = (customer, body = { consent: true }) =>
    post(customer, '/ai/voice/conversations', body);

  it('will not start without explicit consent', async () => {
    const { customer } = await setup();
    expect((await start(customer, {})).status).toBe(422);
    expect((await start(customer, { consent: false })).status).toBe(422);
    expect((await start(customer, { consent: 'yes' })).status).toBe(422);
    const ok = await start(customer);
    expect(ok.status).toBe(201);
    const row = await AIConversation.findById(ok.body.data.conversation.id);
    expect(row.consent.givenAt).toBeInstanceOf(Date);
  });

  it('builds a draft turn by turn and creates a booking ONLY after confirm', async () => {
    const { customer } = await setup();
    const id = (await start(customer)).body.data.conversation.id;
    const say = (text) => post(customer, `/ai/voice/conversations/${id}/messages`, { text });

    expect((await post(customer, `/ai/voice/conversations/${id}/confirm`)).status).toBe(409);
    const first = await say('Mera nal leak kar raha hai kitchen mein');
    expect(first.status).toBe(200);
    expect(first.body.data.conversation.status).toBe('active');
    const second = await say('Kal shaam 6 baje');
    expect(second.body.data.conversation.status).toBe('awaiting_confirmation');
    expect(await Booking.countDocuments()).toBe(0); // nothing is booked just because the draft is complete

    const confirm = await post(customer, `/ai/voice/conversations/${id}/confirm`);
    expect(confirm.status).toBe(201);
    expect(await Booking.countDocuments()).toBe(1);
    expect((await post(customer, `/ai/voice/conversations/${id}/confirm`)).status).toBe(409);
    expect(await Booking.countDocuments()).toBe(1);
    expect((await say('one more thing')).status).toBe(409);
  });

  it('keeps transcripts hidden by default, deletable, and private to the owner', async () => {
    const { customer } = await setup();
    const other = await customerWithAddress(app);
    const id = (await start(customer)).body.data.conversation.id;
    await post(customer, `/ai/voice/conversations/${id}/messages`, { text: 'Bijli ka masla hai' });

    expect(
      (await get(customer, `/ai/voice/conversations/${id}`)).body.data.conversation,
    ).not.toHaveProperty('messages');
    const withText = await get(customer, `/ai/voice/conversations/${id}?transcript=true`);
    expect(withText.body.data.conversation.messages).toHaveLength(2);
    expect((await get(other, `/ai/voice/conversations/${id}`)).status).toBe(404);
    expect(
      (await post(other, `/ai/voice/conversations/${id}/messages`, { text: 'hello there' })).status,
    ).toBe(404);
    expect(
      (await other.agent.delete(`${API}/ai/voice/conversations/${id}/transcript`)).status,
    ).toBe(404);

    expect(
      (await customer.agent.delete(`${API}/ai/voice/conversations/${id}/transcript`)).status,
    ).toBe(200);
    const after = await get(customer, `/ai/voice/conversations/${id}?transcript=true`);
    expect(after.body.data.conversation.messages).toHaveLength(0);
  });

  it('rejects markup and extra fields, and cancelled conversations cannot continue', async () => {
    const { customer } = await setup();
    const id = (await start(customer)).body.data.conversation.id;
    const say = (b) => post(customer, `/ai/voice/conversations/${id}/messages`, b);
    expect((await say({ text: '<script>x</script>' })).status).toBe(422);
    expect((await say({ text: 'hello', role: 'assistant' })).status).toBe(422);
    expect((await post(customer, `/ai/voice/conversations/${id}/cancel`)).status).toBe(200);
    expect((await say({ text: 'hello again' })).status).toBe(409);
  });
});

describe('AI usage monitoring', () => {
  it('is for admins with the ai.monitor permission only', async () => {
    const customer = await customerWithAddress(app);
    await createDesign(customer);
    const allowed = await adminAgent(app, ['ai.monitor']);
    const denied = await adminAgent(app, ['content.manage']);
    const res = await allowed.get(`${API}/admin/ai/usage`);
    expect(res.status).toBe(200);
    expect(res.body.data.designs.count).toBe(1);
    expect((await denied.get(`${API}/admin/ai/usage`)).status).toBe(403);
    expect((await get(customer, '/admin/ai/usage')).status).toBe(403);
  });
});
