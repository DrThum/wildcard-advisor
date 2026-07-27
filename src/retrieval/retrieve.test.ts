import { describe, expect, it } from 'vitest';
import type { CardRarity, CatalogCard, CatalogFile } from '../data/catalog-data.ts';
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
    requiresForms: [],
    grantsForm: null,
    requiresEquip: null,
    sharesModifiersWith: null,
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
    spell: 8,
    name: 'Searing Touch',
    description: 'A touch that scorches the target.',
    requiredLevel: 1,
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
  paths: [],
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

  it('separates level-1 abilities out, since only they can be chosen outright', () => {
    const { startingAbilities, abilities } = retrieve(index, { idea: 'fire' });
    expect(names(startingAbilities)).toEqual(['Searing Touch']);
    expect(names(abilities)).toEqual(['Fireball']);
  });

  it('treats an unknown required level as not startable, never as level 1', () => {
    // Frost Nova has requiredLevel null: no advancement entry, not a level-1
    // guarantee. Reading null as unrestricted is the failure this guards.
    const { startingAbilities } = retrieve(index, { idea: 'freeze' });
    expect(names(startingAbilities)).toEqual([]);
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

  it('keeps a build-defining card and ranks it first', () => {
    // Frostbolt outscores nothing here on 'shadow'; it is in because the player
    // said so, and it leads because the player's decision outranks the ranking.
    const { abilities } = retrieve(index, { idea: 'shadow', required: [2] });
    expect(names(abilities)).toEqual(['Frostbolt', 'Shadow Word: Pain']);
    expect(abilities[0]!.required).toBe(true);
    expect(abilities[0]!.score).toBe(0);
  });

  it('never lets the limit cut a build-defining card', () => {
    const { abilities } = retrieve(index, { idea: 'frost', required: [4], limit: 1 });
    expect(names(abilities)).toContain('Shadow Word: Pain');
  });

  it('routes a build-defining talent to the talent list', () => {
    const { abilities, talents } = retrieve(index, { idea: 'fire', required: [5] });
    expect(names(talents)).toContain('Piercing Ice');
    expect(names(abilities)).not.toContain('Piercing Ice');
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
      required: [2],
      suggestions,
    });
    // Frostbolt itself is present only because it is build-defining.
    expect(names(abilities)).toEqual(['Frostbolt', 'Shadow Word: Pain']);
    expect(names(abilities)).not.toContain('Fireball');
  });

  it('breaks a tie between cards the text likes equally', () => {
    const plain = retrieve(index, { idea: 'frost' });
    const withPrior = retrieve(index, { idea: 'frost', suggestions, required: [2] });
    // Frostbolt leads because it is build-defining, not because it scored. Of
    // what remains, both orderings are legal on text alone, so the prior must
    // decide -- and the co-picked card must carry visible evidence for it.
    const ranked = withPrior.abilities.filter((c) => !c.required);
    expect(ranked[0]!.card.name).toBe('Frost Nova');
    expect(ranked[0]!.coPick).toBe(1);
    expect(plain.abilities.map((c) => c.coPick)).toEqual([0, 0]);
  });

  it('ranks on the prior alone when the player supplies cards but no idea', () => {
    const { abilities } = retrieve(index, { required: [2], suggestions });
    // The must-have leads, then co-pick order, and nothing has a text score.
    expect(names(abilities)).toEqual(['Frostbolt', 'Frost Nova', 'Fireball']);
    expect(abilities.every((c) => c.score === 0)).toBe(true);
    // The must-have is not evidence for itself, so it carries no co-pick.
    expect(abilities[0]!.coPick).toBe(0);
    expect(abilities[1]!.coPick).toBe(1);
  });

  it('returns nothing when there is neither an idea nor a build-defining card', () => {
    expect(retrieve(index, { suggestions })).toMatchObject({ abilities: [], talents: [] });
  });

  it('returns nothing for an idea made only of filler', () => {
    const result = retrieve(index, { idea: 'I want a build' });
    expect(result.terms).toEqual([]);
    expect(result.abilities).toEqual([]);
  });
});

describe('retrieve and card rarity', () => {
  /**
   * Two cards the text cannot separate, one the text clearly prefers, and
   * enough off-theme filler to keep "freeze" informative.
   *
   * The filler is load-bearing, not padding: idf floors to zero for a term in
   * half the corpus, so in a three-card catalog the query term would score
   * nothing at all and there would be no ranking left to tie-break.
   *
   * `Common Nova` and `Legendary Nova` carry identical text, so BM25 scores them
   * the same and only scarcity can order them. `Freeze Blast` carries the term
   * in its *name*, weighted four times a description term -- a lead no tie-break
   * at 0.05 can close.
   */
  const tied = (spell: number, name: string, rarities: readonly CardRarity[]) =>
    card({
      spell,
      name,
      description: 'Freezes enemies near the caster in place.',
      rarities,
      tags: ['Crowd Control: Freeze'],
    });

  const filler = ['Sunder', 'Rend', 'Cleave', 'Bash', 'Charge', 'Slam', 'Whirl'].map((name, i) =>
    card({ spell: 30 + i, name, description: `${name} strikes the target with a weapon.` }),
  );

  const rarityCards: CatalogCard[] = [
    tied(20, 'Common Nova', ['COMMON']),
    tied(21, 'Legendary Nova', ['LEGENDARY']),
    tied(22, 'Freeze Blast', ['COMMON']),
    ...filler,
  ];
  const rarityIndex = buildIndex({
    capturedAt: '2026-07-26T00:00:00.000Z',
    sourceModifiedAt: '2026-07-25T00:00:00.000Z',
    counts: { cards: rarityCards.length },
    paths: [],
    cards: rarityCards,
  });

  it('prefers the rarer card when the text cannot separate two candidates', () => {
    const { abilities } = retrieve(rarityIndex, { idea: 'freeze' });
    const novas = abilities.filter((c) => c.card.name.endsWith('Nova'));
    expect(novas.map((c) => c.card.name)).toEqual(['Legendary Nova', 'Common Nova']);
  });

  it('will not promote a rarer card over one that fits the idea better', () => {
    // The whole point of a tie-break: scarcity orders equals, it does not
    // outrank the player's actual request. Freeze Blast is only COMMON.
    const { abilities } = retrieve(rarityIndex, { idea: 'freeze' });
    expect(abilities[0]!.card.name).toBe('Freeze Blast');
  });

  it('reports scarcity so the reason for the ordering is inspectable', () => {
    const { abilities } = retrieve(rarityIndex, { idea: 'freeze' });
    const byName = new Map(abilities.map((c) => [c.card.name, c.scarcity]));
    expect(byName.get('Legendary Nova')).toBe(1);
    expect(byName.get('Common Nova')).toBe(0);
  });

  it('never lets scarcity displace a build-defining card', () => {
    const { abilities } = retrieve(rarityIndex, { idea: 'freeze', required: [20] });
    expect(abilities[0]!.card.name).toBe('Common Nova');
  });
});

/**
 * A pool built for the coherence question: several talents that match a query
 * word strongly but have nothing to do with the build, and on-theme talents that
 * match it weakly. This is "bleed-focused melee dps" in miniature -- the word
 * "focused" was an exact name match for a dozen unrelated talents while the real
 * bleed talents scored a third as well.
 */
const themeIndex = buildIndex({
  ...catalog,
  cards: [
    // Filler, so term frequencies are realistic. BM25's idf floors any term
    // carried by half the corpus to zero (see `idf`), which in a ten-card
    // fixture silently scores the whole query at nothing.
    ...Array.from({ length: 40 }, (_, i) =>
      card({
        spell: 900 + i,
        name: `Filler ${String(i)}`,
        description: 'An unrelated spell that matches nothing in these queries.',
        families: ['TALENT'],
      }),
    ),
    ...['Focused Attacks', 'Focused Hunt', 'Focused Prayer', 'Focused Aim'].map((name, i) =>
      card({ spell: 100 + i, name, description: 'Focused training.', families: ['TALENT'] }),
    ),
    ...['Deep Wounds', 'Trauma', 'Rend and Tear'].map((name, i) =>
      card({
        spell: 200 + i,
        name,
        description: 'Your critical strikes cause the target to bleed, focused on the wound.',
        families: ['TALENT'],
      }),
    ),
    card({
      spell: 300,
      name: 'Rip',
      description: 'Causes the target to bleed for damage over time.',
      requiredLevel: 1,
    }),
  ],
});

describe('retrieve and the build theme', () => {
  it('reports the axis and where it came from', () => {
    const { theme } = retrieve(index, { idea: 'a frost build' });
    expect(theme).toEqual({ themes: ['frost'], source: 'idea' });
  });

  it('takes the axis from the build-defining cards when the idea names none', () => {
    // Frostbolt is `Ability School: Frost`; the player named no axis at all.
    const { theme } = retrieve(index, { required: [2] });
    expect(theme).toEqual({ themes: ['frost'], source: 'required' });
  });

  it('reports no theme rather than inventing one', () => {
    const { theme } = retrieve(index, { idea: 'instant' });
    expect(theme.source).toBe('none');
    expect(theme.themes).toEqual([]);
  });

  it('reports each candidate’s own axes and whether they are the build’s', () => {
    const { abilities } = retrieve(index, { idea: 'frost' });
    const nova = abilities.find((c) => c.card.name === 'Frost Nova')!;
    expect(nova.themes).toEqual(['frost']);
    expect(nova.onTheme).toBe(1);
  });

  it('promotes an on-theme card over an equally-matching off-theme one', () => {
    // Both match 'bleed'; the prior orders them, it does not select them. The
    // order among the three bleed talents themselves is BM25's business.
    const { talents } = retrieve(themeIndex, { idea: 'bleed focused', limit: 4 });
    expect(names(talents).slice(0, 3).sort()).toEqual(['Deep Wounds', 'Rend and Tear', 'Trauma']);
  });

  it('reserves half the shortlist for on-theme cards when a word of the query misleads', () => {
    // The four `Focused` talents outscore every bleed talent on text alone. A
    // prior small enough to preserve relevance can never close that gap, so
    // membership is guaranteed separately from ordering.
    const { talents } = retrieve(themeIndex, { idea: 'focused bleed dps', limit: 4 });
    const onTheme = talents.filter((c) => c.onTheme > 0);
    expect(onTheme.length).toBeGreaterThanOrEqual(2);
    expect(names(onTheme)).toContain('Deep Wounds');
  });

  it('keeps the shortlist in best-match order after promoting', () => {
    // The model reads the list as "best match first", and that has to stay true.
    const { talents } = retrieve(themeIndex, { idea: 'focused bleed dps', limit: 4 });
    const scores = talents.map((c) => c.score + 0.25 * c.onTheme);
    expect(scores).toEqual([...scores].sort((a, b) => b - a));
  });

  it('never drops a build-defining card to make room for the theme', () => {
    // `Focused Attacks` is off-theme and would be the first to go.
    const { talents } = retrieve(themeIndex, {
      idea: 'focused bleed dps',
      limit: 4,
      required: [100],
    });
    expect(names(talents)[0]).toBe('Focused Attacks');
  });

  it('never removes an off-theme card that the shortlist had room for', () => {
    // The theme is a reading of the player at best and a guess at worst. It
    // reorders and it fills; it does not filter.
    const { talents } = retrieve(themeIndex, { idea: 'focused bleed dps', limit: 30 });
    expect(names(talents)).toContain('Focused Prayer');
    expect(names(talents)).toContain('Deep Wounds');
  });

  it('leaves ranking untouched when there is no theme', () => {
    const withTheme = retrieve(index, { idea: 'instant fire' });
    expect(withTheme.theme.source).toBe('idea');
    const without = retrieve(index, { idea: 'instant' });
    expect(without.theme.source).toBe('none');
    expect(without.talents.every((c) => c.onTheme === 0)).toBe(true);
  });
});

/**
 * The utility lists answer a different question from the three shortlists:
 * not "what is this build made of" but "what else is worth having if the dice
 * offer it". So they are populated from the whole pool, without regard to the
 * query, and they never overlap the shortlists.
 */
const utilityCatalog: CatalogFile = {
  ...catalog,
  cards: [
    ...CARDS,
    card({
      spell: 20,
      name: 'Evocation',
      description: 'Channelled. Restores 60% of your total mana.',
      tags: ['Power Type: Mana Regeneration'],
    }),
    card({
      spell: 21,
      name: 'Blink',
      description: 'Teleports you 20 yards forward.',
    }),
    card({
      spell: 22,
      name: 'Precision',
      description: 'Increases your chance to hit with all spells and attacks by 3%.',
      families: ['TALENT'],
    }),
    card({
      spell: 23,
      name: 'Arcane Concentration',
      description: 'Reduces the mana cost of your spells by 10%.',
      families: ['TALENT'],
    }),
    card({
      spell: 24,
      name: 'Frost Channeling',
      description: 'Reduces the mana cost of your Frost spells by 10%.',
      families: ['TALENT'],
      tags: ['Ability School: Frost'],
    }),
  ],
};
const utilityIndex = buildIndex(utilityCatalog);

describe('utility candidates', () => {
  it('offers cards the query never matched, which is the whole point', () => {
    // Nothing in "frost and freezing enemies" will ever retrieve a mana
    // talent, and the build still wants one.
    const { utilityAbilities, utilityTalents } = retrieve(utilityIndex, {
      idea: 'frost and freezing enemies',
    });
    expect(names(utilityAbilities)).toContain('Evocation');
    expect(names(utilityTalents)).toContain('Precision');
  });

  it('never repeats a card the shortlist already offers', () => {
    // Frost Channeling is on the build's axis, so it is shortlisted as a talent
    // card and must not also appear as a utility candidate -- the model would
    // be reading the same card twice under two different framings.
    const { talents, utilityTalents } = retrieve(utilityIndex, { idea: 'frost' });
    expect(names(talents)).toContain('Frost Channeling');
    expect(names(utilityTalents)).not.toContain('Frost Channeling');
  });

  it('reports the needs each candidate covers', () => {
    const { utilityAbilities } = retrieve(utilityIndex, { idea: 'frost' });
    const evocation = utilityAbilities.find((c) => c.card.name === 'Evocation');
    expect(evocation?.utilities).toEqual(['resource']);
  });

  it('populates utilities on shortlisted candidates too', () => {
    // A card that is both on-theme and a source of mana is the pick that costs
    // nothing, and neither the prompt nor the UI can see that without this.
    const { talents } = retrieve(utilityIndex, { idea: 'frost' });
    const channeling = talents.find((c) => c.card.name === 'Frost Channeling');
    expect(channeling?.utilities).toEqual(['resource']);
  });

  it('spreads over needs rather than returning the most common one', () => {
    // `cooldown` matches 209 talents in the real catalog and `accuracy` 18, so
    // a pure ranking would never mention hit rating. The per-need cap is what
    // makes the list coverage instead of a ranking.
    const { utilityTalents } = retrieve(utilityIndex, { idea: 'frost' });
    const needs = utilityTalents.flatMap((c) => c.utilities);
    expect(new Set(needs).size).toBeGreaterThan(1);
    for (const need of new Set(needs)) {
      expect(needs.filter((n) => n === need).length).toBeLessThanOrEqual(2);
    }
  });

  it('returns nothing when the query matched nothing at all', () => {
    // No build, no watchlist. A page of general-purpose utility cards would be
    // an answer to a question nobody asked.
    const result = retrieve(utilityIndex, { idea: 'xyzzy nonexistent' });
    expect(result.abilities).toEqual([]);
    expect(result.utilityAbilities).toEqual([]);
    expect(result.utilityTalents).toEqual([]);
  });

  it('does not let the utility pool vote on the build theme', () => {
    // The pool is off-axis by construction and is a third of the catalog, so
    // letting it into inference would drown the signal it complements.
    const themed = retrieve(utilityIndex, { idea: 'frost' });
    expect(themed.theme.themes).toEqual(['frost']);
  });
});

/**
 * Prerequisites and variant families change *which* cards reach the prompt, so
 * they belong here rather than only in the validator: a shortlist that shows a
 * gated card without its unlock cannot express a valid answer at all.
 */
describe('prerequisites and variant families', () => {
  const FERAL: CatalogCard[] = [
    card({
      spell: 201,
      name: 'Cat Form',
      description: 'Shapeshift into cat form, increasing melee attack power.',
      grantsForm: 'Cat Form',
    }),
    card({
      spell: 202,
      name: 'Shred',
      description: 'Shred the target, causing bleed damage from behind.',
      requiresForms: ['Cat Form'],
    }),
    card({
      spell: 203,
      name: 'Aethershred',
      description: 'Shred the target, causing bleed damage as Spellstrike damage.',
      requiresForms: ['Cat Form'],
      sharesModifiersWith: 'Shred',
    }),
    card({
      spell: 204,
      name: 'Lightshred',
      description: 'Shred the target, causing bleed damage as Holystrike damage.',
      requiresForms: ['Cat Form'],
      sharesModifiersWith: 'Shred',
    }),
    card({
      spell: 205,
      name: 'Rake',
      description: 'Rake the target, causing bleed damage over time.',
      requiresForms: ['Cat Form'],
    }),
    ...Array.from({ length: 12 }, (_, i) =>
      card({
        spell: 300 + i,
        name: `Filler ${String(i)}`,
        description: 'An unrelated spell about nothing in particular.',
      }),
    ),
  ];
  const feralIndex = buildIndex({
    capturedAt: '',
    sourceModifiedAt: '',
    counts: {},
    paths: [],
    cards: FERAL,
  });

  it('keeps one member of a variant family, freeing the shortlist for other cards', () => {
    const result = retrieve(feralIndex, { idea: 'shred bleed damage', limit: 5 });
    const shredFamily = result.abilities.filter((c) =>
      ['Shred', 'Aethershred', 'Lightshred'].includes(c.card.name),
    );
    expect(shredFamily).toHaveLength(1);
  });

  it('never collapses away a build-defining card', () => {
    // The player named Lightshred, so it survives even though Shred outranks it
    // and claims the family.
    const result = retrieve(feralIndex, { idea: 'shred bleed damage', required: [204], limit: 5 });
    expect(result.abilities.map((c) => c.card.name)).toContain('Lightshred');
  });

  it('offers the form-granting card whenever a gated card is shortlisted', () => {
    // "Cat Form" matches none of these words. Without this the model is handed
    // cards it cannot legally pick together and no way to fix it.
    const result = retrieve(feralIndex, { idea: 'shred bleed damage', limit: 3 });
    const names = [...result.abilities, ...result.startingAbilities].map((c) => c.card.name);
    expect(names).toContain('Cat Form');
  });

  it('does not add a form granter when nothing needs one', () => {
    const result = retrieve(feralIndex, { idea: 'unrelated nothing particular', limit: 5 });
    expect(result.abilities.map((c) => c.card.name)).not.toContain('Cat Form');
  });
});
