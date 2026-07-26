import { describe, expect, it } from 'vitest';
import {
  RARITY_ORDER,
  cardRarity,
  cardScarcity,
  isSlottable,
  rarityScarcity,
  slotLimitFor,
  validateLoadout,
  type CardFamily,
  type CardGrade,
  type SkillCard,
} from './cards.ts';
import type { SpellId } from './catalog.ts';

let next = 1;
function card(family: CardFamily, grade: CardGrade, spell: number): SkillCard {
  return {
    id: next++,
    entry: 100000 + next,
    spell: spell as SpellId,
    family,
    grade,
    rarity: 'COMMON',
  };
}

describe('slotLimitFor', () => {
  it('gives 3 slots per grade for abilities and talents', () => {
    expect(slotLimitFor('DEFAULT', 'NORMAL')).toBe(3);
    expect(slotLimitFor('DEFAULT', 'GOLDEN')).toBe(3);
    expect(slotLimitFor('TALENT', 'NORMAL')).toBe(3);
    expect(slotLimitFor('TALENT', 'GOLDEN')).toBe(3);
  });

  it('reports LUCKY slot rules as unknown rather than guessing', () => {
    expect(slotLimitFor('LUCKY', 'NORMAL')).toBeNull();
    expect(slotLimitFor('LUCKY', 'GOLDEN')).toBeNull();
  });

  it('totals 12 slots: abilities and talents are counted independently', () => {
    const total =
      slotLimitFor('DEFAULT', 'NORMAL')! +
      slotLimitFor('DEFAULT', 'GOLDEN')! +
      slotLimitFor('TALENT', 'NORMAL')! +
      slotLimitFor('TALENT', 'GOLDEN')!;
    expect(total).toBe(12);
  });
});

describe('isSlottable', () => {
  it('excludes LUCKY, which appears to be a removed feature', () => {
    expect(isSlottable('DEFAULT')).toBe(true);
    expect(isSlottable('TALENT')).toBe(true);
    expect(isSlottable('LUCKY')).toBe(false);
  });
});

describe('validateLoadout', () => {
  it('accepts a full legal loadout', () => {
    const loadout = {
      abilities: [
        card('DEFAULT', 'NORMAL', 1),
        card('DEFAULT', 'NORMAL', 2),
        card('DEFAULT', 'NORMAL', 3),
        card('DEFAULT', 'GOLDEN', 4),
        card('DEFAULT', 'GOLDEN', 5),
        card('DEFAULT', 'GOLDEN', 6),
      ],
      talents: [card('TALENT', 'NORMAL', 7), card('TALENT', 'GOLDEN', 8)],
    };
    expect(validateLoadout(loadout)).toEqual([]);
  });

  it('flags exceeding a grade limit', () => {
    const loadout = {
      abilities: [
        card('DEFAULT', 'NORMAL', 1),
        card('DEFAULT', 'NORMAL', 2),
        card('DEFAULT', 'NORMAL', 3),
        card('DEFAULT', 'NORMAL', 4),
      ],
      talents: [],
    };
    const problems = validateLoadout(loadout);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.kind).toBe('over-slot');
    expect(problems[0]!.message).toContain('limit is 3');
  });

  it('flags a spell slotted twice as a wasted slot', () => {
    const loadout = {
      abilities: [card('DEFAULT', 'NORMAL', 42), card('DEFAULT', 'GOLDEN', 42)],
      talents: [],
    };
    const problems = validateLoadout(loadout);
    expect(problems).toHaveLength(1);
    expect(problems[0]!.kind).toBe('duplicate-spell');
  });

  it('reports every problem at once rather than stopping at the first', () => {
    const loadout = {
      abilities: [
        card('DEFAULT', 'NORMAL', 1),
        card('DEFAULT', 'NORMAL', 1),
        card('DEFAULT', 'NORMAL', 1),
        card('DEFAULT', 'NORMAL', 1),
      ],
      talents: [],
    };
    const kinds = validateLoadout(loadout).map((p) => p.kind);
    expect(kinds).toContain('over-slot');
    expect(kinds).toContain('duplicate-spell');
  });
});

describe('rarityScarcity', () => {
  it('runs from COMMON at 0 to LEGENDARY at 1', () => {
    expect(rarityScarcity('COMMON')).toBe(0);
    expect(rarityScarcity('LEGENDARY')).toBe(1);
  });

  it('orders the tiers by how hard the card is to obtain', () => {
    const tiers = RARITY_ORDER.map(rarityScarcity);
    expect(tiers).toEqual([...tiers].sort((a, b) => a - b));
    expect(new Set(tiers).size).toBe(RARITY_ORDER.length);
  });

  it('scores an unknown rarity 0 rather than throwing', () => {
    // A tie-break must not be able to fail a recommendation the player is
    // waiting on; the card simply sits at the bottom of the tie-break.
    expect(rarityScarcity(undefined)).toBe(0);
    expect(rarityScarcity('MYTHIC')).toBe(0);
  });
});

describe('cardRarity', () => {
  it('reads the single rarity a card normally carries', () => {
    expect(cardRarity({ rarities: ['EPIC'] })).toBe('EPIC');
  });

  it('takes the lowest tier when the copies disagree', () => {
    // A spell obtainable at COMMON is not hard to come by just because some
    // other copy of it is rarer.
    expect(cardRarity({ rarities: ['LEGENDARY', 'COMMON'] })).toBe('COMMON');
    expect(cardScarcity({ rarities: ['LEGENDARY', 'COMMON'] })).toBe(0);
  });

  it('reports no rarity rather than guessing a tier', () => {
    // LUCKY-only cards carry none. They are not slottable, so nothing downstream
    // ranks them, but the absence must not read as COMMON.
    expect(cardRarity({ rarities: [] })).toBeNull();
    expect(cardRarity({ rarities: ['MYTHIC'] })).toBeNull();
    expect(cardScarcity({ rarities: [] })).toBe(0);
  });
});
