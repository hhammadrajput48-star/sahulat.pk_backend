import { describe, expect, it } from 'vitest';
import { splitAmount } from '../../src/modules/quotes/commission.service.js';

describe('splitAmount (integer paisa)', () => {
  it('Rs. 5,000 at 10% => Rs. 500 commission, Rs. 4,500 earning', () => {
    expect(splitAmount(500000, 1000)).toEqual({
      commissionAmountPaisa: 50000,
      workerEarningPaisa: 450000,
    });
  });

  it('rounds commission down so an odd paisa stays with the worker', () => {
    expect(splitAmount(100001, 1000)).toEqual({
      commissionAmountPaisa: 10000,
      workerEarningPaisa: 90001,
    });
    expect(splitAmount(1, 1000)).toEqual({ commissionAmountPaisa: 0, workerEarningPaisa: 1 });
  });

  it('handles 0% and 50%', () => {
    expect(splitAmount(250000, 0)).toEqual({
      commissionAmountPaisa: 0,
      workerEarningPaisa: 250000,
    });
    expect(splitAmount(250000, 5000)).toEqual({
      commissionAmountPaisa: 125000,
      workerEarningPaisa: 125000,
    });
  });

  it('always returns whole numbers that add up exactly to the total', () => {
    for (let total = 1; total <= 5000; total += 37) {
      for (const bps of [0, 1, 250, 999, 1000, 1234, 5000]) {
        const { commissionAmountPaisa, workerEarningPaisa } = splitAmount(total, bps);
        expect(
          Number.isInteger(commissionAmountPaisa) && Number.isInteger(workerEarningPaisa),
        ).toBe(true);
        expect(commissionAmountPaisa + workerEarningPaisa).toBe(total);
        expect(workerEarningPaisa).toBeGreaterThanOrEqual(0);
      }
    }
  });
});
