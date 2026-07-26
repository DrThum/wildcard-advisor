import { describe, expect, it } from 'vitest';

import type { AdviceResult } from '../advisor/advise.ts';
import type { CatalogCard } from '../data/catalog-data.ts';
import type { Candidate } from '../retrieval/retrieve.ts';
import { NO_THEME } from '../retrieval/theme.ts';
import { decodeAdvice } from './saved-advice.ts';

function card(overrides: Partial<CatalogCard> = {}): CatalogCard {
  return {
    spell: 116,
    name: 'Frostbolt',
    rank: null,
    description: 'Launches a bolt of frost.',
    families: ['DEFAULT'],
    grades: ['NORMAL'],
    rarities: ['COMMON'],
    class: null,
    tab: null,
    classSource: 'none',
    requiredLevel: 1,
    quality: null,
    tags: [],
    ...overrides,
  };
}

function candidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    card: card(),
    score: 1,
    matchedTerms: ['frost'],
    matchedTags: [],
    coPick: 0,
    scarcity: 0,
    themes: ['frost'],
    utilities: [],
    onTheme: 1,
    required: false,
    ...overrides,
  };
}

function result(): AdviceResult {
  return {
    advice: {
      summary: 'A frost build.',
      startingAbilities: [{ card: card(), why: 'The core nuke.', pinned: false }],
      abilityCards: [],
      talentCards: [],
      watchAbilities: [],
      watchTalents: [],
      caveats: '',
      problems: [],
    },
    retrieval: {
      startingAbilities: [candidate()],
      abilities: [],
      talents: [],
      utilityAbilities: [],
      utilityTalents: [],
      terms: ['frost'],
      theme: NO_THEME,
    },
    usage: { inputTokens: 10, outputTokens: 20 },
  };
}

/** What the app actually does between a query and a reload. */
function roundTrip(value: AdviceResult): unknown {
  return JSON.parse(JSON.stringify(value));
}

describe('decodeAdvice', () => {
  it('restores a result unchanged through JSON', () => {
    const saved = result();
    expect(decodeAdvice(roundTrip(saved))).toEqual(saved);
  });

  it('accepts a null usage, which the provider may not report', () => {
    const saved = { ...result(), usage: null };
    expect(decodeAdvice(roundTrip(saved))).toEqual(saved);
  });

  it('rejects a value that is not an object', () => {
    expect(decodeAdvice(null)).toBeNull();
    expect(decodeAdvice('{}')).toBeNull();
    expect(decodeAdvice([])).toBeNull();
  });

  // The reason the version key alone is not enough: a shape written by an older
  // build has to be dropped rather than crash the renderer that walks it.
  it('rejects a result missing a pick group', () => {
    const saved = roundTrip(result()) as { advice: Record<string, unknown> };
    delete saved.advice.watchTalents;
    expect(decodeAdvice(saved)).toBeNull();
  });

  it('rejects a pick whose card lost its fields', () => {
    const saved = roundTrip(result()) as { advice: { startingAbilities: { card: unknown }[] } };
    saved.advice.startingAbilities = [{ card: { spell: 116 } }];
    expect(decodeAdvice(saved)).toBeNull();
  });

  it('rejects a shortlist that is no longer a list of candidates', () => {
    const saved = roundTrip(result()) as { retrieval: Record<string, unknown> };
    saved.retrieval.talents = [{ card: card() }];
    expect(decodeAdvice(saved)).toBeNull();
  });

  it('rejects a retrieval missing its theme', () => {
    const saved = roundTrip(result()) as { retrieval: Record<string, unknown> };
    delete saved.retrieval.theme;
    expect(decodeAdvice(saved)).toBeNull();
  });
});
