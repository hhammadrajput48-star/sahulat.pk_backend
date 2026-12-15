import { describe, it, expect } from 'vitest';
import { hashPassword, verifyPassword } from '../../src/utils/password.js';

describe('password hashing', () => {
  it('hashes with Argon2id and never stores plaintext', async () => {
    const hash = await hashPassword('Sup3rSecret!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(hash).not.toContain('Sup3rSecret!');
  });

  it('uses a unique salt for each hash', async () => {
    expect(await hashPassword('Sup3rSecret!')).not.toBe(await hashPassword('Sup3rSecret!'));
  });

  it('verifies the right password and rejects a wrong one', async () => {
    const hash = await hashPassword('Sup3rSecret!');
    expect(await verifyPassword(hash, 'Sup3rSecret!')).toBe(true);
    expect(await verifyPassword(hash, 'wrong-password1')).toBe(false);
  });

  it('returns false (not throw) for a malformed hash', async () => {
    expect(await verifyPassword('not-a-hash', 'anything1')).toBe(false);
  });
});
