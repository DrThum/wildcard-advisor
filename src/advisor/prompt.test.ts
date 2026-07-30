import { describe, expect, it } from 'vitest';
import type { CatalogCard } from '../data/catalog-data.ts';
import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import {
  THEME_ABILITIES_MAX,
  THEME_ABILITIES_MIN,
  buildPrompt,
  describeForPrompt,
} from './prompt.ts';
import { NO_THEME } from '../retrieval/theme.ts';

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
    requiresForms: [],
    grantsForm: null,
    requiresEquip: null,
    sharesModifiersWith: null,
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
    themes: [],
    utilities: [],
    onTheme: 0,
    required: false,
    gapFiller: false,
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

const evocation = card({
  spell: 12051,
  name: 'Evocation',
  description: 'Restores 60% of your total mana.',
});

const piercingIce = card({
  spell: 11151,
  name: 'Piercing Ice',
  families: ['TALENT'],
  description: 'Increases the damage done by your Frost spells by $s1%.',
});

const retrieval: RetrievalResult = {
  terms: ['frost'],
  theme: NO_THEME,
  startingAbilities: [candidate({ card: fireBlast })],
  abilities: [candidate({ card: frostNova, matchedTags: ['Ability School: Frost'] })],
  talents: [candidate({ card: piercingIce })],
  utilityAbilities: [],
  utilityTalents: [],
};

/** The same shortlist with Piercing Ice marked build-defining. */
const withRequired: RetrievalResult = {
  ...retrieval,
  talents: [candidate({ card: piercingIce, required: true })],
  utilityAbilities: [],
  utilityTalents: [],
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

  it('drops the client colour codes but keeps the words they highlight', () => {
    // 568 cards carry these. Left in, they reach the player's screen literally.
    expect(describeForPrompt('Grants bonus |cFFFFFFFFSpell Power|r and Intellect.')).toBe(
      'Grants bonus Spell Power and Intellect.',
    );
  });

  it('drops markers whose whole payload is a spell id', () => {
    expect(describeForPrompt('@req:300036@ Increases your hit chance.')).toBe(
      'Increases your hit chance.',
    );
    expect(describeForPrompt('Grants Strength. @s:986203:0@ @s:986202:0@')).toBe(
      'Grants Strength.',
    );
  });

  it('leaves a marker alone when its payload is prose, not an id', () => {
    // `@wflocation:` carries a readable label. Stripping by marker name rather
    // than by payload shape would delete text the player wants.
    expect(describeForPrompt('Accumulate sweat. @wflocation:If it Troll Sweats')).toContain(
      'If it Troll Sweats',
    );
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
        retrieval: {
          terms: [],
          theme: NO_THEME,
          startingAbilities: [],
          abilities: [],
          talents: [],
          utilityAbilities: [],
          utilityTalents: [],
        },
      }),
    );
    expect(text).toContain('(none)');
  });
});

describe('the prompt and build coherence', () => {
  const themed = (theme: RetrievalResult['theme']): RetrievalResult => ({
    ...retrieval,
    theme,
    talents: [candidate({ card: piercingIce, themes: ['frost'], onTheme: 1 })],
    utilityAbilities: [],
    utilityTalents: [],
  });

  const user = (r: RetrievalResult) => buildPrompt({ idea: 'frost', retrieval: r })[1]!.content;

  it('asks for one axis and says the loadout must serve it', () => {
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toMatch(/commit to one axis/i);
    // The tank case is the one the player named specifically: pick one
    // mitigation stat rather than spreading across all of them.
    expect(system).toMatch(/armor.*dodge.*block/is);
  });

  it('budgets only part of the ability picks for the axis itself', () => {
    // The failure this exists to stop: ten picks of the same axis, and a build
    // with no way to stay alive, keep a resource up or reach the target.
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toContain(
      `${String(THEME_ABILITIES_MIN)} to ${String(THEME_ABILITIES_MAX)} of the ten`,
    );
    expect(system).toMatch(/the rest fill the gaps/i);
  });

  it('sends the gap-fillers to the ability lists, not the watchlist-only utility list', () => {
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toMatch(/do not take them from the\s+UTILITY list/i);
  });

  it('gives talents no such budget and asks for as many on-axis as the list allows', () => {
    // A talent modifies abilities the character holds, so the argument for
    // breadth in the ability picks is an argument against it here.
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toMatch(/as many of the 6 on the axis as the list allows/i);
  });

  it('marks a gap filler on its line and explains what the marker means', () => {
    // Retrieval appends these because the query could never have retrieved
    // them; the model has to know they are here for coverage, not for fit.
    const withFiller: RetrievalResult = {
      ...retrieval,
      abilities: [
        candidate({ card: frostNova }),
        candidate({ card: evocation, gapFiller: true, utilities: ['resource'] }),
      ],
    };
    const text = userText(buildPrompt({ idea: 'frost', retrieval: withFiller }));
    expect(text).toMatch(/\[12051\] Evocation \| gap filler/);
    expect(text).toMatch(/did not match the request/i);
  });

  it('says nothing about gap fillers when there are none', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval }));
    expect(text).not.toMatch(/gap filler/i);
  });

  it('tells the model that sharing a theme is not an interaction', () => {
    // The same line the co-pick data gets, for the same reason: classification
    // is not evidence that the server implements a synergy.
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toMatch(/not an interaction/i);
  });

  it('warns that an unlabelled card is not an off-theme card', () => {
    const system = buildPrompt({ idea: 'frost', retrieval })[0]!.content;
    expect(system).toMatch(/NOT off-theme/i);
  });

  it("names a card's axes on its candidate line", () => {
    expect(user(themed({ themes: ['frost'], source: 'idea' }))).toContain('theme: Frost');
  });

  it('shows both axes of a hybrid strike, which is what bridges two builds', () => {
    const hybrid: RetrievalResult = {
      ...retrieval,
      talents: [candidate({ card: piercingIce, themes: ['physical', 'frost'] })],
      utilityAbilities: [],
      utilityTalents: [],
    };
    expect(user(hybrid)).toContain('theme: Physical + Frost');
  });

  it('states a player-named axis as the player’s own', () => {
    const text = user(themed({ themes: ['frost'], source: 'idea' }));
    expect(text).toMatch(/player's own words name this axis: Frost/i);
  });

  it('states a hybrid as a hybrid, not as one axis to choose between', () => {
    const text = user(themed({ themes: ['fire', 'frost'], source: 'idea' }));
    expect(text).toContain('Fire and Frost');
    expect(text).toMatch(/serve both/i);
  });

  it('attributes an axis taken from the build-defining cards to those cards', () => {
    const text = user(themed({ themes: ['frost'], source: 'required' }));
    expect(text).toMatch(/build-defining cards sit on: Frost/i);
  });

  it('presents an inferred axis as the tool’s own choice, to be disclosed', () => {
    // The one case where the axis is a guess. The player must not be told it
    // was their idea.
    const text = user(themed({ themes: ['frost'], source: 'inferred' }));
    expect(text).toMatch(/player named no axis/i);
    expect(text).toMatch(/chose it for them/i);
  });

  it('asks the model to choose an axis itself when nothing established one', () => {
    const text = user(themed(NO_THEME));
    expect(text).toMatch(/no single axis is evident/i);
    expect(text).toMatch(/choose one/i);
  });

  it('says nothing about a theme on a card that carries none', () => {
    expect(user(retrieval)).not.toContain('theme:');
  });
});

/**
 * The watchlist, and the utility candidates that feed it. A different kind of
 * claim from the loadout: level grants are dice the player cannot choose,
 * reroll or decline, so this is a reading list and the prompt has to say so.
 */
describe('the prompt and the watchlist', () => {
  const evocation = card({
    spell: 12051,
    name: 'Evocation',
    description: 'Restores 60% of your total mana.',
    tags: ['Power Type: Mana Regeneration'],
  });
  const precision = card({
    spell: 29438,
    name: 'Precision',
    families: ['TALENT'],
    description: 'Increases your chance to hit with all spells and attacks by $s1%.',
  });

  const withUtility: RetrievalResult = {
    ...retrieval,
    utilityAbilities: [candidate({ card: evocation, score: 0, utilities: ['resource'] })],
    utilityTalents: [candidate({ card: precision, score: 0, utilities: ['accuracy'] })],
  };

  const system = () => buildPrompt({ idea: 'frost', retrieval: withUtility })[0]!.content;
  const user = () => userText(buildPrompt({ idea: 'frost', retrieval: withUtility }));

  it('says a grant cannot be chosen, so the watchlist is not a plan', () => {
    // The failure this prevents: "take this at level 24" is advice about
    // something the game never offers a decision on.
    expect(system()).toMatch(/cannot choose, reroll or decline/i);
    expect(system()).toMatch(/not a plan/i);
  });

  it('asks for the two watchlist fields in the JSON shape', () => {
    expect(system()).toContain('"watchAbilities"');
    expect(system()).toContain('"watchTalents"');
  });

  it('states the caps as caps rather than as targets', () => {
    expect(system()).toMatch(/a cap, not a target/i);
  });

  it('forbids repeating a loadout pick as a lucky roll', () => {
    expect(system()).toMatch(/do not repeat anything you put in the loadout/i);
  });

  it('requires a utility pick to be justified by a need the build has', () => {
    // An unconditional "take mana regeneration" is noise for a rage build.
    expect(system()).toMatch(/only if this loadout\s+actually has that need/i);
  });

  it('lists the utility candidates in their own section, marked watchlist-only', () => {
    const text = user();
    const heading = text.indexOf('Candidate UTILITY cards');
    expect(heading).toBeGreaterThan(text.indexOf('Candidate TALENT cards'));
    expect(text).toMatch(/WATCHLIST only/);
    expect(text.indexOf('[12051] Evocation')).toBeGreaterThan(heading);
    expect(text.indexOf('[29438] Precision')).toBeGreaterThan(heading);
  });

  it('explains what each need means, so the model can check it against the loadout', () => {
    // The label alone cannot support the judgement; the sentence can.
    expect(user()).toContain('Resource sustain: the build runs out of mana, energy or rage');
    expect(user()).toContain('Accuracy: the build depends on attacks and spells actually landing');
  });

  it('names only the needs actually present in the candidate lists', () => {
    expect(user()).not.toContain('Mobility:');
  });

  it('marks the needs a candidate covers on its own line', () => {
    expect(user()).toContain('covers: Resource sustain');
  });

  it('omits the section entirely when there are no utility candidates', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval }));
    expect(text).not.toContain('Candidate UTILITY cards');
  });
});

describe('buildPrompt — the Paths', () => {
  const paths = [
    {
      spell: 84864,
      name: 'Path of Strength',
      description:
        'Path of Strength focuses on dealing heavy hits and armor piercing attacks. ' +
        '@ext:Grants you bonus Strength, and each point of Strength also increases your ' +
        'Attack Power and Parry.:ext@',
      icon: 'Spell_Holy_SealOfWrath',
    },
    {
      spell: 129243,
      name: 'Path of Duality',
      description: 'Path of Duality is the hybrid path.',
      icon: null,
    },
  ];

  it('offers all of them, with ids, so the pick is checkable', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval, paths }));
    expect(text).toContain('[84864] Path of Strength');
    expect(text).toContain('[129243] Path of Duality');
  });

  it('keeps a Path description whole', () => {
    // The stat grants are in the back half of the text, which is exactly where
    // the per-candidate 240-character cut would land — and they are the reason
    // to choose one Path over another.
    const text = userText(buildPrompt({ idea: 'frost', retrieval, paths }));
    expect(text).toContain('each point of Strength also increases your Attack Power and Parry.');
  });

  it('places the Paths after every card list, since the Path follows from the picks', () => {
    const text = userText(buildPrompt({ idea: 'frost', retrieval, paths }));
    expect(text.indexOf('The five PATHS')).toBeGreaterThan(text.indexOf('Candidate TALENT cards'));
  });

  it('says a Path is free to change, and never that it is a commitment', () => {
    const system = buildPrompt({ idea: 'frost', retrieval, paths })[0]!.content;
    expect(system).toMatch(/switch Path at any\s+time/);
    expect(system).toMatch(/switching costs nothing/i);
    expect(system).toContain('Never write it as locked in');
  });

  it('says a Path costs none of the sixteen picks', () => {
    const system = buildPrompt({ idea: 'frost', retrieval, paths })[0]!.content;
    expect(system).toContain('A Path is not a card');
  });

  it('asks for no Path at all when none were supplied', () => {
    // The prompt and the validator have to agree about whether a Path was on
    // offer, or the validator reports a rejection for an unasked question.
    const messages = buildPrompt({ idea: 'frost', retrieval });
    expect(messages[0]!.content).not.toContain('PATH');
    expect(messages[0]!.content).not.toContain('"path"');
    expect(userText(messages)).not.toContain('PATHS');
  });
});

describe('buildPrompt — prerequisites and variants', () => {
  const shred = card({
    spell: 5221,
    name: 'Shred',
    description: 'Shred the target.',
    requiresForms: ['Cat Form'],
  });
  const catForm = card({ spell: 768, name: 'Cat Form', grantsForm: 'Cat Form' });
  const thrust = card({
    spell: 274269,
    name: 'Thrust',
    description: 'An instant strike.',
    requiresEquip: { itemClass: 'weapon', subclasses: ['Polearms'], twoHandedOnly: true },
    sharesModifiersWith: 'Sinister Strike',
  });

  const gated: RetrievalResult = {
    ...retrieval,
    abilities: [shred, catForm, thrust].map((c) => candidate({ card: c })),
  };

  it('marks a form requirement on the candidate line', () => {
    const text = userText(buildPrompt({ idea: 'feral', retrieval: gated }));
    expect(text).toContain('[5221] Shred | REQUIRES Cat Form');
    expect(text).toContain('[768] Cat Form | grants Cat Form');
  });

  it('marks a weapon requirement, and says when it rules out dual wielding', () => {
    const text = userText(buildPrompt({ idea: 'feral', retrieval: gated }));
    expect(text).toContain('REQUIRES Polearms (two-handed, so no dual wielding)');
  });

  it('names the parent a variant shares its modifiers with', () => {
    const text = userText(buildPrompt({ idea: 'feral', retrieval: gated }));
    expect(text).toContain('variant of Sinister Strike');
  });

  it('states all three as hard rules rather than preferences', () => {
    const system = buildPrompt({ idea: 'feral', retrieval: gated })[0]!.content;
    expect(system).toContain('Prerequisites');
    // The form rule has to say what to do about it, not just that it exists.
    expect(system).toMatch(/must ALSO contain a card that grants the form/);
    expect(system).toMatch(/AT MOST ONE card from such a family/);
    expect(system).toMatch(/dual wields/);
  });
});
