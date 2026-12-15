import { describe, it, expect } from 'vitest';
import mongoose from 'mongoose';
import * as M from '../../src/models/index.js';

const oid = () => new mongoose.Types.ObjectId();
const paths = async (doc) => {
  try {
    await doc.validate();
    return [];
  } catch (err) {
    return Object.keys(err.errors);
  }
};
const hasIndex = (Model, keys, predicate = () => true) =>
  Model.schema
    .indexes()
    .some(([fields, opts]) => JSON.stringify(fields) === JSON.stringify(keys) && predicate(opts));

const address = {
  line1: 'House 12',
  area: 'Gulshan-e-Iqbal',
  city: 'Karachi',
  location: { type: 'Point', coordinates: [67.09, 24.92] },
};
const file = (extra = {}) => ({
  publicId: 'private/abc123',
  mimeType: 'image/jpeg',
  bytes: 1000,
  ...extra,
});

const validBooking = (extra = {}) => ({
  customer: oid(),
  category: oid(),
  title: 'Fix wiring',
  description: 'Short circuit in kitchen',
  address,
  ...extra,
});
const validTx = (extra = {}) => ({
  wallet: oid(),
  user: oid(),
  type: 'earning',
  direction: 'credit',
  amountPaisa: 450000,
  balanceAfterPaisa: 450000,
  idempotencyKey: 'earn-booking-0001',
  ...extra,
});

describe('model registry', () => {
  it('registers all 33 models', () => {
    expect(M.getAllModels()).toHaveLength(33);
  });

  it('enables timestamps on every model', () => {
    for (const Model of M.getAllModels()) {
      expect(Model.schema.options.timestamps, Model.modelName).toBeTruthy();
    }
  });
});

describe('index safety', () => {
  // MongoDB refuses to insert a document when a compound index covers two different array fields.
  const isArrayPath = (schema, path) => {
    const parts = path.split('.');
    return parts.some((_, i) => schema.path(parts.slice(0, i + 1).join('.'))?.instance === 'Array');
  };
  const arrayRoot = (schema, path) => {
    const parts = path.split('.');
    for (let i = 0; i < parts.length; i += 1) {
      const prefix = parts.slice(0, i + 1).join('.');
      if (schema.path(prefix)?.instance === 'Array') return prefix;
    }
    return null;
  };

  it('no compound index spans two different array fields', () => {
    for (const Model of M.getAllModels()) {
      for (const [fields] of Model.schema.indexes()) {
        const arrays = Object.keys(fields).filter((p) => isArrayPath(Model.schema, p));
        const roots = new Set(arrays.map((p) => arrayRoot(Model.schema, p)));
        expect(
          roots.size,
          `${Model.modelName} index ${JSON.stringify(fields)}`,
        ).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('money is integer paisa', () => {
  it('rejects fractional and negative amounts', async () => {
    expect(
      await paths(new M.Quote({ booking: oid(), worker: oid(), amountPaisa: 5000.5 })),
    ).toContain('amountPaisa');
    expect(await paths(new M.Quote({ booking: oid(), worker: oid(), amountPaisa: -1 }))).toContain(
      'amountPaisa',
    );
    expect(await paths(new M.Quote({ booking: oid(), worker: oid(), amountPaisa: 0 }))).toContain(
      'amountPaisa',
    );
  });

  it('accepts Rs. 5,000 as 500000 paisa', async () => {
    expect(
      await paths(new M.Quote({ booking: oid(), worker: oid(), amountPaisa: 500000 })),
    ).toEqual([]);
  });

  it('never allows a negative wallet balance', async () => {
    expect(await paths(new M.Wallet({ user: oid(), balancePaisa: -100 }))).toContain(
      'balancePaisa',
    );
    expect(await paths(new M.Wallet({ user: oid() }))).toEqual([]);
  });

  it('commission + worker earning must equal the gross amount (10% of Rs. 5,000)', async () => {
    const base = { booking: oid(), worker: oid(), grossAmountPaisa: 500000, rateBps: 1000 };
    expect(
      await paths(
        new M.Commission({ ...base, commissionAmountPaisa: 50000, workerEarningPaisa: 450000 }),
      ),
    ).toEqual([]);
    expect(
      await paths(
        new M.Commission({ ...base, commissionAmountPaisa: 50000, workerEarningPaisa: 400000 }),
      ),
    ).toContain('commissionAmountPaisa');
  });

  it('quote line items must add up to the quote amount', async () => {
    const items = [
      { description: 'Labour', amountPaisa: 300000 },
      { description: 'Parts', amountPaisa: 100000 },
    ];
    expect(
      await paths(
        new M.Quote({ booking: oid(), worker: oid(), amountPaisa: 400000, lineItems: items }),
      ),
    ).toEqual([]);
    expect(
      await paths(
        new M.Quote({ booking: oid(), worker: oid(), amountPaisa: 500000, lineItems: items }),
      ),
    ).toContain('lineItems');
  });
});

describe('geospatial data', () => {
  it('validates GeoJSON coordinates', async () => {
    expect(
      await paths(
        new M.WorkerProfile({
          user: oid(),
          location: { type: 'Point', coordinates: [67.0, 24.9] },
        }),
      ),
    ).toEqual([]);
    expect(
      (
        await paths(
          new M.WorkerProfile({
            user: oid(),
            location: { type: 'Point', coordinates: [200, 24.9] },
          }),
        )
      ).length,
    ).toBeGreaterThan(0);
    expect(
      (
        await paths(
          new M.WorkerProfile({ user: oid(), location: { type: 'Point', coordinates: [67.0] } }),
        )
      ).length,
    ).toBeGreaterThan(0);
  });

  it('defines 2dsphere indexes for workers, addresses, bookings and emergencies', () => {
    expect(hasIndex(M.WorkerProfile, { location: '2dsphere' })).toBe(true);
    expect(hasIndex(M.Address, { location: '2dsphere' })).toBe(true);
    expect(hasIndex(M.Booking, { 'address.location': '2dsphere' })).toBe(true);
    expect(hasIndex(M.EmergencyRequest, { 'address.location': '2dsphere' })).toBe(true);
  });
});

describe('uniqueness and integrity indexes', () => {
  it('prevents duplicate reviews per booking', () => {
    expect(hasIndex(M.Review, { booking: 1 }, (o) => o.unique)).toBe(true);
  });
  it('one quote per worker per booking, and one accepted quote per booking', () => {
    expect(hasIndex(M.Quote, { booking: 1, worker: 1 }, (o) => o.unique)).toBe(true);
    expect(
      hasIndex(
        M.Quote,
        { booking: 1 },
        (o) => o.unique && o.partialFilterExpression?.status === 'accepted',
      ),
    ).toBe(true);
  });
  it('one default address per user', () => {
    expect(
      hasIndex(
        M.Address,
        { user: 1 },
        (o) => o.unique && o.partialFilterExpression?.isDefault === true,
      ),
    ).toBe(true);
  });
  it('ledger idempotency and single reversal', () => {
    expect(hasIndex(M.WalletTransaction, { wallet: 1, idempotencyKey: 1 }, (o) => o.unique)).toBe(
      true,
    );
    expect(hasIndex(M.WalletTransaction, { reversalOf: 1 }, (o) => o.unique)).toBe(true);
  });
  it('payment idempotency and webhook de-duplication', () => {
    expect(hasIndex(M.PaymentOrder, { customer: 1, idempotencyKey: 1 }, (o) => o.unique)).toBe(
      true,
    );
    expect(hasIndex(M.PaymentTransaction, { provider: 1, eventId: 1 }, (o) => o.unique)).toBe(true);
  });
  it('one active emergency request per customer and category', () => {
    expect(hasIndex(M.EmergencyRequest, { activeKey: 1 }, (o) => o.unique)).toBe(true);
  });
  it('one chat per booking and per project', () => {
    expect(hasIndex(M.Chat, { booking: 1 }, (o) => o.unique)).toBe(true);
    expect(hasIndex(M.Chat, { project: 1 }, (o) => o.unique)).toBe(true);
  });
  it('defines TTL retention indexes', () => {
    expect(hasIndex(M.Notification, { expiresAt: 1 }, (o) => o.expireAfterSeconds === 0)).toBe(
      true,
    );
    expect(hasIndex(M.AIConversation, { purgeAt: 1 }, (o) => o.expireAfterSeconds === 0)).toBe(
      true,
    );
    expect(hasIndex(M.AICallLog, { purgeAt: 1 }, (o) => o.expireAfterSeconds === 0)).toBe(true);
  });
  it('has compound indexes for the main list queries', () => {
    expect(hasIndex(M.Booking, { customer: 1, status: 1, createdAt: -1 })).toBe(true);
    expect(hasIndex(M.Booking, { worker: 1, status: 1, createdAt: -1 })).toBe(true);
    expect(hasIndex(M.WalletTransaction, { wallet: 1, createdAt: -1 })).toBe(true);
  });
});

describe('append-only ledger and audit records', () => {
  it('refuses to save changes to an existing ledger entry', async () => {
    const tx = new M.WalletTransaction(validTx());
    tx.isNew = false;
    await expect(tx.save()).rejects.toMatchObject({ name: 'ImmutableRecordError' });
  });

  it.each([
    ['WalletTransaction', () => M.WalletTransaction],
    ['PaymentTransaction', () => M.PaymentTransaction],
    ['AuditLog', () => M.AuditLog],
  ])('%s cannot be updated or deleted through queries', async (_name, get) => {
    const Model = get();
    await expect(
      Model.updateOne({ _id: oid() }, { $set: { description: 'x' } }),
    ).rejects.toMatchObject({ name: 'ImmutableRecordError' });
    await expect(Model.deleteOne({ _id: oid() })).rejects.toMatchObject({
      name: 'ImmutableRecordError',
    });
    await expect(Model.deleteMany({})).rejects.toMatchObject({ name: 'ImmutableRecordError' });
    await expect(
      Model.findOneAndUpdate({ _id: oid() }, { $set: { description: 'x' } }),
    ).rejects.toMatchObject({ name: 'ImmutableRecordError' });
  });

  it('a reversal must reference the entry it reverses, and only reversals may', async () => {
    expect(await paths(new M.WalletTransaction(validTx({ type: 'reversal' })))).toContain(
      'reversalOf',
    );
    expect(await paths(new M.WalletTransaction(validTx({ reversalOf: oid() })))).toContain(
      'reversalOf',
    );
    expect(
      await paths(
        new M.WalletTransaction(
          validTx({ type: 'reversal', reversalOf: oid(), direction: 'debit' }),
        ),
      ),
    ).toEqual([]);
  });

  it('manual adjustments must record the admin', async () => {
    expect(await paths(new M.WalletTransaction(validTx({ type: 'adjustment' })))).toContain(
      'createdBy',
    );
  });

  it('a successful payment event needs a verified signature', async () => {
    const ev = {
      paymentOrder: oid(),
      provider: 'testpay',
      eventId: 'evt_1',
      type: 'capture',
      status: 'succeeded',
      amountPaisa: 500000,
    };
    expect(await paths(new M.PaymentTransaction({ ...ev, signatureVerified: false }))).toContain(
      'signatureVerified',
    );
    expect(await paths(new M.PaymentTransaction({ ...ev, signatureVerified: true }))).toEqual([]);
  });
});

describe('hard deletion guard', () => {
  it('blocks hard deletes of business records', async () => {
    await expect(M.User.deleteOne({ _id: oid() })).rejects.toMatchObject({
      name: 'HardDeleteBlockedError',
    });
    await expect(M.Booking.deleteMany({})).rejects.toMatchObject({
      name: 'HardDeleteBlockedError',
    });
    await expect(new M.Wallet({ user: oid() }).deleteOne()).rejects.toMatchObject({
      name: 'HardDeleteBlockedError',
    });
  });
});

describe('sensitive data is hidden from JSON', () => {
  it('User hides password hash and security counters', () => {
    const json = new M.User({
      fullName: 'Ali Khan',
      email: 'a@b.com',
      passwordHash: 'secret',
      role: 'customer',
      tokenVersion: 3,
      failedLoginAttempts: 2,
    }).toJSON();
    expect(json.id).toBeDefined();
    for (const key of ['passwordHash', 'tokenVersion', 'failedLoginAttempts', '_id', '__v'])
      expect(json).not.toHaveProperty(key);
  });

  it('file references never expose the storage key', () => {
    const json = new M.Booking(validBooking({ attachments: [file()] })).toJSON();
    expect(json.attachments[0]).not.toHaveProperty('publicId');
    expect(json.attachments[0].mimeType).toBe('image/jpeg');
  });

  it('Payout hides the encrypted account number', () => {
    const json = new M.Payout({
      worker: oid(),
      wallet: oid(),
      amountPaisa: 100000,
      idempotencyKey: 'payout-key-1',
      destination: {
        method: 'bank_transfer',
        accountTitle: 'Ali',
        accountLast4: '1234',
        accountNumberEncrypted: 'ENC',
      },
    }).toJSON();
    expect(json.destination.accountLast4).toBe('1234');
    expect(json.destination).not.toHaveProperty('accountNumberEncrypted');
  });

  it('transcripts, investigation notes and recordings are hidden', () => {
    expect(
      new M.AIConversation({
        customer: oid(),
        messages: [{ role: 'user', content: 'hi' }],
      }).toJSON(),
    ).not.toHaveProperty('messages');
    expect(
      new M.Complaint({
        customer: oid(),
        worker: oid(),
        booking: oid(),
        investigation: { notes: 'private' },
      }).toJSON().investigation ?? {},
    ).not.toHaveProperty('notes');
  });
});

describe('business rules enforced by schemas', () => {
  it('User: needs email or phone, valid phone, admin permissions only for admins', async () => {
    const base = { fullName: 'Ali Khan', passwordHash: 'x', role: 'customer' };
    expect(await paths(new M.User(base))).toContain('email');
    expect(await paths(new M.User({ ...base, phone: '03001234567' }))).toContain('phone');
    expect(await paths(new M.User({ ...base, phone: '+923001234567' }))).toEqual([]);
    expect(
      await paths(new M.User({ ...base, email: 'a@b.com', adminPermissions: ['super'] })),
    ).toContain('adminPermissions');
    expect(
      await paths(
        new M.User({
          ...base,
          email: 'a@b.com',
          role: 'admin',
          adminPermissions: ['finance.manage'],
        }),
      ),
    ).toEqual([]);
    expect(await paths(new M.User({ ...base, email: 'a@b.com', role: 'superuser' }))).toContain(
      'role',
    );
  });

  it('Booking: default number, pricing consistency, direct booking needs a worker', async () => {
    const booking = new M.Booking(validBooking());
    expect(booking.bookingNumber).toMatch(/^BK-[0-9A-F]{10}$/);
    expect(await paths(booking)).toEqual([]);
    expect(
      await paths(
        new M.Booking(
          validBooking({
            pricing: {
              totalAmountPaisa: 500000,
              commissionAmountPaisa: 50000,
              workerEarningPaisa: 450000,
            },
          }),
        ),
      ),
    ).toEqual([]);
    expect(
      await paths(
        new M.Booking(
          validBooking({
            pricing: {
              totalAmountPaisa: 500000,
              commissionAmountPaisa: 50000,
              workerEarningPaisa: 100,
            },
          }),
        ),
      ),
    ).toContain('pricing');
    expect(await paths(new M.Booking(validBooking({ mode: 'direct' })))).toContain(
      'requestedWorker',
    );
  });

  it('EmergencyRequest: needs location, consistent charges, reliable ETA, worker when assigned', async () => {
    const base = { customer: oid(), category: oid(), description: 'Gas leak', address };
    expect(await paths(new M.EmergencyRequest(base))).toEqual([]);
    expect(
      await paths(
        new M.EmergencyRequest({ ...base, address: { ...address, location: undefined } }),
      ),
    ).toContain('address.location');
    expect(
      await paths(
        new M.EmergencyRequest({
          ...base,
          charges: { visitFeePaisa: 100000, emergencySurchargePaisa: 50000, totalPaisa: 1 },
        }),
      ),
    ).toContain('charges');
    expect(
      await paths(new M.EmergencyRequest({ ...base, eta: { estimatedArrivalAt: new Date() } })),
    ).toContain('eta.isReliable');
    expect(await paths(new M.EmergencyRequest({ ...base, status: 'assigned' }))).toContain(
      'assignedWorker',
    );
  });

  it('Complaint: actions must cite a policy and need a recorded decision', async () => {
    const base = {
      customer: oid(),
      worker: oid(),
      booking: oid(),
      category: 'poor_work',
      description: 'Work was left unfinished',
    };
    const admin = oid();
    const decision = {
      outcome: 'upheld',
      reason: 'Evidence confirms it',
      decidedBy: admin,
      decidedAt: new Date(),
    };
    expect(await paths(new M.Complaint(base))).toEqual([]);
    expect(
      await paths(
        new M.Complaint({ ...base, decision: { ...decision, actionTaken: 'suspension' } }),
      ),
    ).toContain('decision.policyReference');
    expect(
      await paths(
        new M.Complaint({
          ...base,
          decision: { ...decision, actionTaken: 'suspension', policyReference: 'Policy 4.2' },
        }),
      ),
    ).toEqual([]);
    expect(await paths(new M.Complaint({ ...base, decision: { outcome: 'upheld' } }))).toContain(
      'decision',
    );
    expect(
      await paths(
        new M.Complaint({ ...base, decision: { actionTaken: 'warning', policyReference: 'P1' } }),
      ),
    ).toContain('decision.outcome');
  });

  it('Review: rating must be a whole number from 1 to 5', async () => {
    const base = { booking: oid(), customer: oid(), worker: oid() };
    for (const rating of [0, 6, 3.5])
      expect(await paths(new M.Review({ ...base, rating }))).toContain('rating');
    expect(await paths(new M.Review({ ...base, rating: 5 }))).toEqual([]);
  });

  it('Project: no duplicate participants, customer is not a participant, valid dates', async () => {
    const customer = oid();
    const worker = oid();
    const base = {
      customer,
      title: 'Renovate flat',
      description: 'Full renovation',
      type: 'home_renovation',
      location: address,
    };
    expect(await paths(new M.Project({ ...base, participants: [{ user: worker }] }))).toEqual([]);
    expect(
      await paths(new M.Project({ ...base, participants: [{ user: worker }, { user: worker }] })),
    ).toContain('participants');
    expect(await paths(new M.Project({ ...base, participants: [{ user: customer }] }))).toContain(
      'participants',
    );
    expect(
      await paths(
        new M.Project({
          ...base,
          startDate: new Date('2026-12-10'),
          targetEndDate: new Date('2026-12-01'),
        }),
      ),
    ).toContain('targetEndDate');
  });

  it('Chat: belongs to exactly one booking or project and has 2+ participants', async () => {
    const people = [oid(), oid()];
    expect(
      await paths(new M.Chat({ type: 'booking', booking: oid(), participants: people })),
    ).toEqual([]);
    expect(
      await paths(
        new M.Chat({ type: 'booking', booking: oid(), project: oid(), participants: people }),
      ),
    ).toContain('type');
    expect(
      await paths(new M.Chat({ type: 'booking', booking: oid(), participants: [oid()] })),
    ).toContain('participants');
  });

  it('PaymentOrder: exactly one of booking or milestone', async () => {
    const base = {
      customer: oid(),
      purpose: 'booking',
      amountPaisa: 500000,
      provider: 'TestPay',
      idempotencyKey: 'order-key-0001',
    };
    expect(await paths(new M.PaymentOrder({ ...base, booking: oid() }))).toEqual([]);
    expect(await paths(new M.PaymentOrder(base))).toContain('booking');
    expect(
      await paths(new M.PaymentOrder({ ...base, booking: oid(), milestone: oid() })),
    ).toContain('booking');
  });

  it('Worker documents must be private and rejections need a reason', async () => {
    const base = { workerProfile: oid(), user: oid(), type: 'cnic_front' };
    expect(await paths(new M.WorkerDocument({ ...base, file: file() }))).toEqual([]);
    expect(
      await paths(new M.WorkerDocument({ ...base, file: file({ access: 'public' }) })),
    ).toContain('file.access');
    expect(
      await paths(new M.WorkerDocument({ ...base, file: file(), status: 'rejected' })),
    ).toContain('rejectionReason');
  });

  it('WorkerVerification: Verified/Trusted needs identity and skills checks', async () => {
    const base = { workerProfile: oid(), user: oid() };
    expect(await paths(new M.WorkerVerification({ ...base, level: 'verified' }))).toContain(
      'level',
    );
    expect(
      await paths(
        new M.WorkerVerification({
          ...base,
          level: 'verified',
          identityVerified: true,
          skillsVerified: true,
        }),
      ),
    ).toEqual([]);
  });

  it('AI: max 3 suggestions, estimates flagged, selection must exist, consent required for calls', async () => {
    const s = (title) => ({ title, description: 'Balloons and lights' });
    const base = { customer: oid(), image: file(), eventType: 'birthday' };
    expect(
      await paths(new M.AIDesign({ ...base, suggestions: [s('a'), s('b'), s('c'), s('d')] })),
    ).toContain('suggestions');
    const design = new M.AIDesign({ ...base, suggestions: [s('a')] });
    expect(design.suggestions[0].isEstimate).toBe(true);
    design.selectedSuggestion = oid();
    expect(await paths(design)).toContain('selectedSuggestion');

    expect(await paths(new M.AIConversation({ customer: oid(), booking: oid() }))).toContain(
      'booking',
    );
    expect(
      await paths(
        new M.AICallLog({ conversation: oid(), customer: oid(), idempotencyKey: 'call-key-0001' }),
      ),
    ).toContain('consentGivenAt');
    expect(
      await paths(
        new M.AICallLog({
          conversation: oid(),
          customer: oid(),
          idempotencyKey: 'call-key-0001',
          consentGivenAt: new Date(),
        }),
      ),
    ).toEqual([]);
  });

  it('Commission rule rate is capped and Category slugs are URL-safe', async () => {
    expect(
      await paths(
        new M.CommissionRule({ rateBps: 6000, effectiveFrom: new Date(), createdBy: oid() }),
      ),
    ).toContain('rateBps');
    expect(await paths(new M.Category({ name: 'AC Repair', slug: 'AC Repair!' }))).toContain(
      'slug',
    );
    expect(await paths(new M.Category({ name: 'AC Repair', slug: 'ac-repair' }))).toEqual([]);
  });
});
