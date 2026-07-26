import { describe, expect, it } from 'vitest';
import { LEVEL_CAP, grantAtLevel, grantsByLevel } from './catalog.ts';

describe('wildcard grant schedule', () => {
  it('grants nothing before level 10', () => {
    expect(grantAtLevel(9)).toBeNull();
    expect(grantAtLevel(1)).toBeNull();
  });

  it('grants a spell on even levels and a talent on odd levels', () => {
    expect(grantAtLevel(10)).toBe('spell');
    expect(grantAtLevel(11)).toBe('talent');
    expect(grantAtLevel(12)).toBe('spell');
  });

  it('counts cumulative grants', () => {
    expect(grantsByLevel(9)).toEqual({ spells: 0, talents: 0 });
    expect(grantsByLevel(10)).toEqual({ spells: 1, talents: 0 });
    expect(grantsByLevel(11)).toEqual({ spells: 1, talents: 1 });
    expect(grantsByLevel(20)).toEqual({ spells: 6, talents: 5 });
  });

  it('yields 26 spells and 25 talents over a full run to the level 60 cap', () => {
    expect(LEVEL_CAP).toBe(60);
    expect(grantsByLevel(LEVEL_CAP)).toEqual({ spells: 26, talents: 25 });
  });
});
