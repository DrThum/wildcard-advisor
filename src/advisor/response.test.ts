import { describe, expect, it } from 'vitest';
import type { CatalogCard } from '../data/catalog-data.ts';
import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import { AdviceFormatError, extractJson, parseAdvice } from './response.ts';
import { NO_THEME } from '../retrieval/theme.ts';

function card(
  spell: number,
  name: string,
  kind: 'starting' | 'ability' | 'talent' = 'ability',
): CatalogCard {
  return {
    spell,
    name,
    rank: null,
    description: '',
    families: kind === 'talent' ? ['TALENT'] : ['DEFAULT'],
    grades: ['NORMAL', 'GOLDEN'],
    rarities: ['COMMON'],
    class: null,
    tab: null,
    classSource: 'none',
    // Level 1 is what makes an ability choosable outright; null is "unknown",
    // which the domain deliberately treats as not startable.
    requiredLevel: kind === 'starting' ? 1 : null,
    quality: null,
    tags: [],
    requiresForms: [],
    grantsForm: null,
    requiresEquip: null,
    sharesModifiersWith: null,
  };
}

function candidate(c: CatalogCard, required = false): Candidate {
  return {
    card: c,
    score: 1,
    matchedTerms: [],
    matchedTags: [],
    coPick: 0,
    scarcity: 0,
    gapFiller: false,
    themes: [],
    utilities: [],
    onTheme: 0,
    required,
  };
}

const STARTING = [
  card(1, 'Frost Nova', 'starting'),
  card(2, 'Frostbolt', 'starting'),
  card(3, 'Ice Lance', 'starting'),
  card(4, 'Blizzard', 'starting'),
  card(5, 'Fire Blast', 'starting'),
  card(6, 'Arcane Missiles', 'starting'),
];
const ABILITIES = [
  card(11, 'Cone of Cold'),
  card(12, 'Deep Freeze'),
  card(13, 'Frost Ward'),
  card(14, 'Icy Veins'),
  card(15, 'Summon Water Elemental'),
  card(16, 'Cold Snap'),
];
const TALENTS = [
  card(101, 'Piercing Ice', 'talent'),
  card(102, 'Shatter', 'talent'),
  card(103, 'Frostbite', 'talent'),
  card(104, 'Ice Shards', 'talent'),
  card(105, 'Winters Chill', 'talent'),
  card(106, 'Arctic Reach', 'talent'),
  // Not in the default reply, so it is the card a pinning test can require.
  card(107, 'Improved Blizzard', 'talent'),
];

const RETRIEVAL: RetrievalResult = {
  terms: ['frost'],
  theme: NO_THEME,
  startingAbilities: STARTING.map((c) => candidate(c)),
  abilities: ABILITIES.map((c) => candidate(c)),
  talents: TALENTS.map((c) => candidate(c)),
  utilityAbilities: [],
  utilityTalents: [],
};

/** The same shortlist, with `spell` marked build-defining in its own group. */
function requiring(spell: number): RetrievalResult {
  const mark = (cs: readonly Candidate[]) =>
    cs.map((c) => (c.card.spell === spell ? candidate(c.card, true) : c));
  return {
    ...RETRIEVAL,
    startingAbilities: mark(RETRIEVAL.startingAbilities),
    abilities: mark(RETRIEVAL.abilities),
    talents: mark(RETRIEVAL.talents),
  };
}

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
      pick(11, 'Cone of Cold'),
      pick(12, 'Deep Freeze'),
      pick(13, 'Frost Ward'),
      pick(14, 'Icy Veins'),
      pick(15, 'Summon Water Elemental'),
      pick(16, 'Cold Snap'),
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
    expect(advice.abilityCards[0]!.card).toBe(ABILITIES[0]);
  });

  it('drops a spell that was never a candidate', () => {
    const advice = parseAdvice(
      reply({ abilityCards: [pick(99999, 'Pyroblast'), pick(11, 'Cone of Cold')] }),
      RETRIEVAL,
    );
    expect(advice.abilityCards.map((p) => p.card.spell)).toEqual([11]);
    expect(advice.problems.some((p) => p.kind === 'unknown-spell')).toBe(true);
  });

  it('drops a pick whose name disagrees with its id', () => {
    const advice = parseAdvice(reply({ abilityCards: [pick(11, 'Pyroblast')] }), RETRIEVAL);
    expect(advice.abilityCards).toEqual([]);
    const problem = advice.problems.find((p) => p.kind === 'name-mismatch');
    expect(problem?.message).toContain('Cone of Cold');
  });

  it('tolerates casing and stray whitespace in a name', () => {
    const advice = parseAdvice(
      reply({ abilityCards: [{ spell: 11, name: '  cone of COLD ', why: 'x' }] }),
      RETRIEVAL,
    );
    expect(advice.abilityCards).toHaveLength(1);
    expect(advice.problems.some((p) => p.kind === 'name-mismatch')).toBe(false);
  });

  it('accepts a pick with no name at all', () => {
    const advice = parseAdvice(reply({ abilityCards: [{ spell: 11, why: 'x' }] }), RETRIEVAL);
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

  it('refuses a level-1 ability offered as a slotted card, and says why', () => {
    // The two ability pools are disjoint: a card available at level 1 is a
    // starting pick, so slotting it would guarantee something already held.
    const advice = parseAdvice(
      reply({ abilityCards: [pick(1, 'Frost Nova'), pick(11, 'Cone of Cold')] }),
      RETRIEVAL,
    );
    expect(advice.abilityCards.map((p) => p.card.spell)).toEqual([11]);
    const problem = advice.problems.find((p) => p.kind === 'wrong-availability');
    expect(problem?.message).toContain('available at level 1');
  });

  it('refuses an ability that is not level-1 as a starting pick', () => {
    const advice = parseAdvice(reply({ startingAbilities: [pick(11, 'Cone of Cold')] }), RETRIEVAL);
    expect(advice.startingAbilities).toEqual([]);
    const problem = advice.problems.find((p) => p.kind === 'wrong-availability');
    expect(problem?.message).toContain('not available at level 1');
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
          pick(5, 'Fire Blast'),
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

describe('parseAdvice and build-defining cards', () => {
  it('leaves a reply alone when it already picked them', () => {
    const advice = parseAdvice(reply(), requiring(101));
    expect(advice.problems).toEqual([]);
    expect(advice.talentCards[0]!.pinned).toBe(false);
  });

  it('pins one the model left out, at the front of its group', () => {
    const advice = parseAdvice(reply(), requiring(107));
    expect(advice.talentCards[0]!.card.name).toBe('Improved Blizzard');
    expect(advice.talentCards[0]!.pinned).toBe(true);
    expect(advice.talentCards).toHaveLength(6);
    expect(advice.problems.some((p) => p.kind === 'pinned-required')).toBe(true);
  });

  it('makes room from the tail, and says what it displaced', () => {
    const advice = parseAdvice(reply(), requiring(107));
    expect(advice.talentCards.map((p) => p.card.name)).toEqual([
      'Improved Blizzard',
      'Piercing Ice',
      'Shatter',
      'Frostbite',
      'Ice Shards',
      'Winters Chill',
    ]);
    // The model's own lowest-priority pick is the one that goes.
    const displaced = advice.problems.find((p) => p.message.includes('to make room'));
    expect(displaced?.message).toContain('Arctic Reach');
  });

  it('pins into the starting group when the card is level-1 available', () => {
    const advice = parseAdvice(reply(), requiring(6));
    expect(advice.startingAbilities[0]!.card.name).toBe('Arcane Missiles');
    expect(advice.startingAbilities).toHaveLength(4);
  });

  it('carries no invented reasoning for a pinned card', () => {
    const advice = parseAdvice(reply(), requiring(107));
    expect(advice.talentCards[0]!.why).toBe('');
  });

  it('reports the ones that do not fit rather than overflowing the slots', () => {
    const all: RetrievalResult = {
      ...RETRIEVAL,
      startingAbilities: STARTING.map((c) => candidate(c, true)),
    };
    const advice = parseAdvice(reply({ startingAbilities: [] }), all);
    expect(advice.startingAbilities).toHaveLength(4);
    const problem = advice.problems.find((p) => p.kind === 'over-subscribed');
    expect(problem?.message).toContain('Arcane Missiles');
  });

  it('does not report a short group that pinning then filled', () => {
    const advice = parseAdvice(reply({ talentCards: [pick(101, 'Piercing Ice')] }), requiring(107));
    expect(advice.talentCards).toHaveLength(2);
    // Still short at 2 of 6, so wrong-count stands -- but it counts the pin.
    const problem = advice.problems.find((p) => p.kind === 'wrong-count');
    expect(problem?.message).toContain('2 valid pick');
  });
});

/**
 * The watchlist: which random grants are worth having. Validated against a
 * wider pool than the loadout -- a level grant is not a prestige pick, so the
 * level-1 rule does not apply -- and a short list is never a problem.
 */
const WITH_UTILITY: RetrievalResult = {
  ...RETRIEVAL,
  utilityAbilities: [candidate(card(201, 'Evocation'))],
  utilityTalents: [candidate(card(202, 'Precision', 'talent'))],
};

describe('parseAdvice and the watchlist', () => {
  it('accepts entries from any candidate list, including the utility one', () => {
    const advice = parseAdvice(
      reply({
        watchAbilities: [pick(201, 'Evocation'), pick(5, 'Fire Blast')],
        watchTalents: [pick(202, 'Precision'), pick(107, 'Improved Blizzard')],
      }),
      WITH_UTILITY,
    );
    expect(advice.watchAbilities.map((p) => p.card.name)).toEqual(['Evocation', 'Fire Blast']);
    expect(advice.watchTalents.map((p) => p.card.name)).toEqual(['Precision', 'Improved Blizzard']);
    expect(advice.problems).toEqual([]);
  });

  it('mixes both ability pools, because a grant is not a prestige pick', () => {
    // Fire Blast is level-1 available and Cold Snap is not. Both can be rolled.
    const advice = parseAdvice(
      reply({ watchAbilities: [pick(5, 'Fire Blast'), pick(16, 'Cold Snap')] }),
      WITH_UTILITY,
    );
    // Cold Snap is in the loadout, so only Fire Blast survives -- but it is
    // rejected as a duplicate, not as a wrong-availability error.
    expect(advice.problems.some((p) => p.kind === 'wrong-availability')).toBe(false);
  });

  it('drops a watchlist entry that is already guaranteed by a slot', () => {
    // A card the loadout guarantees is not a lucky roll.
    const advice = parseAdvice(reply({ watchAbilities: [pick(11, 'Cone of Cold')] }), WITH_UTILITY);
    expect(advice.watchAbilities).toEqual([]);
    expect(advice.problems).toContainEqual({
      kind: 'duplicate',
      group: 'watchAbilities',
      message: 'Cone of Cold is already a slotted card; the later pick was dropped',
    });
  });

  it('drops a watchlist entry that duplicates a *pinned* build-defining card', () => {
    // Pinning can add a card the model never picked, so the watchlist has to
    // be resolved against the loadout as it finally stands.
    const advice = parseAdvice(
      reply({
        talentCards: [
          pick(101, 'Piercing Ice'),
          pick(102, 'Shatter'),
          pick(103, 'Frostbite'),
          pick(104, 'Ice Shards'),
          pick(105, 'Winters Chill'),
          pick(106, 'Arctic Reach'),
        ],
        watchTalents: [pick(107, 'Improved Blizzard')],
      }),
      { ...requiring(107), utilityTalents: WITH_UTILITY.utilityTalents },
    );
    expect(advice.talentCards.map((p) => p.card.name)).toContain('Improved Blizzard');
    expect(advice.watchTalents).toEqual([]);
  });

  it('lets a card displaced by pinning be a watchlist entry', () => {
    // It is no longer guaranteed by a slot, so hoping to roll it is legitimate.
    const advice = parseAdvice(reply({ watchTalents: [pick(106, 'Arctic Reach')] }), {
      ...requiring(107),
      utilityTalents: WITH_UTILITY.utilityTalents,
    });
    expect(advice.talentCards.map((p) => p.card.name)).not.toContain('Arctic Reach');
    expect(advice.watchTalents.map((p) => p.card.name)).toEqual(['Arctic Reach']);
  });

  it('rejects a talent offered as an ability grant', () => {
    const advice = parseAdvice(reply({ watchAbilities: [pick(202, 'Precision')] }), WITH_UTILITY);
    expect(advice.watchAbilities).toEqual([]);
    expect(advice.problems).toContainEqual({
      kind: 'wrong-family',
      group: 'watchAbilities',
      message: 'Precision (202) is a talent and cannot be granted as an ability',
    });
  });

  it('still drops a spell that was never a candidate', () => {
    // The anti-confabulation contract is the same here as for the loadout.
    const advice = parseAdvice(reply({ watchAbilities: [pick(9999, 'Pyroblast')] }), WITH_UTILITY);
    expect(advice.watchAbilities).toEqual([]);
    expect(advice.problems.some((p) => p.kind === 'unknown-spell')).toBe(true);
  });

  it('does not report a short watchlist', () => {
    // The cap is this module's number, not a game rule. Eight entries where
    // twelve were allowed is judgement, not a defect.
    const advice = parseAdvice(reply({ watchAbilities: [pick(201, 'Evocation')] }), WITH_UTILITY);
    expect(advice.problems.filter((p) => p.group === 'watchAbilities')).toEqual([]);
  });

  it('is empty when the reply omits the lists entirely', () => {
    const advice = parseAdvice(reply(), WITH_UTILITY);
    expect(advice.watchAbilities).toEqual([]);
    expect(advice.watchTalents).toEqual([]);
    expect(advice.problems).toEqual([]);
  });
});

const PATHS = [
  {
    spell: 84864,
    name: 'Path of Strength',
    description: 'Grants you bonus Strength.',
    icon: null,
  },
  {
    spell: 84866,
    name: 'Path of Intelligence',
    description: 'Grants you bonus Spell Power.',
    icon: null,
  },
];

describe('parseAdvice — the Path', () => {
  it('resolves a Path from the five offered', () => {
    const advice = parseAdvice(
      reply({ path: { spell: 84866, name: 'Path of Intelligence', why: 'the loadout is Frost.' } }),
      RETRIEVAL,
      PATHS,
    );
    expect(advice.path?.path.name).toBe('Path of Intelligence');
    expect(advice.path?.why).toBe('the loadout is Frost.');
    expect(advice.problems).toEqual([]);
  });

  it('drops a Path that is not one of the five', () => {
    // The closed set is the whole check: there is no shortlist to be off, so an
    // unrecognised Path is invention exactly like an unrecognised card.
    const advice = parseAdvice(
      reply({ path: { spell: 12345, name: 'Path of Shadow', why: 'made up.' } }),
      RETRIEVAL,
      PATHS,
    );
    expect(advice.path).toBeNull();
    expect(advice.problems).toContainEqual(
      expect.objectContaining({ kind: 'unknown-spell', group: 'path' }),
    );
  });

  it('drops a Path whose name disagrees with its id', () => {
    const advice = parseAdvice(
      reply({ path: { spell: 84864, name: 'Path of Intelligence', why: '' } }),
      RETRIEVAL,
      PATHS,
    );
    expect(advice.path).toBeNull();
    expect(advice.problems).toContainEqual(
      expect.objectContaining({ kind: 'name-mismatch', group: 'path' }),
    );
  });

  it('accepts an exact name with no id, because five names cannot collide', () => {
    const advice = parseAdvice(
      reply({ path: { name: 'path of strength', why: 'melee.' } }),
      RETRIEVAL,
      PATHS,
    );
    expect(advice.path?.path.spell).toBe(84864);
    expect(advice.problems).toEqual([]);
  });

  it('reports a reply that names no Path', () => {
    // Unlike a short watchlist, silence here is a question left unanswered: the
    // player runs a Path whether or not the model named one.
    const advice = parseAdvice(reply(), RETRIEVAL, PATHS);
    expect(advice.path).toBeNull();
    expect(advice.problems).toContainEqual(
      expect.objectContaining({ group: 'path', message: 'the model recommended no Path' }),
    );
  });

  it('rejects a list of Paths, since exactly one is run', () => {
    const advice = parseAdvice(
      reply({ path: [{ spell: 84864, name: 'Path of Strength' }] }),
      RETRIEVAL,
      PATHS,
    );
    expect(advice.path).toBeNull();
    expect(advice.problems).toContainEqual(
      expect.objectContaining({ kind: 'malformed-pick', group: 'path' }),
    );
  });

  it('asks for nothing when no Paths were offered', () => {
    // The prompt and the validator have to agree: a prompt that offered no Path
    // must not produce a rejection for the model not naming one.
    const advice = parseAdvice(reply(), RETRIEVAL);
    expect(advice.path).toBeNull();
    expect(advice.problems).toEqual([]);
  });
});

/**
 * The two rules that can make a pick *wrong* rather than merely suboptimal, and
 * the only ones in this module derived from the client's own data rather than
 * from the mode's slot rules.
 */
describe('prerequisites and redundancy', () => {
  const catForm = { ...card(20, 'Cat Form'), grantsForm: 'Cat Form' };
  const shred = { ...card(21, 'Shred'), requiresForms: ['Cat Form'] };
  const rake = { ...card(22, 'Rake'), requiresForms: ['Cat Form'] };
  const maul = { ...card(23, 'Maul'), sharesModifiersWith: 'Storm Maul' };
  const stormMaul = card(24, 'Storm Maul');

  const FERAL: RetrievalResult = {
    ...RETRIEVAL,
    abilities: [catForm, shred, rake, maul, stormMaul, ...ABILITIES].map((c) => candidate(c)),
  };

  const feralReply = (abilityCards: { spell: number; name: string; why: string }[]) =>
    reply({ abilityCards });

  it('drops a form-gated card when nothing in the loadout grants the form', () => {
    const advice = parseAdvice(
      feralReply([pick(21, 'Shred'), pick(11, 'Cone of Cold')]),
      FERAL,
    );
    expect(advice.abilityCards.map((p) => p.card.name)).toEqual(['Cone of Cold']);
    expect(advice.problems).toContainEqual(
      expect.objectContaining({ kind: 'unmet-form', group: 'abilityCards' }),
    );
  });

  it('keeps it when the loadout also slots the granting card', () => {
    const advice = parseAdvice(
      feralReply([pick(20, 'Cat Form'), pick(21, 'Shred'), pick(22, 'Rake')]),
      FERAL,
    );
    expect(advice.abilityCards.map((p) => p.card.name)).toEqual(['Cat Form', 'Shred', 'Rake']);
    expect(advice.problems.filter((p) => p.kind === 'unmet-form')).toEqual([]);
  });

  it('satisfies the gate from another group, since a form is a loadout-wide fact', () => {
    const starting = { ...card(25, 'Cat Form', 'starting'), grantsForm: 'Cat Form' };
    const retrieval: RetrievalResult = {
      ...FERAL,
      startingAbilities: [starting, ...STARTING].map((c) => candidate(c)),
    };
    const advice = parseAdvice(
      reply({
        startingAbilities: [pick(25, 'Cat Form')],
        abilityCards: [pick(21, 'Shred')],
      }),
      retrieval,
    );
    expect(advice.abilityCards.map((p) => p.card.name)).toEqual(['Shred']);
  });

  it('drops the later of two cards that share modifiers', () => {
    const advice = parseAdvice(
      feralReply([pick(24, 'Storm Maul'), pick(23, 'Maul'), pick(11, 'Cone of Cold')]),
      FERAL,
    );
    expect(advice.abilityCards.map((p) => p.card.name)).toEqual(['Storm Maul', 'Cone of Cold']);
    expect(advice.problems).toContainEqual(
      expect.objectContaining({ kind: 'redundant-variant', group: 'abilityCards' }),
    );
  });

  it('never drops a build-defining card for a model pick', () => {
    // The player decided the build is about Maul; the model's Storm Maul yields.
    const mark = (cs: readonly Candidate[]) =>
      cs.map((c) => (c.card.spell === 23 ? candidate(c.card, true) : c));
    const advice = parseAdvice(
      feralReply([pick(24, 'Storm Maul'), pick(11, 'Cone of Cold')]),
      { ...FERAL, abilities: mark(FERAL.abilities) },
    );
    const names = advice.abilityCards.map((p) => p.card.name);
    expect(names).toContain('Maul');
    expect(names).not.toContain('Storm Maul');
  });

  it('reports the short count after the drops, not before', () => {
    // A count taken before the constraint pass would call the group full while
    // it was about to lose a card.
    const advice = parseAdvice(feralReply([pick(21, 'Shred')]), FERAL);
    expect(advice.abilityCards).toHaveLength(0);
    expect(advice.problems).toContainEqual(
      expect.objectContaining({
        kind: 'wrong-count',
        group: 'abilityCards',
        message: '0 valid pick(s) for 6 slot(s)',
      }),
    );
  });
});
