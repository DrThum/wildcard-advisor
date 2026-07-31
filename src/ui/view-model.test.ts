import { describe, expect, it } from 'vitest';

import type { CatalogCard } from '../data/catalog-data.ts';
import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import type { AdviceProblem, AdvicePick } from '../advisor/response.ts';
import { NO_THEME } from '../retrieval/theme.ts';
import {
  cardTitle,
  candidatesById,
  GROUP_LABELS,
  evidenceNotes,
  importedAgo,
  originLabel,
  partitionSlots,
  pickerOwnership,
  problemHeadline,
  rarityLabel,
  searchCards,
  shortlistLine,
  slotCount,
  slotLabel,
  slotOwnership,
  usageLine,
  watchOwnership,
} from './view-model.ts';
import { buildOwnedCollection, type ParsedOwnership } from '../domain/ownership.ts';

function pick(spell: number, extra: Partial<CatalogCard> = {}): AdvicePick {
  return { card: card({ spell, ...extra }), why: '', pinned: false };
}

function owned(overrides: Partial<ParsedOwnership>) {
  return buildOwnedCollection(
    { abilityNormal: [], abilityGolden: [], talentNormal: [], talentGolden: [], ...overrides },
    [],
  );
}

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
    requiredLevel: null,
    quality: null,
    tags: [],
    requiresForms: [],
    grantsForm: null,
    requiresEquip: null,
    sharesModifiersWith: null,
    ...overrides,
  };
}

function candidate(overrides: Partial<Candidate> = {}): Candidate {
  return {
    card: card(),
    score: 1,
    matchedTerms: [],
    matchedTags: [],
    coPick: 0,
    scarcity: 0,
    themes: [],
    utilities: [],
    onTheme: 0,
    required: false,
    gapFiller: false,
    ...overrides,
  };
}

describe('cardTitle', () => {
  it('appends the rank when there is one', () => {
    expect(cardTitle(card({ rank: 'Rank 3' }))).toBe('Frostbolt (Rank 3)');
    expect(cardTitle(card())).toBe('Frostbolt');
  });
});

describe('originLabel', () => {
  it('is null for a card with no class, which is normal and not missing data', () => {
    expect(originLabel(card())).toBeNull();
  });

  it('joins class and tab when both are known', () => {
    expect(originLabel(card({ class: 'Frost Mage', tab: 'Frost' }))).toBe('Frost Mage · Frost');
    expect(originLabel(card({ class: 'Frost Mage' }))).toBe('Frost Mage');
  });
});

describe('rarityLabel', () => {
  it('reads as a word rather than a constant', () => {
    expect(rarityLabel(card({ rarities: ['LEGENDARY'] }))).toBe('Legendary');
    expect(rarityLabel(card({ rarities: ['UNCOMMON'] }))).toBe('Uncommon');
  });

  it('is null when the card carries no rarity, so nothing is shown', () => {
    expect(rarityLabel(card({ rarities: [] }))).toBeNull();
  });

  it('shows the lowest tier when copies disagree, matching how it is ranked', () => {
    expect(rarityLabel(card({ rarities: ['LEGENDARY', 'RARE'] }))).toBe('Rare');
  });
});

describe('searchCards', () => {
  const pool = [
    card({ spell: 1, name: 'Frostbolt' }),
    card({ spell: 2, name: 'Frostbolt Volley' }),
    card({ spell: 3, name: 'Ice Lance' }),
    card({ spell: 4, name: 'Improved Frostbolt' }),
  ];

  it('ignores a query too short to be a name', () => {
    expect(searchCards(pool, 'f')).toEqual([]);
    expect(searchCards(pool, '  ')).toEqual([]);
  });

  it('puts prefix matches before substring matches, shortest first', () => {
    expect(searchCards(pool, 'frostb').map((c) => c.name)).toEqual([
      'Frostbolt',
      'Frostbolt Volley',
      'Improved Frostbolt',
    ]);
  });

  it('is case-insensitive and honours the limit', () => {
    expect(searchCards(pool, 'ICE').map((c) => c.name)).toEqual(['Ice Lance']);
    expect(searchCards(pool, 'frost', 2)).toHaveLength(2);
  });
});

describe('slotLabel', () => {
  it('names the slot a card actually fills', () => {
    expect(slotLabel(card({ requiredLevel: 1 }))).toBe('starting ability');
    expect(slotLabel(card({ requiredLevel: 20 }))).toBe('ability card');
    expect(slotLabel(card({ families: ['TALENT'] }))).toBe('talent card');
    expect(slotLabel(card({ families: ['LUCKY'] }))).toBe('unslottable');
  });

  it('calls an unknown level a card, since null is not evidence of level 1', () => {
    expect(slotLabel(card({ requiredLevel: null }))).toBe('ability card');
  });

  it('names both slots for a card that fills both', () => {
    expect(slotLabel(card({ families: ['DEFAULT', 'TALENT'], requiredLevel: 1 }))).toBe(
      'starting ability / talent card',
    );
  });
});

describe('candidatesById', () => {
  it('indexes all three groups into one lookup', () => {
    const retrieval: RetrievalResult = {
      startingAbilities: [candidate({ card: card({ spell: 5, requiredLevel: 1 }) })],
      abilities: [candidate({ card: card({ spell: 10 }) })],
      talents: [candidate({ card: card({ spell: 20, families: ['TALENT'] }) })],
      utilityAbilities: [],
      utilityTalents: [],
      terms: ['frost'],
      theme: NO_THEME,
    };
    expect([...candidatesById(retrieval).keys()]).toEqual([5, 10, 20]);
  });
});

describe('evidenceNotes', () => {
  it('reports tags and matched terms', () => {
    const notes = evidenceNotes(
      candidate({ matchedTags: ['Ability School: Frost'], matchedTerms: ['frost', 'freez'] }),
    );
    expect(notes).toEqual(['tagged Ability School: Frost', 'matched "frost", "freez"']);
  });

  it('describes the co-pick prior as behaviour, never as synergy', () => {
    const notes = evidenceNotes(candidate({ matchedTerms: ['frost'], coPick: 0.5 }));
    expect(notes.at(-1)).toBe('commonly picked together by Ascension players');
    expect(notes.join(' ')).not.toMatch(/synerg/i);
  });

  it('says so when the prior alone put a card on the shortlist', () => {
    // score 0 with a non-zero coPick is retrieval's own signal for the
    // "these are my must-haves, what else?" mode -- nothing in the text matched.
    const notes = evidenceNotes(candidate({ score: 0, coPick: 0.8 }));
    expect(notes).toEqual([
      'shortlisted because it is commonly picked together with cards you hold by Ascension players',
    ]);
  });

  it("credits a build-defining card to the player, not to retrieval's ranking", () => {
    const notes = evidenceNotes(
      candidate({ required: true, matchedTags: ['Ability School: Frost'], coPick: 0.9 }),
    );
    expect(notes).toEqual(['you marked this build-defining']);
  });

  it('has nothing to say about a card with no recorded evidence', () => {
    expect(evidenceNotes(candidate())).toEqual([]);
  });
});

describe('slotCount', () => {
  it('shows the count even when the group is full, so a short group is legible', () => {
    expect(slotCount(4, 4)).toBe('4 / 4');
    expect(slotCount(5, 6)).toBe('5 / 6');
  });
});

describe('problemHeadline', () => {
  const problem = (kind: AdviceProblem['kind']): AdviceProblem => ({
    kind,
    group: 'abilityCards',
    message: 'x',
  });

  it('is null for a clean reply', () => {
    expect(problemHeadline([])).toBeNull();
  });

  it('counts dropped picks, singular and plural', () => {
    expect(problemHeadline([problem('unknown-spell')])).toBe(
      '1 pick from the model was dropped: it did not resolve to a usable card on the shortlist.',
    );
    expect(problemHeadline([problem('unknown-spell'), problem('name-mismatch')])).toBe(
      '2 picks from the model were dropped: they did not resolve to a usable card on the shortlist.',
    );
  });

  it('leads with pinning, the one thing that changed the loadout', () => {
    const headline = problemHeadline([problem('pinned-required'), problem('unknown-spell')]);
    expect(headline).toMatch(/^Your build-defining cards were placed/);
    expect(headline).toContain('1 adjustment');
  });

  it('reports a short group without implying anything was dropped', () => {
    expect(problemHeadline([problem('wrong-count')])).toBe(
      'The model returned fewer picks than there are slots. Nothing was invented to fill them.',
    );
  });

  it('does not count the short-group report as a dropped pick', () => {
    const headline = problemHeadline([problem('duplicate'), problem('wrong-count')]);
    expect(headline).toMatch(/^1 pick /);
  });
});

describe('usageLine', () => {
  it('is null when the provider reported no usage', () => {
    expect(usageLine(null)).toBeNull();
    expect(usageLine({ inputTokens: 4012, outputTokens: 700 })).toBe('4012 tokens in, 700 out');
  });
});

describe('shortlistLine', () => {
  it('names the terms the shortlist came from', () => {
    const line = shortlistLine({
      startingAbilities: [candidate()],
      abilities: [candidate()],
      talents: [],
      utilityAbilities: [],
      utilityTalents: [],
      terms: ['frost', 'nova'],
      theme: NO_THEME,
    });
    expect(line).toBe(
      '1 starting ability, 1 ability card and 0 talent candidates, from search terms "frost", "nova".',
    );
  });

  it('credits the build-defining cards when the idea carried no terms', () => {
    const line = shortlistLine({
      startingAbilities: [],
      abilities: [],
      talents: [candidate()],
      utilityAbilities: [],
      utilityTalents: [],
      terms: [],
      theme: NO_THEME,
    });
    expect(line).toBe(
      '0 starting ability, 0 ability card and 1 talent candidates, from the cards you marked build-defining.',
    );
  });
});

describe('the watchlist in the view model', () => {
  it('names the watchlist groups as rolls, never as picks', () => {
    // The player cannot choose a level grant. A heading like "Abilities to
    // take" would promise a decision the game never offers.
    expect(GROUP_LABELS.watchAbilities).toBe('Abilities worth rolling');
    expect(GROUP_LABELS.watchTalents).toBe('Talents worth rolling');
    for (const label of [GROUP_LABELS.watchAbilities, GROUP_LABELS.watchTalents]) {
      expect(label).not.toMatch(/take|pick|choose/i);
    }
  });

  it('explains a utility candidate by the need it covers', () => {
    // Often the only note there is: those cards are on the list for the need
    // they fill, not for matching anything the player typed.
    expect(evidenceNotes(candidate({ score: 0, utilities: ['resource'] }))).toEqual([
      'covers resource sustain',
    ]);
  });

  it('indexes the utility lists so a watchlist pick can show its evidence', () => {
    const retrieval: RetrievalResult = {
      startingAbilities: [],
      abilities: [],
      talents: [],
      utilityAbilities: [candidate({ card: card({ spell: 30 }), utilities: ['resource'] })],
      utilityTalents: [
        candidate({ card: card({ spell: 31, families: ['TALENT'] }), utilities: ['accuracy'] }),
      ],
      terms: ['frost'],
      theme: NO_THEME,
    };
    expect(candidatesById(retrieval).get(30)?.utilities).toEqual(['resource']);
    expect(candidatesById(retrieval).get(31)?.utilities).toEqual(['accuracy']);
  });
});

describe('problemHeadline — prerequisite and redundancy drops', () => {
  const problem = (kind: AdviceProblem['kind']): AdviceProblem => ({
    kind,
    group: 'abilityCards',
    message: 'x',
  });

  it('says the picks were unusable rather than unresolvable', () => {
    // These resolved to real cards on the shortlist. They were dropped because
    // the client's own data says they could not be used, which is a different
    // thing to tell the player.
    expect(problemHeadline([problem('unmet-form'), problem('redundant-variant')])).toBe(
      '2 picks from the model were dropped: they could not be used in this loadout.',
    );
  });

  it('falls back to the general wording when the drops are mixed', () => {
    expect(problemHeadline([problem('unmet-form'), problem('unknown-spell')])).toContain(
      'did not resolve to a usable card',
    );
  });
});

describe('partitionSlots', () => {
  it('is null with no collection, so the view stays collapsed', () => {
    expect(partitionSlots([pick(1), pick(2)], null)).toBeNull();
  });

  it('carries the picks through the split, golden-owned into golden slots', () => {
    const collection = owned({ abilityGolden: [{ spellId: 4 }] });
    const picks = [1, 2, 3, 4, 5, 6].map((s) => pick(s));
    const view = partitionSlots(picks, collection);
    expect(view?.golden.map((p) => p.card.spell)).toContain(4);
    expect(view?.golden.length).toBe(3);
    expect(view?.normal.length).toBe(3);
  });

  it('preserves the pinned flag on the picks it partitions', () => {
    const collection = owned({});
    const pinned: AdvicePick = { card: card({ spell: 9 }), why: '', pinned: true };
    const view = partitionSlots([pinned], collection);
    expect([...(view?.golden ?? []), ...(view?.normal ?? [])][0]?.pinned).toBe(true);
  });
});

describe('slotOwnership', () => {
  it('is null with no collection', () => {
    expect(slotOwnership(card(), 'GOLDEN', null)).toBeNull();
  });

  it('needs the matching copy: a normal copy does not fill a golden slot', () => {
    const collection = owned({ abilityNormal: [{ spellId: 116 }] });
    expect(slotOwnership(card({ spell: 116 }), 'GOLDEN', collection)).toEqual({
      text: 'Still to acquire (golden)',
      owned: false,
      golden: false,
    });
    expect(slotOwnership(card({ spell: 116 }), 'NORMAL', collection)).toEqual({
      text: 'Owned',
      owned: true,
      golden: false,
    });
  });

  it('marks a held golden copy as owned', () => {
    const collection = owned({ abilityGolden: [{ spellId: 116 }] });
    expect(slotOwnership(card({ spell: 116 }), 'GOLDEN', collection)).toEqual({
      text: 'Owned (golden)',
      owned: true,
      golden: true,
    });
  });
});

describe('watchOwnership', () => {
  it('is null when the player owns neither copy — a grant needs no ownership', () => {
    expect(watchOwnership(card({ spell: 116 }), owned({}))).toBeNull();
  });

  it('surfaces golden when held, since it is the copy worth slotting', () => {
    const collection = owned({ abilityGolden: [{ spellId: 116 }], abilityNormal: [{ spellId: 116 }] });
    expect(watchOwnership(card({ spell: 116 }), collection)).toEqual({
      text: 'Owned (golden)',
      owned: true,
      golden: true,
    });
  });

  it('says plain owned when only the normal copy is held', () => {
    const collection = owned({ abilityNormal: [{ spellId: 116 }] });
    const badge = watchOwnership(card({ spell: 116 }), collection);
    expect(badge?.text).toBe('Owned');
    // Not golden: a normal copy must not be styled as the golden grade.
    expect(badge?.golden).toBe(false);
  });

  it('never badges a starting ability, even one the baseline records golden', () => {
    // A level-1 ability the player does not own in golden: the level-1 baseline
    // seeds it owned in both grades for the slot optimiser, but the watchlist
    // must not turn that into a false "Owned (golden)".
    const startingCard = card({ spell: 116, families: ['DEFAULT'], requiredLevel: 1 });
    const collection = buildOwnedCollection(
      { abilityNormal: [], abilityGolden: [], talentNormal: [], talentGolden: [] },
      [startingCard],
    );
    expect(watchOwnership(startingCard, collection)).toBeNull();
  });
});

describe('pickerOwnership', () => {
  it('never badges a starting ability, which every player owns', () => {
    const startingCard = card({ spell: 116, families: ['DEFAULT'], requiredLevel: 1 });
    const collection = buildOwnedCollection(
      { abilityNormal: [], abilityGolden: [], talentNormal: [], talentGolden: [] },
      [startingCard],
    );
    expect(pickerOwnership(startingCard, collection)).toBeNull();
  });

  it('badges a non-starting card the player owns', () => {
    const collection = owned({ talentGolden: [{ spellId: 116 }] });
    expect(pickerOwnership(card({ spell: 116, requiredLevel: 12 }), collection)?.owned).toBe(true);
  });
});

describe('importedAgo', () => {
  const base = new Date('2026-07-31T12:00:00Z');
  const ago = (ms: number) => importedAgo(new Date(base.getTime() - ms).toISOString(), base);

  it('reads coarsely from just now to days', () => {
    expect(ago(5_000)).toBe('just now');
    expect(ago(60_000)).toBe('1 minute ago');
    expect(ago(5 * 60_000)).toBe('5 minutes ago');
    expect(ago(60 * 60_000)).toBe('1 hour ago');
    expect(ago(3 * 24 * 60 * 60_000)).toBe('3 days ago');
  });

  it('degrades to a phrase rather than NaN on a bad timestamp', () => {
    expect(importedAgo('not a date', base)).toBe('at an unknown time');
  });
});
