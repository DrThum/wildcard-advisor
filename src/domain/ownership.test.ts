import { describe, expect, it } from 'vitest';

import {
  assignSlots,
  buildOwnedCollection,
  ownershipState,
  type OwnableCard,
  type ParsedOwnership,
} from './ownership.ts';

const EMPTY: ParsedOwnership = {
  abilityNormal: [],
  abilityGolden: [],
  talentNormal: [],
  talentGolden: [],
};

function parsed(overrides: Partial<ParsedOwnership> = {}): ParsedOwnership {
  return { ...EMPTY, ...overrides };
}

function ability(spell: number, requiredLevel: number | null): OwnableCard {
  return { spell, families: ['DEFAULT'], requiredLevel };
}

/** Just enough of a card for `assignSlots`, which only reads `spell`. */
function pick(spell: number): { spell: number } {
  return { spell };
}

describe('buildOwnedCollection', () => {
  it('owns a card only in the grade whose list it appears in', () => {
    const owned = buildOwnedCollection(parsed({ abilityGolden: [{ spellId: 1079 }] }), []);
    expect(owned.owns(1079, 'GOLDEN')).toBe(true);
    expect(owned.owns(1079, 'NORMAL')).toBe(false);
  });

  it('reads talent lists into the same grade-keyed set', () => {
    const owned = buildOwnedCollection(parsed({ talentNormal: [{ spellId: 500 }] }), []);
    expect(owned.owns(500, 'NORMAL')).toBe(true);
  });

  it('owns nothing from an empty import and an empty catalog', () => {
    const owned = buildOwnedCollection(EMPTY, []);
    expect(owned.owns(1079, 'NORMAL')).toBe(false);
    expect(owned.owns(1079, 'GOLDEN')).toBe(false);
  });

  it('seeds every level-1 ability as owned in both grades', () => {
    const catalog = [ability(100, 1), ability(200, 12), ability(300, null)];
    const owned = buildOwnedCollection(EMPTY, catalog);

    expect(owned.owns(100, 'NORMAL')).toBe(true);
    expect(owned.owns(100, 'GOLDEN')).toBe(true);
    // Not startable: available only above level 1, or unknown level.
    expect(owned.owns(200, 'GOLDEN')).toBe(false);
    expect(owned.owns(300, 'NORMAL')).toBe(false);
  });
});

describe('assignSlots', () => {
  it('leaves an empty collection with the model order (first three golden)', () => {
    const owned = buildOwnedCollection(EMPTY, []);
    const picks = [1, 2, 3, 4, 5, 6].map(pick);
    const { golden, normal } = assignSlots(picks, owned);
    expect(golden.map((p) => p.spell)).toEqual([1, 2, 3]);
    expect(normal.map((p) => p.spell)).toEqual([4, 5, 6]);
  });

  it('places a single golden-owned card into a golden slot', () => {
    const owned = buildOwnedCollection(parsed({ abilityGolden: [{ spellId: 4 }] }), []);
    const picks = [1, 2, 3, 4, 5, 6].map(pick);
    const { golden } = assignSlots(picks, owned);
    expect(golden.map((p) => p.spell)).toContain(4);
  });

  it('places all three golden-owned cards into the golden slots', () => {
    const owned = buildOwnedCollection(
      parsed({ abilityGolden: [{ spellId: 2 }, { spellId: 4 }, { spellId: 6 }] }),
      [],
    );
    const picks = [1, 2, 3, 4, 5, 6].map(pick);
    const { golden } = assignSlots(picks, owned);
    expect(golden.map((p) => p.spell).sort((a, b) => a - b)).toEqual([2, 4, 6]);
  });

  it('when four are owned golden, keeps normal the one that is cheapest to demote', () => {
    // Cards 1..4 owned golden; only card 1 is also owned normal, so demoting it
    // to a normal slot costs nothing while demoting any other would cost 1.
    const owned = buildOwnedCollection(
      parsed({
        abilityGolden: [{ spellId: 1 }, { spellId: 2 }, { spellId: 3 }, { spellId: 4 }],
        abilityNormal: [{ spellId: 1 }],
      }),
      [],
    );
    const picks = [1, 2, 3, 4, 5, 6].map(pick);
    const { golden, normal } = assignSlots(picks, owned);
    expect(golden.map((p) => p.spell).sort((a, b) => a - b)).toEqual([2, 3, 4]);
    expect(normal.map((p) => p.spell)).toContain(1);
  });

  it('a level-1 ability is free to slot golden via the baseline', () => {
    const owned = buildOwnedCollection(EMPTY, [ability(4, 1)]);
    const picks = [1, 2, 3, 4, 5, 6].map(pick);
    const { golden } = assignSlots(picks, owned);
    expect(golden.map((p) => p.spell)).toContain(4);
  });

  it('splits a short group without over-filling either three-slot side', () => {
    const owned = buildOwnedCollection(parsed({ abilityGolden: [{ spellId: 5 }] }), []);
    const picks = [1, 5].map(pick);
    const { golden, normal } = assignSlots(picks, owned);
    expect(golden.map((p) => p.spell)).toEqual([5]);
    expect(normal.map((p) => p.spell)).toEqual([1]);
    expect(golden.length).toBeLessThanOrEqual(3);
    expect(normal.length).toBeLessThanOrEqual(3);
  });
});

describe('ownershipState', () => {
  it('reports each grade independently', () => {
    const owned = buildOwnedCollection(parsed({ abilityGolden: [{ spellId: 9 }] }), []);
    expect(ownershipState({ spell: 9 }, owned)).toEqual({ golden: true, normal: false });
    expect(ownershipState({ spell: 8 }, owned)).toEqual({ golden: false, normal: false });
  });
});
