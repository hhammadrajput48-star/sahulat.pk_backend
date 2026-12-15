import { describe, expect, it } from 'vitest';
import {
  decisionBody,
  createComplaintBody,
} from '../../src/modules/complaints/complaints.validators.js';
import { moderateBody, createReviewBody } from '../../src/modules/reviews/reviews.validators.js';

const ok = { outcome: 'upheld', reason: 'Evidence supports the complaint' };

describe('complaint decision rules', () => {
  it('needs a policy reference for any action, but not for "none"', () => {
    expect(decisionBody.safeParse(ok).success).toBe(true);
    expect(decisionBody.safeParse({ ...ok, actionTaken: 'warning' }).success).toBe(false);
    expect(
      decisionBody.safeParse({ ...ok, actionTaken: 'warning', policyReference: 'Policy 4.2' })
        .success,
    ).toBe(true);
  });
  it('allows a refund link only with the refund action, and rejects unknown fields', () => {
    const id = '507f1f77bcf86cd799439011';
    expect(decisionBody.safeParse({ ...ok, refundId: id }).success).toBe(false);
    expect(
      decisionBody.safeParse({
        ...ok,
        actionTaken: 'refund',
        policyReference: 'Policy 5',
        refundId: id,
      }).success,
    ).toBe(true);
    expect(decisionBody.safeParse({ ...ok, decidedBy: id }).success).toBe(false);
  });
  it('rejects markup in complaints and reviews', () => {
    const id = '507f1f77bcf86cd799439011';
    expect(
      createComplaintBody.safeParse({
        bookingId: id,
        category: 'poor_work',
        description: '<script>alert(1)</script>',
      }).success,
    ).toBe(false);
    expect(
      createReviewBody.safeParse({ bookingId: id, rating: 5, comment: '<img src=x>' }).success,
    ).toBe(false);
    expect(moderateBody.safeParse({ action: 'delete', reason: 'because' }).success).toBe(false);
  });
});
