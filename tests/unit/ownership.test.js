import { describe, it, expect } from 'vitest';
import { assertOwnership } from '../../src/utils/ownership.js';

const customer = { id: 'u1', role: 'customer' };
const otherCustomer = { id: 'u2', role: 'customer' };
const admin = { id: 'a1', role: 'admin' };
const booking = { customer: 'u1', worker: 'w1' };

describe('assertOwnership', () => {
  it('allows the owner', () => {
    expect(assertOwnership(booking, customer)).toBe(booking);
  });

  it("forbids another customer from accessing someone else's resource", () => {
    expect(() => assertOwnership(booking, otherCustomer)).toThrow(/not authorized/);
  });

  it('allows configured roles such as admin', () => {
    expect(assertOwnership(booking, admin, { allowRoles: ['admin'] })).toBe(booking);
  });

  it('still forbids admin when the role is not explicitly allowed', () => {
    expect(() => assertOwnership(booking, admin)).toThrow(/not authorized/);
  });

  it('supports a different owner field and populated owners', () => {
    expect(
      assertOwnership(
        { worker: { _id: 'w1' } },
        { id: 'w1', role: 'worker' },
        { ownerField: 'worker' },
      ),
    ).toBeTruthy();
    expect(() => assertOwnership(booking, customer, { ownerField: 'worker' })).toThrow();
  });

  it('returns 404 when the resource does not exist', () => {
    expect(() => assertOwnership(null, customer)).toThrow(/not found/i);
  });
});
