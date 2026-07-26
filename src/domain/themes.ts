/**
 * Themes — the axes a coherent loadout is built along.
 *
 * A loadout of sixteen individually good cards is not a build. What makes it
 * one is that the picks reinforce each other: frost abilities under frost
 * talents, bleeds under talents that amplify bleeds, a tank that commits to
 * *one* mitigation stat instead of spreading across armor, dodge and block.
 * Retrieval ranks cards one at a time and cannot see that, so coherence needs a
 * per-card label the ranking and the prompt can both read.
 *
 * ## Why this is not just the `Ability School:` tag
 *
 * Because the tag is almost entirely absent where it matters most. Ascension's
 * `SpellTags` index carries `Ability School:` for 614 of 1,311 ability cards but
 * for **11 of 1,750 talents** -- and the whole point of this module is matching
 * talents to abilities. So tags are used where they exist, because they are
 * Ascension's own classification and outrank anything inferred, and prose
 * patterns fill in behind them. 666 of the 1,750 talents name a school or a
 * mitigation stat in their text.
 *
 * ## A card can carry several themes, and that is the interesting case
 *
 * Ascension ships custom hybrid melee schools -- `Firestrike`, `Froststrike`,
 * `Shadowstrike`, `Holystrike`, `Spellstrike`, `Stormstrike` -- and its own tags
 * label those spells with **both** `Physical` and the element (Spellstrike is
 * tagged Arcane, Stormstrike Nature, confirmed against the catalog). Those cards
 * are precisely the bridge between a melee build and a school build, so themes
 * are a set per card, never a single label.
 *
 * ## Mitigation needs polarity, schools do not
 *
 * "Increases your dodge chance" and "can no longer be dodged" share a word and
 * mean opposite things; so do "increases armor" and "armor-piercing" /
 * "sunder the target's armor". A bare keyword scan labels a rogue's armor-shred
 * talent as a tank card. Schools have no such problem -- a spell that reduces
 * Fire resistance is still a Fire-themed card -- so only the mitigation themes
 * carry `unless` patterns, and they are required to match a positive pattern
 * *and* no negative one.
 *
 * ## What a theme is not
 *
 * It is not a claim that two cards mechanically interact. `Ability School:
 * Frost` on both a bolt and a talent says they share a school, which is
 * Ascension's own statement; it does not say the talent buffs that bolt. The
 * prompt is written to keep that distinction, exactly as it does for co-picks.
 */

/**
 * What kind of axis a theme is.
 *
 * The grouping is load-bearing for advice, not decoration: a build may
 * reasonably span two schools ("frostfire"), but a tank spreading across two
 * mitigation stats is the failure this module exists to prevent -- so consumers
 * that need to enforce "pick one" can do it per group.
 */
export type ThemeGroup = 'school' | 'damage' | 'mitigation';

export type ThemeId =
  // Ascension's seven `Ability School:` values, verbatim.
  | 'physical'
  | 'fire'
  | 'frost'
  | 'arcane'
  | 'nature'
  | 'shadow'
  | 'holy'
  // Over-time damage styles that cut across schools.
  | 'bleed'
  | 'poison'
  // Mitigation stats. Separate themes on purpose: "build around one" is the
  // advice, and one merged `mitigation` theme could not express it.
  | 'armor'
  | 'dodge'
  | 'parry'
  | 'block'
  | 'absorb';

interface ThemeRule {
  readonly id: ThemeId;
  readonly label: string;
  readonly group: ThemeGroup;
  /**
   * Ascension tag labels that state this theme outright. Checked first and
   * trusted absolutely -- it is the server's own classification.
   */
  readonly tags: readonly string[];
  /**
   * Words in the player's own idea that name this theme, in plain English.
   *
   * Matching them against a query is retrieval's job, not the domain's: the
   * words have to go through the same stemmer as the BM25 index or the
   * shortlist and the theme would disagree about what the player said, and that
   * stemmer lives in `retrieval/text.ts`. Storing them pre-stemmed here instead
   * was tried and is a trap -- `lightning` stems to `lightn`, so a natural
   * spelling would sit in this list matching nothing.
   *
   * Deliberately more generous than `prose`: reading what a player meant is a
   * different job from labelling a card.
   *
   * Class names are not aliases. "Frost mage" reaches the frost theme through
   * `frost`; routing it through `mage` as well would make the theme axis a
   * back door for the class gating the rest of this codebase refuses -- and a
   * "paladin build" is as often Protection as Holy.
   */
  readonly aliases: readonly string[];
  /** Card name/description patterns, used only where no tag settled it. */
  readonly prose: readonly RegExp[];
  /**
   * Patterns that disqualify a prose match. See the polarity note above.
   *
   * One hit anywhere in the card's text vetoes the theme for that card. That is
   * blunt -- a long tooltip that both stacks armor and shreds the target's loses
   * the label -- but the alternative is deciding which of several matches
   * "wins", and at this pool size the blunt rule costs a handful of labels while
   * the permissive one would mislabel a whole family.
   */
  readonly unless?: readonly RegExp[];
}

/**
 * The theme vocabulary.
 *
 * Chosen with the player: the seven schools, bleed/DoT, poison/disease, and the
 * mitigation stats kept apart. Weapon-style axes (main-hand, ranged, combo
 * points) were considered and left out -- they describe how a card is delivered
 * rather than what a build is about.
 */
const THEMES: readonly ThemeRule[] = [
  {
    id: 'physical',
    label: 'Physical',
    group: 'school',
    tags: ['Ability School: Physical'],
    aliases: ['physical', 'melee', 'weapon', 'martial'],
    // "weapon damage" is the near-universal phrasing for a physical strike, and
    // the hybrid strikes carry it too -- which is correct, they are half
    // physical.
    prose: [/\bphysical damage\b/, /\bweapon damage\b/, /\w+strike damage\b/],
  },
  {
    id: 'fire',
    label: 'Fire',
    group: 'school',
    tags: ['Ability School: Fire'],
    aliases: ['fire', 'flame', 'burn', 'pyro', 'ignite', 'immolate', 'incinerate'],
    prose: [
      /\bfire\b/,
      /\bflame/,
      /\bfirestrike\b/,
      /\bshadowflame\b/,
      /\bfrostfire\b/,
      /\bburning\b/,
    ],
  },
  {
    id: 'frost',
    label: 'Frost',
    group: 'school',
    tags: ['Ability School: Frost'],
    aliases: ['frost', 'ice', 'icy', 'freeze', 'frozen', 'chill', 'cold'],
    prose: [
      /\bfrost\b/,
      /\bfroststrike\b/,
      /\bfrostfire\b/,
      /\bfrozen\b/,
      /\bchill(ed|s)?\b/,
      /\bice\b/,
      /\bicy\b/,
    ],
  },
  {
    id: 'arcane',
    label: 'Arcane',
    group: 'school',
    tags: ['Ability School: Arcane'],
    aliases: ['arcane', 'spellstrike', 'aether'],
    prose: [/\barcane\b/, /\bspellstrike\b/],
  },
  {
    id: 'nature',
    label: 'Nature',
    group: 'school',
    tags: ['Ability School: Nature'],
    aliases: ['nature', 'lightning', 'storm', 'thunder'],
    prose: [/\bnature damage\b/, /\bstormstrike\b/, /\blightning\b/],
  },
  {
    id: 'shadow',
    label: 'Shadow',
    group: 'school',
    tags: ['Ability School: Shadow'],
    aliases: ['shadow', 'void', 'dark', 'shadowstrike', 'dusk', 'necrotic'],
    prose: [/\bshadow\b/, /\bshadowstrike\b/, /\bshadowflame\b/, /\bvoid\b/],
  },
  {
    id: 'holy',
    label: 'Holy',
    group: 'school',
    tags: ['Ability School: Holy'],
    aliases: ['holy', 'divine', 'righteous', 'consecration'],
    // Not `\blight\b`: it collides with "lightning" fragments and with plain
    // adjectival use ("Light Maul"), and Holy is well enough served without it.
    prose: [/\bholy\b/, /\bholystrike\b/, /\bconsecrat/, /\bdivine\b/],
  },
  {
    id: 'bleed',
    label: 'Bleed & damage over time',
    group: 'damage',
    tags: ['Ability Type: Bleed', 'Ability Type: Damage Over Time (DoT)'],
    aliases: ['bleed', 'bleeding', 'hemorrhage', 'rend', 'attrition'],
    prose: [/\bbleed/, /\bdamage over time\b/, /\brupture\b/, /\blacerate\b/],
  },
  {
    id: 'poison',
    label: 'Poison & disease',
    group: 'damage',
    tags: ['Ability Type: Poison', 'Ability Type: Disease'],
    aliases: ['poison', 'venom', 'toxic', 'disease', 'plague'],
    prose: [/\bpoison/, /\bvenom/, /\bdisease/, /\bplague\b/],
    // Cleanses and resistances name the same words from the opposite side:
    // "Reduces the duration of Curse, Disease and Poison effects" is a talent
    // for surviving them, not for building around them.
    unless: [
      /\b(cure|abolish|cleanse|dispel|remov)\w*[^.]{0,20}\b(disease|poison)/,
      /\bduration of[^.]{0,40}\b(disease|poison)/,
      /\bresistance[^.]{0,20}\b(disease|poison)/,
    ],
  },
  {
    id: 'armor',
    label: 'Armor',
    group: 'mitigation',
    tags: [],
    aliases: ['armor', 'armour', 'plate'],
    prose: [
      /\bincreas\w*[^.]{0,40}\barmor\b/,
      /\barmor\b[^.]{0,30}\b(increas|bonus)/,
      /\barmor (rating|value|contribution)\b/,
    ],
    // The armor-shred family: same word, opposite build.
    // The armor-shred family: the same word, the opposite build. Armor
    // *penetration* is the trap -- "increases your armor penetration" satisfies
    // the positive pattern word for word while meaning you ignore armor rather
    // than stack it.
    unless: [
      /\barmor penetration\b/,
      /armor[- ]piercing/,
      /\bsunder/,
      /\bexpose armor\b/,
      /\bignor\w*[^.]{0,30}\barmor\b/,
      /\breduc\w*[^.]{0,30}\barmor\b/,
    ],
  },
  {
    id: 'dodge',
    label: 'Dodge',
    group: 'mitigation',
    tags: [],
    aliases: ['dodge', 'evasion', 'avoidance'],
    prose: [/\bdodge (chance|rating)\b/, /\bchance to dodge\b/, /\bwhen you\b[^.]{0,30}\bdodge\b/],
    unless: [/\bdodged\b/, /\bdodges\b/],
  },
  {
    id: 'parry',
    label: 'Parry',
    group: 'mitigation',
    tags: [],
    aliases: ['parry', 'riposte'],
    prose: [/\bparry (chance|rating)\b/, /\bchance to parry\b/, /\bwhen you\b[^.]{0,30}\bparry\b/],
    unless: [/\bparried\b/, /\bparrying\b/],
  },
  {
    id: 'block',
    label: 'Block',
    group: 'mitigation',
    tags: [],
    aliases: ['block', 'shield'],
    prose: [
      /\bblock (chance|value|rating|amount)\b/,
      /\bchance to block\b/,
      /\bwhen you\b[^.]{0,30}\bblock\b/,
    ],
    unless: [/\bblocked\b/],
  },
  {
    id: 'absorb',
    label: 'Absorb',
    group: 'mitigation',
    tags: ['Ability Type: Absorb'],
    aliases: ['absorb', 'shielding', 'barrier'],
    prose: [/\babsorb\w*\b[^.]{0,40}\bdamage\b/, /\bdamage\b[^.]{0,20}\babsorb/],
  },
];

/** Every theme, in a stable order suitable for display. */
export const ALL_THEMES: readonly { id: ThemeId; label: string; group: ThemeGroup }[] = THEMES.map(
  ({ id, label, group }) => ({ id, label, group }),
);

const BY_ID = new Map(ALL_THEMES.map((t) => [t.id, t]));

export function themeLabel(id: ThemeId): string {
  return BY_ID.get(id)?.label ?? id;
}

export function themeGroup(id: ThemeId): ThemeGroup | undefined {
  return BY_ID.get(id)?.group;
}

/** The fields theme detection reads. `CatalogCard` satisfies it. */
export interface ThemedCard {
  readonly name: string;
  readonly description: string;
  readonly tags: readonly string[];
}

/**
 * Normalises card text for the prose patterns.
 *
 * The client's substitution syntax is stripped rather than left in place
 * because `${$939100d}`-style blocks glue words together and would let a
 * pattern span text the player never sees. Name and description are joined so
 * that `Frost Armor` is an armor card on the strength of its name alone -- for
 * many buffs the name is the only place the theme is stated.
 */
function cardText(card: ThemedCard): string {
  return `${card.name}. ${card.description}`
    .replace(/\$\{[^}]*\}/g, ' ')
    .replace(/\$<[^>]*>/g, ' ')
    .replace(/\$\?[^[]*(\[[^\]]*\])+/g, ' ')
    .replace(/\$[\w/;:*+-]*/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

/**
 * The themes a card carries, tag evidence first.
 *
 * A tag match is conclusive and skips the prose patterns entirely: Ascension
 * saying a spell is `Ability School: Frost` settles the question better than any
 * regex over its tooltip. Prose only speaks where the tags are silent, which is
 * the talent pool almost in its entirety.
 *
 * Returns themes in the vocabulary's own order, so two cards with the same
 * themes always render them identically.
 */
export function cardThemes(card: ThemedCard): ThemeId[] {
  return themeEvidence(card).map((e) => e.id);
}

export interface ThemeEvidence {
  readonly id: ThemeId;
  /** `tag` is Ascension's own classification; `prose` is read off the tooltip. */
  readonly via: 'tag' | 'prose';
  /** The tag label, or the matched span of the card's text. */
  readonly evidence: string;
}

/**
 * `cardThemes` with its reasoning attached.
 *
 * Exists because the prose patterns are the one part of this module that can be
 * wrong in a way nothing else notices -- a bad pattern quietly labels a hundred
 * cards and the only symptom is a slightly worse loadout. Being able to ask
 * "why is this card Armor?" and get the matched span back is what makes the
 * vocabulary auditable against the real catalog, and it is how the
 * armor-penetration and disease-cleanse false positives were found.
 */
export function themeEvidence(card: ThemedCard): ThemeEvidence[] {
  const tags = new Set(card.tags);
  let text: string | undefined;
  const found: ThemeEvidence[] = [];

  for (const theme of THEMES) {
    const tag = theme.tags.find((t) => tags.has(t));
    if (tag !== undefined) {
      found.push({ id: theme.id, via: 'tag', evidence: tag });
      continue;
    }
    if (theme.prose.length === 0) continue;
    const prose = (text ??= cardText(card));
    const hit = theme.prose.map((p) => p.exec(prose)).find((m) => m !== null);
    if (!hit) continue;
    if (theme.unless?.some((p) => p.test(prose))) continue;
    found.push({ id: theme.id, via: 'prose', evidence: hit[0] });
  }

  return found;
}

/**
 * The words that name each theme, for a caller that can tokenise a query the
 * same way the index was tokenised. See `aliases` for why they are raw here.
 */
export const THEME_ALIASES: readonly (readonly [ThemeId, readonly string[]])[] = THEMES.map(
  (t) => [t.id, t.aliases] as const,
);
