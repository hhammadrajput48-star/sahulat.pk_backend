import { describe, expect, it } from 'vitest';
import { createMilestoneBody } from '../../src/modules/milestones/milestones.validators.js';
import { createOrderBody } from '../../src/modules/payments/payments.validators.js';

const id = '507f1f77bcf86cd799439011';

describe('createOrderBody', () => {
  it('needs exactly one of bookingId or milestoneId', () => {
    expect(createOrderBody.safeParse({ bookingId: id }).success).toBe(true);
    expect(createOrderBody.safeParse({ milestoneId: id }).success).toBe(true);
    expect(createOrderBody.safeParse({}).success).toBe(false);
    expect(createOrderBody.safeParse({ bookingId: id, milestoneId: id }).success).toBe(false);
  });
  it('never accepts an amount from the client', () => {
    expect(createOrderBody.safeParse({ bookingId: id, amountPaisa: 1 }).success).toBe(false);
  });
});

describe('createMilestoneBody', () => {
  const ok = { projectId: id, title: 'Tiling work', amountPaisa: 5_000_000, payeeId: id };
  it('accepts whole paisa only, within limits', () => {
    expect(createMilestoneBody.safeParse(ok).success).toBe(true);
    expect(createMilestoneBody.safeParse({ ...ok, amountPaisa: 100.5 }).success).toBe(false);
    expect(createMilestoneBody.safeParse({ ...ok, amountPaisa: 0 }).success).toBe(false);
    expect(createMilestoneBody.safeParse({ ...ok, amountPaisa: 10_000_000_001 }).success).toBe(
      false,
    );
  });
  it('rejects markup and unknown fields (no status or payment fields from the client)', () => {
    expect(createMilestoneBody.safeParse({ ...ok, title: '<b>x</b>' }).success).toBe(false);
    expect(createMilestoneBody.safeParse({ ...ok, status: 'paid' }).success).toBe(false);
    expect(createMilestoneBody.safeParse({ ...ok, paymentOrder: id }).success).toBe(false);
  });
});
