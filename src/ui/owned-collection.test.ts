import { describe, expect, it } from 'vitest';

import { parseCollection } from './owned-collection.ts';

const SAMPLE = {
  abilityNormal: [{ cardId: 24614, spellId: 1079, rank: 1 }],
  abilityGolden: [{ cardId: 24615, spellId: 1079, rank: 1 }],
  talentNormal: [{ cardId: 5001, spellId: 500, rank: 3 }],
  talentGolden: [],
};

describe('parseCollection', () => {
  it('reads the four lists and keeps spellId, cardId and rank', () => {
    const parsed = parseCollection(JSON.stringify(SAMPLE));
    expect(parsed.abilityNormal).toEqual([{ cardId: 24614, spellId: 1079, rank: 1 }]);
    expect(parsed.abilityGolden[0]?.spellId).toBe(1079);
    expect(parsed.talentNormal[0]?.rank).toBe(3);
    expect(parsed.talentGolden).toEqual([]);
  });

  it('rejects text that is not JSON', () => {
    expect(() => parseCollection('not json')).toThrow(/not valid JSON/);
  });

  it('rejects JSON that is not an object', () => {
    expect(() => parseCollection('[]')).toThrow(/four card lists/);
  });

  it('rejects an export missing one of the four lists', () => {
    const missing: Record<string, unknown> = { ...SAMPLE };
    delete missing.talentGolden;
    expect(() => parseCollection(JSON.stringify(missing))).toThrow(/talentGolden/);
  });

  it('rejects a list that is not an array', () => {
    expect(() => parseCollection(JSON.stringify({ ...SAMPLE, talentGolden: {} }))).toThrow(
      /talentGolden/,
    );
  });

  it('rejects an entry with a non-numeric spell id', () => {
    const bad = { ...SAMPLE, abilityNormal: [{ cardId: 1, spellId: 'x', rank: 1 }] };
    expect(() => parseCollection(JSON.stringify(bad))).toThrow(/no usable spell id/);
  });

  it('defaults a missing cardId and rank rather than failing on them', () => {
    const parsed = parseCollection(JSON.stringify({ ...SAMPLE, abilityGolden: [{ spellId: 42 }] }));
    expect(parsed.abilityGolden[0]).toEqual({ cardId: 0, spellId: 42, rank: 0 });
  });
});
