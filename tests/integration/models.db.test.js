import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import mongoose from 'mongoose';
import * as M from '../../src/models/index.js';
import { clearDb, connectTestDb, dropTestDb } from '../dbHelper.js';

// Verifies the Phase 2 rules against a real MongoDB server (unique/partial indexes, TTL, geo, guards).
const oid = () => new mongoose.Types.ObjectId();
const rejectsDuplicate = (promise) => expect(promise).rejects.toMatchObject({ code: 11000 });
const address = {
  line1: 'House 1',
  area: 'DHA',
  city: 'Karachi',
  location: { type: 'Point', coordinates: [67.0, 24.8] },
};

beforeAll(connectTestDb);
afterAll(dropTestDb);
beforeEach(clearDb);

describe('unique and partial indexes on a real database', () => {
  it('User: email and phone are unique (email case-insensitive)', async () => {
    const base = { fullName: 'Ali Khan', passwordHash: 'x', role: 'customer' };
    await M.User.create({ ...base, email: 'a@b.com', phone: '+923001112222' });
    await rejectsDuplicate(M.User.create({ ...base, email: 'A@B.com' }));
    await rejectsDuplicate(M.User.create({ ...base, email: 'c@d.com', phone: '+923001112222' }));
    await M.User.create({ ...base, email: 'e@f.com' }); // users without a phone do not collide
    await M.User.create({ ...base, email: 'g@h.com' });
  });

  it('Address: only one default per user, but many non-defaults and defaults for different users', async () => {
    const user = oid();
    await M.Address.create({ ...address, user, isDefault: true });
    await rejectsDuplicate(M.Address.create({ ...address, user, isDefault: true }));
    await M.Address.create({ ...address, user });
    await M.Address.create({ ...address, user });
    await M.Address.create({ ...address, user: oid(), isDefault: true });
  });

  it('Review: one review per booking', async () => {
    const base = { booking: oid(), customer: oid(), worker: oid(), rating: 5 };
    await M.Review.create(base);
    await rejectsDuplicate(M.Review.create({ ...base, customer: oid() }));
  });

  it('Quote: one quote per worker per booking and one accepted quote per booking', async () => {
    const booking = oid();
    const worker = oid();
    await M.Quote.create({ booking, worker, amountPaisa: 100000 });
    await rejectsDuplicate(M.Quote.create({ booking, worker, amountPaisa: 120000 }));
    await M.Quote.create({ booking, worker: oid(), amountPaisa: 90000, status: 'accepted' });
    await M.Quote.create({ booking, worker: oid(), amountPaisa: 95000, status: 'rejected' });
    await rejectsDuplicate(
      M.Quote.create({ booking, worker: oid(), amountPaisa: 80000, status: 'accepted' }),
    );
  });

  it('EmergencyRequest: a duplicate active request is impossible, a new one is allowed after the first ends', async () => {
    const customer = oid();
    const category = oid();
    const base = { customer, category, description: 'Gas leak', address };
    const activeKey = `${customer}:${category}`;
    const first = await M.EmergencyRequest.create({ ...base, activeKey });
    await rejectsDuplicate(M.EmergencyRequest.create({ ...base, activeKey }));
    await M.EmergencyRequest.updateOne(
      { _id: first._id },
      { $unset: { activeKey: 1 }, $set: { status: 'cancelled' } },
    );
    await M.EmergencyRequest.create({ ...base, activeKey });
  });

  it('Chat: one chat per booking', async () => {
    const booking = oid();
    const base = { type: 'booking', booking, participants: [oid(), oid()] };
    await M.Chat.create(base);
    await rejectsDuplicate(M.Chat.create(base));
  });

  it('Payments: duplicate idempotency keys and webhook events are rejected', async () => {
    const customer = oid();
    const order = {
      customer,
      purpose: 'booking',
      booking: oid(),
      amountPaisa: 500000,
      provider: 'testpay',
      idempotencyKey: 'order-key-0001',
    };
    await M.PaymentOrder.create(order);
    await rejectsDuplicate(M.PaymentOrder.create({ ...order, booking: oid() }));

    const event = {
      paymentOrder: oid(),
      provider: 'testpay',
      eventId: 'evt_1',
      type: 'capture',
      status: 'succeeded',
      amountPaisa: 500000,
      signatureVerified: true,
    };
    await M.PaymentTransaction.create(event);
    await rejectsDuplicate(M.PaymentTransaction.create(event));
  });

  it('Milestones are unique per project order number', async () => {
    const project = oid();
    await M.ProjectMilestone.create({ project, title: 'Phase 1', order: 1, amountPaisa: 100000 });
    await rejectsDuplicate(
      M.ProjectMilestone.create({ project, title: 'Again', order: 1, amountPaisa: 100000 }),
    );
  });
});

describe('the ledger on a real database', () => {
  const tx = (extra = {}) => ({
    wallet: oid(),
    user: oid(),
    type: 'earning',
    direction: 'credit',
    amountPaisa: 450000,
    balanceAfterPaisa: 450000,
    idempotencyKey: 'earn-booking-0001',
    ...extra,
  });

  it('is idempotent per wallet and each entry can be reversed only once', async () => {
    const wallet = oid();
    const original = await M.WalletTransaction.create(tx({ wallet }));
    await rejectsDuplicate(M.WalletTransaction.create(tx({ wallet })));
    await M.WalletTransaction.create(tx({ wallet: oid() })); // same key, different wallet: fine

    const reversal = (key) =>
      tx({
        wallet,
        type: 'reversal',
        direction: 'debit',
        reversalOf: original._id,
        balanceAfterPaisa: 0,
        idempotencyKey: key,
      });
    await M.WalletTransaction.create(reversal('reverse-0001'));
    await rejectsDuplicate(M.WalletTransaction.create(reversal('reverse-0002')));
  });

  it('refuses to change or delete a saved entry', async () => {
    const saved = await M.WalletTransaction.create(tx());
    saved.amountPaisa = 1;
    await expect(saved.save()).rejects.toMatchObject({ name: 'ImmutableRecordError' });
    await expect(
      M.WalletTransaction.updateOne({ _id: saved._id }, { $set: { amountPaisa: 1 } }),
    ).rejects.toMatchObject({ name: 'ImmutableRecordError' });
    await expect(M.WalletTransaction.deleteOne({ _id: saved._id })).rejects.toMatchObject({
      name: 'ImmutableRecordError',
    });
    expect((await M.WalletTransaction.findById(saved._id)).amountPaisa).toBe(450000);
  });

  it('audit log entries are append-only', async () => {
    const saved = await M.AuditLog.create({ action: 'worker.verify', outcome: 'success' });
    await expect(M.AuditLog.deleteMany({})).rejects.toMatchObject({ name: 'ImmutableRecordError' });
    expect(await M.AuditLog.countDocuments({ _id: saved._id })).toBe(1);
  });

  it('business records cannot be hard-deleted, except by an explicit retention job', async () => {
    const user = await M.User.create({
      fullName: 'Ali Khan',
      email: 'a@b.com',
      passwordHash: 'x',
      role: 'customer',
    });
    await expect(M.User.deleteOne({ _id: user._id })).rejects.toMatchObject({
      name: 'HardDeleteBlockedError',
    });
    await expect(user.deleteOne()).rejects.toMatchObject({ name: 'HardDeleteBlockedError' });
    expect(await M.User.countDocuments({ _id: user._id })).toBe(1);
    await M.User.deleteOne({ _id: user._id }).setOptions({ allowHardDelete: true });
    expect(await M.User.countDocuments({ _id: user._id })).toBe(0);
  });
});

describe('geo and retention indexes on a real database', () => {
  it('finds nearby workers with a $near query, nearest first, and respects the radius', async () => {
    await M.WorkerProfile.create({
      user: oid(),
      location: { type: 'Point', coordinates: [67.0011, 24.8607] },
      headline: 'near',
    });
    await M.WorkerProfile.create({
      user: oid(),
      location: { type: 'Point', coordinates: [67.2, 25.1] },
      headline: 'far',
    }); // ~33 km away
    await M.WorkerProfile.create({ user: oid(), headline: 'no location' });
    const within = (meters) =>
      M.WorkerProfile.find({
        location: mongoose.trusted({
          $near: { $geometry: { type: 'Point', coordinates: [67.0, 24.86] }, $maxDistance: meters },
        }),
      });
    expect((await within(10_000)).map((w) => w.headline)).toEqual(['near']);
    expect((await within(50_000)).map((w) => w.headline)).toEqual(['near', 'far']);
  });

  it('creates TTL indexes for notifications, AI conversations, call logs and refresh tokens', async () => {
    const ttl = async (Model) =>
      (await Model.collection.indexes()).find((i) => i.expireAfterSeconds !== undefined);
    await Promise.all(
      [M.Notification, M.AIConversation, M.AICallLog, M.RefreshToken].map((m) => m.init()),
    );
    expect((await ttl(M.Notification)).key).toEqual({ expiresAt: 1 });
    expect((await ttl(M.AIConversation)).key).toEqual({ purgeAt: 1 });
    expect((await ttl(M.AICallLog)).key).toEqual({ purgeAt: 1 });
    expect((await ttl(M.RefreshToken)).key).toEqual({ expiresAt: 1 });
  });

  it('every model accepts a minimal valid document (no index or schema conflicts on insert)', async () => {
    const worker = await M.WorkerProfile.create({
      user: oid(),
      categories: [oid()],
      serviceAreas: ['DHA'],
      skills: [{ name: 'Wiring' }],
      location: { type: 'Point', coordinates: [67, 24] },
    });
    expect(worker.id).toBeTruthy();
    const booking = await M.Booking.create({
      customer: oid(),
      category: oid(),
      title: 'Fix',
      description: 'Fix wiring',
      address,
    });
    expect(booking.bookingNumber).toMatch(/^BK-/);
    const project = await M.Project.create({
      customer: oid(),
      title: 'Flat',
      description: 'Renovation',
      type: 'home_renovation',
      location: address,
      participants: [{ user: oid() }],
    });
    expect(project.id).toBeTruthy();
    const emergency = await M.EmergencyRequest.create({
      customer: oid(),
      category: oid(),
      description: 'Leak',
      address,
      candidates: [{ worker: oid() }],
    });
    expect(emergency.id).toBeTruthy();
    const design = await M.AIDesign.create({
      customer: oid(),
      image: { publicId: 'p/1', mimeType: 'image/jpeg', bytes: 10 },
      eventType: 'birthday',
      suggestions: [{ title: 'A', description: 'B' }],
    });
    expect(design.suggestions[0].isEstimate).toBe(true);
    const conversation = await M.AIConversation.create({
      customer: oid(),
      messages: [{ role: 'user', content: 'hi' }],
    });
    expect((await M.AIConversation.findById(conversation._id)).messages).toBeUndefined(); // transcript hidden by default
    expect(
      (await M.AIConversation.findById(conversation._id).select('+messages')).messages,
    ).toHaveLength(1);
    expect(
      await M.Complaint.create({
        customer: oid(),
        worker: oid(),
        booking: oid(),
        category: 'no_show',
        description: 'Never arrived at all',
      }),
    ).toBeTruthy();
  });
});
