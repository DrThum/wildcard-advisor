import { describe, expect, it } from 'vitest';
import type { CatalogCard, CatalogFile } from '../data/catalog-data.ts';
import type { SuggestionFile } from '../data/suggestion-data.ts';
import { buildIndex, retrieve } from './retrieve.ts';

function card(partial: Partial<CatalogCard> & { spell: number; name: string }): CatalogCard {
  return {
    rank: null,
    description: '',
    families: ['DEFAULT'],
    grades: ['NORMAL'],
    rarities: ['COMMON'],
    class: null,
    tab: null,
    classSource: 'none',
    requiredLevel: null,
    quality: null,
    tags: [],
    ...partial,
  };
}

/**
 * A miniature catalog with the shape that matters: one ubiquitous tag, one rare
 * one, an off-theme card, a talent, and a LUCKY-only card.
 */
const CARDS: CatalogCard[] = [
  card({
    spell: 1,
    name: 'Frost Nova',
    description: 'Blasts enemies near the caster for Frost damage and freezes them in place.',
    tags: ['Ability Type: Instant Cast', 'Ability School: Frost', 'Crowd Control: Freeze'],
  }),
  card({
    spell: 2,
    name: 'Frostbolt',
    description: 'Launches a bolt of frost at the enemy, slowing movement.',
    tags: ['Ability Type: Instant Cast', 'Ability School: Frost'],
  }),
  card({
    spell: 3,
    name: 'Fireball',
    description: 'Hurls a fiery ball that causes Fire damage.',
    tags: ['Ability Type: Instant Cast', 'Ability School: Fire'],
  }),
  card({
    spell: 4,
    name: 'Shadow Word: Pain',
    description: 'A word of darkness that causes Shadow damage over time.',
    tags: ['Ability Type: Instant Cast', 'Ability School: Shadow'],
  }),
  card({
    spell: 5,
    name: 'Piercing Ice',
    description: 'Increases the damage done by your Frost spells.',
    families: ['TALENT'],
    tags: ['Ability School: Frost'],
  }),
  card({
    spell: 6,
    name: 'Improved Fireball',
    description: 'Reduces the cast time of your Fireball spell.',
    families: ['TALENT'],
    tags: ['Ability School: Fire'],
  }),
  card({
    spell: 7,
    name: 'Cloudburst Totem',
    description: 'A removed feature that no player can slot.',
    families: ['LUCKY'],
  }),
];

const catalog: CatalogFile = {
  capturedAt: '2026-07-26T00:00:00.000Z',
  sourceModifiedAt: '2026-07-25T00:00:00.000Z',
  counts: { cards: CARDS.length },
  cards: CARDS,
};

const index = buildIndex(catalog);

const suggestions: SuggestionFile = {
  capturedAt: '2026-07-26T00:00:00.000Z',
  sourceModifiedAt: '2026-02-08T12:02:20.785Z',
  provenance: { mode: 'main', appliesToWildcard: false, note: 'soft prior' },
  counts: {},
  coPicks: {
    // Players holding Frostbolt overwhelmingly also pick Frost Nova.
    '2': [
      [1, 500],
      [3, 5],
    ],
  },
  roles: {},
  stats: {},
};

const names = (cs: readonly { card: CatalogCard }[]) => cs.map((c) => c.card.name);

describe('retrieve', () => {
  it('ranks on the query and leaves off-theme cards out', () => {
    const { abilities } = retrieve(index, { idea: 'frost and freezing enemies' });
    expect(names(abilities)).toEqual(['Frost Nova', 'Frostbolt']);
  });

  it('separates abilities from talents, since they fill different slots', () => {
    const { abilities, talents } = retrieve(index, { idea: 'fire' });
    expect(names(abilities)).toEqual(['Fireball']);
    expect(names(talents)).toEqual(['Improved Fireball']);
  });

  it('never returns a LUCKY-only card, which cannot be slotted', () => {
    const all = retrieve(index, { idea: 'removed feature player slot' });
    expect(names([...all.abilities, ...all.talents])).not.toContain('Cloudburst Totem');
  });

  it('gives a ubiquitous tag no weight at all', () => {
    // `Instant Cast` is on most of the pool, so it discriminates nothing and
    // must not pull it all in -- the failure mode the tag data invites.
    const { abilities, talents } = retrieve(index, { idea: 'instant' });
    expect([...abilities, ...talents]).toEqual([]);
  });

  it('reports the tags behind a hit, so a recommendation can cite them', () => {
    const { abilities } = retrieve(index, { idea: 'freeze' });
    expect(abilities[0]!.card.name).toBe('Frost Nova');
    expect(abilities[0]!.matchedTags).toEqual(['Crowd Control: Freeze']);
    expect(abilities[0]!.matchedTerms).toEqual(['freeze']);
  });

  it('scores the top text hit at 1 within its family', () => {
    const { abilities, talents } = retrieve(index, { idea: 'frost' });
    expect(abilities[0]!.score).toBe(1);
    expect(talents[0]!.score).toBe(1);
  });

  it('excludes what the player already holds', () => {
    const { abilities } = retrieve(index, { idea: 'frost', held: [1] });
    expect(names(abilities)).toEqual(['Frostbolt']);
  });

  it('honours the limit per family', () => {
    const { abilities } = retrieve(index, { idea: 'frost', limit: 1 });
    expect(abilities).toHaveLength(1); // two match; only one is handed on
  });
});

describe('retrieve and the player-pick prior', () => {
  it('does not let the prior pull in a card the query never matched', () => {
    // Holding Frostbolt strongly co-picks Fireball's neighbour, but the idea is
    // about shadow: co-picks break ties, they do not select.
    const { abilities } = retrieve(index, {
      idea: 'shadow',
      held: [2],
      suggestions,
    });
    expect(names(abilities)).toEqual(['Shadow Word: Pain']);
  });

  it('breaks a tie between cards the text likes equally', () => {
    const plain = retrieve(index, { idea: 'frost' });
    const withPrior = retrieve(index, { idea: 'frost', suggestions, held: [2] });
    // Both orderings are legal on text alone; the prior must decide, and the
    // co-picked card must carry visible evidence for it.
    expect(withPrior.abilities[0]!.card.name).toBe('Frost Nova');
    expect(withPrior.abilities[0]!.coPick).toBe(1);
    expect(plain.abilities.map((c) => c.coPick)).toEqual([0, 0]);
  });

  it('ranks on the prior alone when the player supplies cards but no idea', () => {
    const { abilities } = retrieve(index, { held: [2], suggestions });
    // Ranked by co-pick, and flagged as such: no text score behind any of it.
    expect(names(abilities)).toEqual(['Frost Nova', 'Fireball']);
    expect(abilities.every((c) => c.score === 0)).toBe(true);
    expect(abilities[0]!.coPick).toBe(1);
  });

  it('returns nothing when there is neither an idea nor anything held', () => {
    expect(retrieve(index, { suggestions })).toMatchObject({ abilities: [], talents: [] });
  });

  it('returns nothing for an idea made only of filler', () => {
    const result = retrieve(index, { idea: 'I want a build' });
    expect(result.terms).toEqual([]);
    expect(result.abilities).toEqual([]);
  });
});
