import { describe, expect, it } from 'vitest';

import type { Advice, AdvicePick } from '../advisor/response.ts';
import type { CatalogCard, CatalogFile, CatalogPath } from '../data/catalog-data.ts';
import {
  ShareCodeError,
  decodeShare,
  encodeShare,
  readPastedCode,
  readShareFragment,
  shareUrl,
} from './share-code.ts';

function card(overrides: Partial<CatalogCard> & Pick<CatalogCard, 'spell' | 'name'>): CatalogCard {
  return {
    rank: null,
    description: 'Does a thing.',
    requiresForms: [],
    grantsForm: null,
    requiresEquip: null,
    sharesModifiersWith: null,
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

// requiredLevel 1 makes it a starting ability; anything else (including null,
// which means "no advancement entry", not "level 1") makes it an ability card.
const starter = card({ spell: 100, name: 'Frostbolt' });
const laterAbility = card({ spell: 200, name: 'Ice Lance', requiredLevel: 20 });
const unknownLevelAbility = card({ spell: 201, name: 'Deep Freeze', requiredLevel: null });
const talent = card({ spell: 300, name: 'Shatter', families: ['TALENT'] });

const path: CatalogPath = {
  spell: 900,
  name: 'Path of Intelligence',
  description: 'Spell power.',
  icon: null,
};

const catalog: CatalogFile = {
  capturedAt: '2026-07-01T00:00:00Z',
  sourceModifiedAt: '2026-06-01T12:00:00Z',
  counts: {},
  cards: [starter, laterAbility, unknownLevelAbility, talent],
  paths: [path],
};

function pick(c: CatalogCard, why = 'because', pinned = false): AdvicePick {
  return { card: c, why, pinned };
}

function advice(overrides: Partial<Advice> = {}): Advice {
  return {
    summary: 'A frost build.',
    startingAbilities: [pick(starter)],
    abilityCards: [pick(laterAbility)],
    talentCards: [pick(talent)],
    watchAbilities: [pick(unknownLevelAbility, 'good roll')],
    watchTalents: [],
    path: { path, why: 'spell power scales it' },
    caveats: 'The level grants stay random.',
    problems: [],
    ...overrides,
  };
}

describe('encodeShare / decodeShare', () => {
  it('round-trips a loadout through a code', async () => {
    const original = advice();
    const decoded = await decodeShare(await encodeShare(original, catalog), catalog);

    expect(decoded.catalogStamp).toBe(catalog.sourceModifiedAt);
    expect(decoded.advice.summary).toBe(original.summary);
    expect(decoded.advice.caveats).toBe(original.caveats);
    expect(decoded.advice.startingAbilities.map((p) => p.card.name)).toEqual(['Frostbolt']);
    expect(decoded.advice.abilityCards.map((p) => p.card.name)).toEqual(['Ice Lance']);
    expect(decoded.advice.talentCards.map((p) => p.card.name)).toEqual(['Shatter']);
    expect(decoded.advice.watchAbilities.map((p) => p.why)).toEqual(['good roll']);
    expect(decoded.advice.path?.path.name).toBe('Path of Intelligence');
    expect(decoded.advice.path?.why).toBe('spell power scales it');
  });

  it('rehydrates full cards from the catalog rather than from the code', async () => {
    const code = await encodeShare(advice(), catalog);
    const decoded = await decodeShare(code, catalog);

    // Nothing but the id travelled, so this text can only have come from the
    // catalog the importer loaded.
    expect(decoded.advice.startingAbilities[0]?.card.description).toBe('Does a thing.');
    expect(decoded.advice.startingAbilities[0]?.card.rarities).toEqual(['COMMON']);
  });

  it('keeps a code short by carrying ids instead of cards', async () => {
    const code = await encodeShare(advice(), catalog);
    expect(code.length).toBeLessThan(JSON.stringify(advice()).length / 2);
  });

  it('carries the pinned flag, so a player-placed card is not shown as advice', async () => {
    const original = advice({ abilityCards: [pick(laterAbility, '', true)] });
    const decoded = await decodeShare(await encodeShare(original, catalog), catalog);

    expect(decoded.advice.abilityCards[0]?.pinned).toBe(true);
  });

  it('reports no problems: nothing was rejected, because no model was asked', async () => {
    const original = advice({
      problems: [{ kind: 'unknown-spell', group: 'abilityCards', message: 'made up' }],
    });
    const decoded = await decodeShare(await encodeShare(original, catalog), catalog);

    expect(decoded.advice.problems).toEqual([]);
  });

  it('round-trips a build with no Path', async () => {
    const decoded = await decodeShare(await encodeShare(advice({ path: null }), catalog), catalog);
    expect(decoded.advice.path).toBeNull();
  });

  it('reports that a full link carried its reasoning', async () => {
    const decoded = await decodeShare(await encodeShare(advice(), catalog), catalog);
    expect(decoded.reasoningIncluded).toBe(true);
  });
});

describe('build-only link (includeReasoning: false)', () => {
  it('carries the same cards and Path but drops every scrap of prose', async () => {
    const original = advice();
    const code = await encodeShare(original, catalog, { includeReasoning: false });
    const decoded = await decodeShare(code, catalog);

    // Same loadout, resolved through the catalog exactly as a full link is.
    expect(decoded.advice.startingAbilities.map((p) => p.card.name)).toEqual(['Frostbolt']);
    expect(decoded.advice.abilityCards.map((p) => p.card.name)).toEqual(['Ice Lance']);
    expect(decoded.advice.talentCards.map((p) => p.card.name)).toEqual(['Shatter']);
    expect(decoded.advice.watchAbilities.map((p) => p.card.name)).toEqual(['Deep Freeze']);
    expect(decoded.advice.path?.path.name).toBe('Path of Intelligence');

    // But no reasoning: summary, caveats, Path why and every pick why are blank.
    expect(decoded.advice.summary).toBe('');
    expect(decoded.advice.caveats).toBe('');
    expect(decoded.advice.path?.why).toBe('');
    expect(decoded.advice.startingAbilities[0]?.why).toBe('');
    expect(decoded.advice.watchAbilities[0]?.why).toBe('');
    expect(decoded.reasoningIncluded).toBe(false);
  });

  it('is much shorter than the full link for the same build', async () => {
    const original = advice();
    const full = await encodeShare(original, catalog);
    const compact = await encodeShare(original, catalog, { includeReasoning: false });
    expect(compact.length).toBeLessThan(full.length);
  });

  it('keeps the pinned flag even though its reasoning is dropped', async () => {
    const original = advice({ abilityCards: [pick(laterAbility, 'the player insisted', true)] });
    const decoded = await decodeShare(
      await encodeShare(original, catalog, { includeReasoning: false }),
      catalog,
    );
    expect(decoded.advice.abilityCards[0]?.pinned).toBe(true);
    expect(decoded.advice.abilityCards[0]?.why).toBe('');
  });

  it('still enforces the game’s slot rules — a shorter link is not a laxer one', async () => {
    const code = await encodeShare(advice({ abilityCards: [pick(talent)] }), catalog, {
      includeReasoning: false,
    });
    await expect(decodeShare(code, catalog)).rejects.toThrow(/cannot occupy/);
  });
});

describe('decodeShare rejections', () => {
  it('refuses a code built against a different card pool', async () => {
    const code = await encodeShare(advice(), catalog);
    const nextSeason: CatalogFile = { ...catalog, sourceModifiedAt: '2026-12-01T00:00:00Z' };

    await expect(decodeShare(code, nextSeason)).rejects.toThrow(ShareCodeError);
    await expect(decodeShare(code, nextSeason)).rejects.toThrow(/different card pool/);
  });

  it('refuses a card that is not in the pool', async () => {
    const ghost = card({ spell: 12345, name: 'Invented Bolt' });
    const code = await encodeShare(advice({ abilityCards: [pick(ghost)] }), catalog);

    await expect(decodeShare(code, catalog)).rejects.toThrow(/not in this card pool/);
  });

  it('refuses a talent in an ability slot', async () => {
    const code = await encodeShare(advice({ abilityCards: [pick(talent)] }), catalog);
    await expect(decodeShare(code, catalog)).rejects.toThrow(/cannot occupy/);
  });

  it('refuses an ability that is not available at level 1 as a starting pick', async () => {
    const code = await encodeShare(advice({ startingAbilities: [pick(laterAbility)] }), catalog);
    await expect(decodeShare(code, catalog)).rejects.toThrow(/cannot occupy/);
  });

  it('refuses an unknown required level as a starting pick: unknown is not level 1', async () => {
    const code = await encodeShare(
      advice({ startingAbilities: [pick(unknownLevelAbility)] }),
      catalog,
    );
    await expect(decodeShare(code, catalog)).rejects.toThrow(/cannot occupy/);
  });

  it('refuses a starting ability slotted as a card as well', async () => {
    // Not also in `startingAbilities`, or the duplicate check would fire first
    // and this would stop testing the slot rule it is named for.
    const code = await encodeShare(
      advice({ startingAbilities: [], abilityCards: [pick(starter)] }),
      catalog,
    );
    await expect(decodeShare(code, catalog)).rejects.toThrow(/cannot occupy/);
  });

  it('refuses the same card twice in the loadout', async () => {
    const code = await encodeShare(
      advice({ abilityCards: [pick(laterAbility), pick(laterAbility)] }),
      catalog,
    );
    await expect(decodeShare(code, catalog)).rejects.toThrow(/two slots at once/);
  });

  it('allows a card on the watchlist that is also elsewhere on the watchlist group boundary', async () => {
    // A watch ability and a talent card are different pools; sharing an id
    // across groups is impossible, but the loadout/watchlist split must not
    // reject a legitimate build.
    const code = await encodeShare(
      advice({ watchAbilities: [pick(laterAbility)], abilityCards: [pick(laterAbility)] }),
      catalog,
    );
    const decoded = await decodeShare(code, catalog);
    expect(decoded.advice.watchAbilities).toHaveLength(1);
  });

  it('refuses more starting abilities than the game allows', async () => {
    const extras = [starter, starter, starter, starter, starter].map((c) => pick(c));
    const code = await encodeShare(advice({ startingAbilities: extras }), catalog);
    await expect(decodeShare(code, catalog)).rejects.toThrow(/where the game allows/);
  });

  it('refuses a Path outside the five', async () => {
    const code = await encodeShare(
      advice({ path: { path: { ...path, spell: 999 }, why: 'x' } }),
      catalog,
    );
    await expect(decodeShare(code, catalog)).rejects.toThrow(/Path that does not exist/);
  });

  it('refuses a truncated code rather than reading half a build', async () => {
    const code = await encodeShare(advice(), catalog);
    await expect(decodeShare(code.slice(0, code.length - 12), catalog)).rejects.toThrow(
      ShareCodeError,
    );
  });

  it('refuses something that is not a code at all', async () => {
    await expect(decodeShare('hello there', catalog)).rejects.toThrow(/does not look like/);
  });

  it('refuses an empty code', async () => {
    await expect(decodeShare('', catalog)).rejects.toThrow(ShareCodeError);
  });
});

describe('shareUrl', () => {
  it('puts the code in the fragment, where it never reaches a server', () => {
    expect(shareUrl('https://example.github.io/wildcard-advisor/', 'ABC')).toBe(
      'https://example.github.io/wildcard-advisor/#b=ABC',
    );
  });

  it('drops any existing query and fragment', () => {
    expect(shareUrl('https://example.com/app/?q=1#b=OLD', 'NEW')).toBe(
      'https://example.com/app/#b=NEW',
    );
  });
});

describe('readShareFragment', () => {
  it('reads a code out of a full link', () => {
    expect(readShareFragment('https://example.com/app/#b=ABC')).toBe('ABC');
  });

  it('reads a bare fragment', () => {
    expect(readShareFragment('#b=ABC')).toBe('ABC');
  });

  it('is null when there is no code', () => {
    expect(readShareFragment('')).toBeNull();
    expect(readShareFragment('#')).toBeNull();
    expect(readShareFragment('#other=1')).toBeNull();
  });
});

describe('readPastedCode', () => {
  it('accepts a whole link', () => {
    expect(readPastedCode('  https://example.com/app/#b=ABC  ')).toBe('ABC');
  });

  it('accepts a bare code', () => {
    expect(readPastedCode('ABC')).toBe('ABC');
  });

  it('repairs a code a chat client wrapped across lines', () => {
    expect(readPastedCode('ABC\n  DEF')).toBe('ABCDEF');
  });

  it('is null when there is nothing there', () => {
    expect(readPastedCode('   ')).toBeNull();
  });
});
