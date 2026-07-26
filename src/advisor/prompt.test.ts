import { describe, expect, it } from 'vitest';
import type { CatalogCard } from '../data/catalog-data.ts';
import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import { buildPrompt, describeForPrompt } from './prompt.ts';

function card(partial: Partial<CatalogCard> & { spell: number; name: string }): CatalogCard {
  return {
    rank: null,
    description: '',
    families: ['DEFAULT'],
    grades: ['NORMAL', 'GOLDEN'],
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

function candidate(partial: Partial<Candidate> & { card: CatalogCard }): Candidate {
  return {
    score: 1,
    matchedTerms: [],
    matchedTags: [],
    coPick: 0,
    scarcity: 0,
    required: false,
    ...partial,
  };
}

const frostNova = card({
  spell: 122,
  name: 'Frost Nova',
  description: 'Blasts enemies near the caster for ${$m1*$<mult>} Frost damage for up to $d.',
  tags: ['Ability Type: Instant Cast', 'Crowd Control: Root', 'Ability School: Frost'],
});

const fireBlast = card({
  spell: 2136,
  name: 'Fire Blast',
  requiredLevel: 1,
  description: 'Blasts the enemy for $s1 Fire damage.',
});

const piercingIce = card({
  spell: 11151,
  name: 'Piercing Ice',
  families: ['TALENT'],
  description: 'Increases the damage done by your Frost spells by $s1%.',
});

const retrieval: RetrievalResult = {
  terms: ['frost'],
  startingAbilities: [candidate({ card: fireBlast })],
  abilities: [candidate({ card: frostNova, matchedTags: ['Ability School: Frost'] })],
  talents: [candidate({ card: piercingIce })],
};

/** The same shortlist with Piercing Ice marked build-defining. */
const withRequired: RetrievalResult = {
  ...retrieval,
  talents: [candidate({ card: piercingIce, required: true })],
};

function userText(messages: readonly { role: string; content: string }[]): string {
  return messages.find((m) => m.role === 'user')?.content ?? '';
}

describe('describeForPrompt', () => {
  it('removes the client template syntax rather than passing it to the model', () => {
    const text = describeForPrompt(frostNova.description);
    expect(text).not.toContain('$');
    expect(text).not.toContain('{');
    expect(text).toContain('Frost damage');
  });

  it('leaves a placeholder where a variable was, so no sentence reads as a fact', () => {
    // Deleting the variables would yield "Deals to damage", which reads finished.
    expect(describeForPrompt('Deals $m1 to $M1 damage over $d.')).toBe(
      'Deals X to X damage over X.',
    );
  });

  it('drops conditional branches, since only one is ever true', () => {
    expect(describeForPrompt('Summon a Water Elemental$?(s70937)[][ for $d].')).toBe(
      'Summon a Water Elemental .',
    );
  });

  it('collapses a run of placeholders into one', () => {
    expect(describeForPrompt('Damage every $760015t1/1000 sec.')).toBe('Damage every X sec.');
  });

  it('keeps extended-tooltip prose but drops its markers', () => {
    const text = describeForPrompt('Deals damage.  @ext:May interrupt the effect.:ext@');
    expect(text).toBe('Deals damage. May interrupt the effect.');
  });

  it('truncates a wall of text', () => {
    const text = describeForPrompt('word '.repeat(200));
    expect(text.length).toBeLessThan(260);
    expect(text.endsWith('…')).toBe(true);
  });
});

describe('buildPrompt', () => {
  it('states the rules that make a recommendation valid', () => {
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toContain('CLASSLESS');
    expect(system).toContain('4');
    expect(system).toContain('6 ability cards and 6 talent cards');
    // Golden is scarcity, not power: the prompt must not invent a mechanic.
    expect(system).toMatch(/scarcity/i);
  });

  it('lists every candidate with its spell id, so picks are checkable', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval }));
    expect(text).toContain('[122] Frost Nova');
    expect(text).toContain('[11151] Piercing Ice');
  });

  it('keeps the three slot groups in separate lists', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval }));
    const startingHeading = text.indexOf('Candidate STARTING abilities');
    const abilityHeading = text.indexOf('Candidate ABILITY cards');
    const talentHeading = text.indexOf('Candidate TALENT cards');
    expect(startingHeading).toBeGreaterThan(-1);
    expect(startingHeading).toBeLessThan(abilityHeading);
    expect(text.indexOf('[2136] Fire Blast')).toBeGreaterThan(startingHeading);
    expect(text.indexOf('[2136] Fire Blast')).toBeLessThan(abilityHeading);
    expect(text.indexOf('[122] Frost Nova')).toBeGreaterThan(abilityHeading);
    expect(text.indexOf('[122] Frost Nova')).toBeLessThan(talentHeading);
    expect(text.indexOf('[11151] Piercing Ice')).toBeGreaterThan(talentHeading);
  });

  it('states that only the starting list may be chosen outright', () => {
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toContain('STARTING list');
    expect(system).toMatch(/available at level 1|available there/i);
  });

  it('leads with the tags that matched, then fills with the rest', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval }));
    const line = text.split('\n').find((l) => l.includes('Frost Nova')) ?? '';
    expect(line.indexOf('Ability School: Frost')).toBeLessThan(line.indexOf('Instant Cast'));
  });

  it('describes a co-pick as player behaviour, never as synergy', () => {
    const withPrior: RetrievalResult = {
      ...retrieval,
      abilities: [candidate({ card: frostNova, coPick: 0.8 })],
    };
    const text = userText(buildPrompt({ idea: 'frost', retrieval: withPrior }));
    expect(text).toContain('commonly picked together by Ascension players');
    expect(text).not.toMatch(/synerg/i);
  });

  it('states the build-defining cards up front, with the group each belongs to', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval: withRequired }));
    expect(text).toContain('[11151] Piercing Ice → talentCards');
    expect(text).toMatch(/must appear in your picks/);
  });

  it('flags a build-defining card inline as well, where the model is reading', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval: withRequired }));
    // The candidate line, not the summary above it: candidate lines are piped.
    const line = text.split('\n').find((l) => l.startsWith('- [11151]') && l.includes(' | ')) ?? '';
    expect(line).toContain('BUILD-DEFINING');
  });

  it('tells the model to pick a build-defining card even if it disagrees', () => {
    const system = buildPrompt({ idea: 'frost', retrieval: withRequired })[0]!.content;
    expect(system).toMatch(/Do not argue that a better card exists/);
  });

  it('flags the no-idea mode, where the ranking is other players, not the idea', () => {
    const text = userText(buildPrompt({ retrieval: withRequired }));
    expect(text).toContain('no description');
    expect(text).toMatch(/ranked purely/);
  });

  it('shows each candidate its rarity, labelled as rarity and not as a score', () => {
    const withRarity: RetrievalResult = {
      ...retrieval,
      abilities: [candidate({ card: card({ spell: 99, name: 'Rare Thing', rarities: ['EPIC'] }) })],
    };
    const text = userText(buildPrompt({ idea: 'frost', retrieval: withRarity }));
    const line = text.split('\n').find((l) => l.startsWith('- [99]')) ?? '';
    expect(line).toContain('rarity: EPIC');
  });

  it('omits rarity rather than inventing one when the card carries none', () => {
    const noRarity: RetrievalResult = {
      ...retrieval,
      abilities: [candidate({ card: card({ spell: 98, name: 'No Tier', rarities: [] }) })],
    };
    const line =
      userText(buildPrompt({ idea: 'frost', retrieval: noRarity }))
        .split('\n')
        .find((l) => l.startsWith('- [98]')) ?? '';
    expect(line).not.toContain('rarity');
  });

  it('frames rarity as acquisition difficulty and a tie-break, never as power', () => {
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toContain('LEGENDARY');
    expect(system).toMatch(/how hard the card is to OBTAIN/i);
    expect(system).toMatch(/not power/i);
    expect(system).toMatch(/break ties/i);
    // The line that stops rarity from overriding the player's actual request.
    expect(system).toMatch(/Never pick a card that fits the request worse because it is rarer/);
    // Golden and normal are separate collections; comparing across them is void.
    expect(system).toMatch(/Do not compare rarity across the normal and/);
  });

  it('says "(none)" rather than leaving an empty list to be filled from memory', () => {
    const text = userText(
      buildPrompt({
        idea: 'frost',
        retrieval: { terms: [], startingAbilities: [], abilities: [], talents: [] },
      }),
    );
    expect(text).toContain('(none)');
  });
});
