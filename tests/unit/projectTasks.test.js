import { describe, expect, it } from 'vitest';
import { computeProgress } from '../../src/modules/project-tasks/tasks.service.js';
import { createProjectBody } from '../../src/modules/projects/projects.validators.js';

describe('computeProgress', () => {
  it('is 0 with no tasks', () => expect(computeProgress([])).toBe(0));
  it('uses task weights and rounds down', () => {
    expect(
      computeProgress([
        { status: 'done', weight: 1 },
        { status: 'todo', weight: 2 },
      ]),
    ).toBe(33);
    expect(
      computeProgress([
        { status: 'done', weight: 3 },
        { status: 'in_progress', weight: 1 },
      ]),
    ).toBe(75);
  });
  it('ignores cancelled tasks and reaches 100 when everything else is done', () => {
    expect(
      computeProgress([
        { status: 'done', weight: 2 },
        { status: 'cancelled', weight: 50 },
      ]),
    ).toBe(100);
  });
});

describe('createProjectBody', () => {
  const ok = {
    title: 'Renovate kitchen',
    description: 'Full kitchen renovation with new cabinets',
    type: 'home_renovation',
    addressId: '507f1f77bcf86cd799439011',
  };
  it('accepts a valid project', () => expect(createProjectBody.safeParse(ok).success).toBe(true));
  it('rejects markup, unknown fields, fractional budgets and bad types', () => {
    expect(createProjectBody.safeParse({ ...ok, title: '<script>x</script>' }).success).toBe(false);
    expect(
      createProjectBody.safeParse({ ...ok, customer: '507f1f77bcf86cd799439011' }).success,
    ).toBe(false);
    expect(createProjectBody.safeParse({ ...ok, budgetPaisa: 10.5 }).success).toBe(false);
    expect(createProjectBody.safeParse({ ...ok, type: 'castle' }).success).toBe(false);
  });
});
