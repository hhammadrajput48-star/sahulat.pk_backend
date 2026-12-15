import { describe, expect, it } from 'vitest';
import { permissionsBody, listUsersQuery } from '../../src/modules/admin/adminUsers.validators.js';
import { updateBody } from '../../src/modules/admin/adminVerification.validators.js';
import { TRUSTED_RULES } from '../../src/modules/admin/adminVerification.service.js';

describe('admin validators', () => {
  it('accepts only known permissions and needs a reason', () => {
    expect(
      permissionsBody.safeParse({ permissions: ['users.manage'], reason: 'needs access' }).success,
    ).toBe(true);
    expect(
      permissionsBody.safeParse({ permissions: ['root'], reason: 'needs access' }).success,
    ).toBe(false);
    expect(permissionsBody.safeParse({ permissions: [], reason: 'x' }).success).toBe(false);
  });
  it('limits user search text and rejects unknown filters', () => {
    expect(listUsersQuery.safeParse({ q: 'a' }).success).toBe(false);
    expect(listUsersQuery.safeParse({ q: 'ali', role: 'admin' }).success).toBe(true);
    expect(listUsersQuery.safeParse({ isAdmin: 'true' }).success).toBe(false);
  });
  it('needs something to change plus a reason when updating verification', () => {
    expect(updateBody.safeParse({ reason: 'Checked all documents' }).success).toBe(false);
    expect(
      updateBody.safeParse({ level: 'verified', reason: 'Checked all documents' }).success,
    ).toBe(true);
    expect(updateBody.safeParse({ level: 'god', reason: 'Checked all documents' }).success).toBe(
      false,
    );
  });
  it('keeps sensible trusted requirements', () => {
    expect(TRUSTED_RULES.minCompletedJobs).toBeGreaterThanOrEqual(10);
    expect(TRUSTED_RULES.minRating).toBeGreaterThanOrEqual(4);
  });
});
