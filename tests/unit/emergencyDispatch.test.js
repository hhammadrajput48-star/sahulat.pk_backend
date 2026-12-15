import { describe, expect, it } from 'vitest';
import { radiusFor, rankCandidates } from '../../src/modules/emergency/emergency.dispatch.js';

const row = (name, over = {}) => ({
  name,
  verificationLevel: 'registered',
  distanceMeters: 1000,
  ratingAverage: 0,
  serviceAreas: [],
  ...over,
});
const order = (rows, area) => rankCandidates(rows, area).map((r) => r.name);

describe('radiusFor: the search widens every attempt', () => {
  it('goes from the initial to the maximum radius in even steps', () => {
    expect([1, 2, 3, 4].map(radiusFor)).toEqual([5, 11.7, 18.3, 25]);
  });
  it('never exceeds the maximum, even for later attempts', () => {
    expect(radiusFor(9)).toBe(25);
  });
});

describe('rankCandidates', () => {
  it('verification beats distance: a trusted worker far away outranks a nearby unverified one', () => {
    expect(
      order([
        row('near', { distanceMeters: 300 }),
        row('trusted', { verificationLevel: 'trusted', distanceMeters: 4000 }),
      ]),
    ).toEqual(['trusted', 'near']);
  });

  it('the full verification ladder', () => {
    const levels = ['registered', 'under_review', 'documents_submitted', 'verified', 'trusted'];
    const rows = levels.map((verificationLevel) => row(verificationLevel, { verificationLevel }));
    expect(order(rows)).toEqual([...levels].reverse());
  });

  it("at equal verification, workers who list the customer's area come first (case-insensitive)", () => {
    expect(
      order(
        [
          row('far-no-area', { distanceMeters: 100 }),
          row('in-area', { distanceMeters: 3000, serviceAreas: ['gulshan-e-iqbal'] }),
        ],
        'Gulshan-e-Iqbal',
      ),
    ).toEqual(['in-area', 'far-no-area']);
  });

  it('then the nearest, then the best rated', () => {
    expect(
      order([row('far', { distanceMeters: 3000 }), row('near', { distanceMeters: 500 })]),
    ).toEqual(['near', 'far']);
    expect(
      order([row('low', { ratingAverage: 3.1 }), row('high', { ratingAverage: 4.9 })]),
    ).toEqual(['high', 'low']);
  });

  it('does not change the input and handles an empty list', () => {
    const rows = [row('b'), row('a', { verificationLevel: 'trusted' })];
    rankCandidates(rows);
    expect(rows.map((r) => r.name)).toEqual(['b', 'a']);
    expect(rankCandidates([])).toEqual([]);
  });
});
