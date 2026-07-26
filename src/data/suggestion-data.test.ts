import { describe, expect, it } from 'vitest';
import { coPickBoost, roleLean, type SuggestionFile } from './suggestion-data.ts';

const fixture: SuggestionFile = {
  capturedAt: '2026-07-26T00:00:00.000Z',
  sourceModifiedAt: '2026-02-08T12:02:20.785Z',
  provenance: { mode: 'main', appliesToWildcard: false, note: 'soft prior' },
  counts: {},
  coPicks: {
    // A popular spell: high absolute scores.
    '100': [
      [200, 600],
      [300, 300],
    ],
    // A niche spell: 300 is its single strongest companion, at a low absolute score.
    '101': [[300, 12]],
  },
  roles: {
    // Popular, mostly damage, but a high absolute tank count.
    '100': [800, 0, 200],
    // Niche and almost purely tank.
    '101': [1, 0, 9],
    '102': [0, 0, 0],
  },
  stats: {},
};

describe('coPickBoost', () => {
  it('normalises per source spell so popularity does not dominate', () => {
    // 300 is a mid-tier companion of popular spell 100, but the *top* companion
    // of niche spell 101. Raw scores would say the opposite (300 vs 12).
    expect(coPickBoost(fixture, [100], 300)).toBeCloseTo(0.5);
    expect(coPickBoost(fixture, [101], 300)).toBe(1);
  });

  it('takes the strongest association across everything held', () => {
    expect(coPickBoost(fixture, [100, 101], 300)).toBe(1);
  });

  it('scores an uncovered candidate as neutral, not negative', () => {
    expect(coPickBoost(fixture, [100], 999)).toBe(0);
  });

  it('scores a candidate as neutral when the held spell is uncovered', () => {
    expect(coPickBoost(fixture, [999], 300)).toBe(0);
  });

  it('is neutral with nothing held', () => {
    expect(coPickBoost(fixture, [], 300)).toBe(0);
  });

  it('does not treat the graph as symmetric', () => {
    // 100 -> 200 exists; 200 -> 100 does not, and must not be inferred.
    expect(coPickBoost(fixture, [100], 200)).toBeGreaterThan(0);
    expect(coPickBoost(fixture, [200], 100)).toBe(0);
  });
});

describe('roleLean', () => {
  it('reports fractions so a niche specialist is recognisable', () => {
    expect(roleLean(fixture, 101)).toEqual({ damage: 0.1, healer: 0, tank: 0.9 });
  });

  it('does not let absolute counts pass for a lean', () => {
    // Spell 100 has twenty times spell 101's raw tank count, yet leans damage.
    expect(roleLean(fixture, 100)!.tank).toBeCloseTo(0.2);
  });

  it('returns null for an uncovered spell rather than a false zero', () => {
    expect(roleLean(fixture, 999)).toBeNull();
  });

  it('returns null when a covered spell has no picks at all', () => {
    expect(roleLean(fixture, 102)).toBeNull();
  });
});
