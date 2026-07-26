import { describe, expect, it } from 'vitest';
import type { CatalogCard } from '../data/catalog-data.ts';
import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import { AdviceFormatError, extractJson, parseAdvice } from './response.ts';

function card(spell: number, name: string, talent = false): CatalogCard {
  return {
    spell,
    name,
    rank: null,
    description: '',
    families: talent ? ['TALENT'] : ['DEFAULT'],
    grades: ['NORMAL', 'GOLDEN'],
    rarities: ['COMMON'],
    class: null,
    tab: null,
    classSource: 'none',
    requiredLevel: null,
    quality: null,
    tags: [],
  };
}

function candidate(c: CatalogCard): Candidate {
  return { card: c, score: 1, matchedTerms: [], matchedTags: [], coPick: 0 };
}

const ABILITIES = [
  card(1, 'Frost Nova'),
  card(2, 'Frostbolt'),
  card(3, 'Ice Lance'),
  card(4, 'Blizzard'),
  card(5, 'Cone of Cold'),
  card(6, 'Deep Freeze'),
  card(7, 'Frost Ward'),
  card(8, 'Icy Veins'),
  card(9, 'Summon Water Elemental'),
  card(10, 'Cold Snap'),
];
const TALENTS = [
  card(101, 'Piercing Ice', true),
  card(102, 'Shatter', true),
  card(103, 'Frostbite', true),
  card(104, 'Ice Shards', true),
  card(105, 'Winters Chill', true),
  card(106, 'Arctic Reach', true),
];

const RETRIEVAL: RetrievalResult = {
  terms: ['frost'],
  abilities: ABILITIES.map(candidate),
  talents: TALENTS.map(candidate),
};

function pick(spell: number, name: string) {
  return { spell, name, why: 'because' };
}

function reply(overrides: Record<string, unknown> = {}): string {
  const body = {
    summary: 'A frost build.',
    startingAbilities: [
      pick(1, 'Frost Nova'),
      pick(2, 'Frostbolt'),
      pick(3, 'Ice Lance'),
      pick(4, 'Blizzard'),
    ],
    abilityCards: [
      pick(5, 'Cone of Cold'),
      pick(6, 'Deep Freeze'),
      pick(7, 'Frost Ward'),
      pick(8, 'Icy Veins'),
      pick(9, 'Summon Water Elemental'),
      pick(10, 'Cold Snap'),
    ],
    talentCards: [
      pick(101, 'Piercing Ice'),
      pick(102, 'Shatter'),
      pick(103, 'Frostbite'),
      pick(104, 'Ice Shards'),
      pick(105, 'Winters Chill'),
      pick(106, 'Arctic Reach'),
    ],
    caveats: '',
    ...overrides,
  };
  return '```json\n' + JSON.stringify(body) + '\n```';
}

describe('extractJson', () => {
  it('reads a fenced object', () => {
    expect(extractJson('```json\n{"a":1}\n```')).toEqual({ a: 1 });
  });

  it('reads an object buried in prose', () => {
    expect(extractJson('Sure! Here you go:\n{"a":1}\nHope that helps.')).toEqual({ a: 1 });
  });

  it('does not stop at a brace inside a string', () => {
    expect(extractJson('{"why":"deals ${x} damage","a":1}')).toEqual({
      why: 'deals ${x} damage',
      a: 1,
    });
  });

  it('rejects a reply with no JSON', () => {
    expect(() => extractJson('I cannot help with that.')).toThrow(AdviceFormatError);
  });

  it('rejects malformed JSON rather than guessing', () => {
    expect(() => extractJson('{"a": }')).toThrow(AdviceFormatError);
  });
});

describe('parseAdvice', () => {
  it('accepts a clean reply with no problems', () => {
    const advice = parseAdvice(reply(), RETRIEVAL);
    expect(advice.problems).toEqual([]);
    expect(advice.startingAbilities).toHaveLength(4);
    expect(advice.abilityCards).toHaveLength(6);
    expect(advice.talentCards).toHaveLength(6);
    expect(advice.startingAbilities[0]!.card.name).toBe('Frost Nova');
    expect(advice.summary).toBe('A frost build.');
  });

  it('resolves picks to catalog cards, not to the strings the model sent', () => {
    const advice = parseAdvice(reply(), RETRIEVAL);
    expect(advice.abilityCards[0]!.card).toBe(ABILITIES[4]);
  });

  it('drops a spell that was never a candidate', () => {
    const advice = parseAdvice(
      reply({ abilityCards: [pick(99999, 'Pyroblast'), pick(5, 'Cone of Cold')] }),
      RETRIEVAL,
    );
    expect(advice.abilityCards.map((p) => p.card.spell)).toEqual([5]);
    expect(advice.problems.some((p) => p.kind === 'unknown-spell')).toBe(true);
  });

  it('drops a pick whose name disagrees with its id', () => {
    const advice = parseAdvice(reply({ abilityCards: [pick(5, 'Pyroblast')] }), RETRIEVAL);
    expect(advice.abilityCards).toEqual([]);
    const problem = advice.problems.find((p) => p.kind === 'name-mismatch');
    expect(problem?.message).toContain('Cone of Cold');
  });

  it('tolerates casing and stray whitespace in a name', () => {
    const advice = parseAdvice(
      reply({ abilityCards: [{ spell: 5, name: '  cone of COLD ', why: 'x' }] }),
      RETRIEVAL,
    );
    expect(advice.abilityCards).toHaveLength(1);
    expect(advice.problems.some((p) => p.kind === 'name-mismatch')).toBe(false);
  });

  it('accepts a pick with no name at all', () => {
    const advice = parseAdvice(reply({ abilityCards: [{ spell: 5, why: 'x' }] }), RETRIEVAL);
    expect(advice.abilityCards).toHaveLength(1);
  });

  it('refuses a talent offered for an ability slot, and says why', () => {
    const advice = parseAdvice(reply({ abilityCards: [pick(101, 'Piercing Ice')] }), RETRIEVAL);
    expect(advice.abilityCards).toEqual([]);
    const problem = advice.problems.find((p) => p.kind === 'wrong-family');
    expect(problem?.message).toContain('talent card');
  });

  it('refuses an ability offered for a talent slot', () => {
    const advice = parseAdvice(reply({ talentCards: [pick(1, 'Frost Nova')] }), RETRIEVAL);
    expect(advice.talentCards).toEqual([]);
    expect(advice.problems.some((p) => p.kind === 'wrong-family')).toBe(true);
  });

  it('drops a card that duplicates a starting ability, which would waste the slot', () => {
    const advice = parseAdvice(
      reply({ abilityCards: [pick(1, 'Frost Nova'), pick(5, 'Cone of Cold')] }),
      RETRIEVAL,
    );
    expect(advice.abilityCards.map((p) => p.card.spell)).toEqual([5]);
    const problem = advice.problems.find((p) => p.kind === 'duplicate');
    expect(problem?.message).toContain('starting ability');
  });

  it('drops a repeat within one group', () => {
    const advice = parseAdvice(
      reply({ talentCards: [pick(101, 'Piercing Ice'), pick(101, 'Piercing Ice')] }),
      RETRIEVAL,
    );
    expect(advice.talentCards).toHaveLength(1);
    expect(advice.problems.some((p) => p.kind === 'duplicate')).toBe(true);
  });

  it('reports a short group rather than padding it', () => {
    const advice = parseAdvice(reply({ talentCards: [pick(101, 'Piercing Ice')] }), RETRIEVAL);
    expect(advice.talentCards).toHaveLength(1);
    const problem = advice.problems.find(
      (p) => p.kind === 'wrong-count' && p.group === 'talentCards',
    );
    expect(problem?.message).toContain('6 slot');
  });

  it('trims an over-long group to the slot limit', () => {
    const advice = parseAdvice(
      reply({
        startingAbilities: [
          pick(1, 'Frost Nova'),
          pick(2, 'Frostbolt'),
          pick(3, 'Ice Lance'),
          pick(4, 'Blizzard'),
          pick(5, 'Cone of Cold'),
        ],
      }),
      RETRIEVAL,
    );
    expect(advice.startingAbilities).toHaveLength(4);
    expect(advice.problems.some((p) => p.kind === 'wrong-count')).toBe(true);
  });

  it('survives a missing group entirely', () => {
    const advice = parseAdvice(reply({ talentCards: undefined }), RETRIEVAL);
    expect(advice.talentCards).toEqual([]);
    expect(advice.abilityCards).toHaveLength(6);
  });

  it('reports a pick with no usable id instead of dropping it silently', () => {
    const advice = parseAdvice(
      reply({ abilityCards: [{ name: 'Cone of Cold', why: 'x' }] }),
      RETRIEVAL,
    );
    expect(advice.problems.some((p) => p.kind === 'malformed-pick')).toBe(true);
  });

  it('rejects a reply that is JSON but not an object', () => {
    expect(() => parseAdvice('[1,2,3]', RETRIEVAL)).toThrow(AdviceFormatError);
  });
});
