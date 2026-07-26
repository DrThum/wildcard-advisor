/**
 * The domain model for Wildcard Mode.
 *
 * A build in Wildcard is not chosen, it is assembled from what the character
 * was dealt: a random spell at every even level and a random talent at every
 * odd level from 10 onward. So the model's centre of gravity is the *pool* of
 * things a character could hold, and the rules that decide whether a proposed
 * combination is coherent.
 */

export type SpellId = number & { readonly __brand: 'SpellId' };
export type TalentId = number & { readonly __brand: 'TalentId' };

/**
 * Which source a fact came from. Recorded per entry because the two sources
 * disagree in predictable ways: the client files describe mechanics exactly
 * but predate any server-side change, while the server's own database is
 * authoritative on what actually exists this season.
 */
export type Provenance = 'client-dbc' | 'ascension-web' | 'manual';

export interface Entry {
  readonly provenance: Provenance;
  /** Season this was captured for; data has a shelf life. */
  readonly season: string;
}

export interface Spell extends Entry {
  readonly id: SpellId;
  readonly name: string;
  readonly description: string;
  readonly rank: string | null;
  /** Null when the spell is not tied to a class (many Wildcard rolls are not). */
  readonly class: PlayerClass | null;
  readonly resource: ResourceCost | null;
  readonly cooldownMs: number | null;
  readonly castTimeMs: number | null;
  /** True when this does not exist in stock 3.3.5a -- Ascension's own content. */
  readonly custom: boolean;
}

export interface Talent extends Entry {
  readonly id: TalentId;
  readonly name: string;
  readonly description: string;
  readonly maxRank: number;
  readonly class: PlayerClass | null;
  readonly tree: string | null;
  /** Talents this one requires before it can be taken. */
  readonly requires: readonly TalentId[];
  readonly custom: boolean;
}

/**
 * Ascension's classes, taken verbatim from `CharacterAdvancementData.json`.
 *
 * This is NOT the vanilla-WoW set of ten. Ascension ships custom classes
 * (Chronomancer, Necromancer, Tinker, Venomancer...) and a parallel "Reborn"
 * family alongside the classic names. An earlier version of this file listed
 * the ten retail classes; that was wrong, and it is the kind of wrong that
 * silently drops most of the catalog on the floor.
 */
export const PLAYER_CLASSES = [
  'Barbarian',
  'Chronomancer',
  'ConquestOfAzeroth',
  'Cultist',
  'DeathKnight',
  'DemonHunter',
  'Druid',
  'Guardian',
  'Hunter',
  'KnightOfXoroth',
  'Mage',
  'Monk',
  'Necromancer',
  'None',
  'Paladin',
  'Priest',
  'Primalist',
  'Pyromancer',
  'Ranger',
  'Reaper',
  'RebornDeathKnight',
  'RebornDruid',
  'RebornGeneral',
  'RebornHunter',
  'RebornMage',
  'RebornPaladin',
  'RebornPriest',
  'RebornRogue',
  'RebornShaman',
  'RebornWarlock',
  'RebornWarrior',
  'Rogue',
  'Runemaster',
  'Shaman',
  'SonOfArugal',
  'Starcaller',
  'Stormbringer',
  'SunCleric',
  'Tinker',
  'Venomancer',
  'Warlock',
  'Warrior',
  'WitchDoctor',
  'WitchHunter',
] as const;

export type PlayerClass = (typeof PLAYER_CLASSES)[number];

export interface ResourceCost {
  readonly kind: 'mana' | 'rage' | 'energy' | 'runic-power' | 'health' | 'focus';
  readonly amount: number;
  /** True when `amount` is a percentage of maximum rather than a flat value. */
  readonly percentage: boolean;
}

export interface Catalog {
  readonly season: string;
  readonly capturedAt: string;
  readonly spells: readonly Spell[];
  readonly talents: readonly Talent[];
}

/** The Wildcard grant schedule: spells on even levels, talents on odd, from 10. */
export const WILDCARD_FIRST_LEVEL = 10;

/**
 * Level cap on this server, confirmed by the player. Not 80 (WotLK's cap) and
 * not 100, despite `CharacterAdvancementData.json` carrying `RequiredLevel`
 * values up to 100 -- those cover content outside Wildcard's range.
 */
export const LEVEL_CAP = 60;

/**
 * Abilities the player picks outright when prestiging, before levelling
 * starts. These are chosen, not rolled and not slotted as cards, so they are
 * the one part of a build under full player control -- which makes them the
 * highest-leverage thing the advisor can recommend.
 */
export const STARTING_ABILITIES = 4;

export type GrantKind = 'spell' | 'talent';

export function grantAtLevel(level: number): GrantKind | null {
  if (level < WILDCARD_FIRST_LEVEL) return null;
  return level % 2 === 0 ? 'spell' : 'talent';
}

/** How many of each kind a character has been granted by the given level. */
export function grantsByLevel(level: number): { spells: number; talents: number } {
  let spells = 0;
  let talents = 0;
  for (let l = WILDCARD_FIRST_LEVEL; l <= level; l++) {
    const g = grantAtLevel(l);
    if (g === 'spell') spells++;
    else if (g === 'talent') talents++;
  }
  return { spells, talents };
}

/**
 * Everything a finished build holds, which is what the advisor reasons over.
 *
 * Abilities come from two places -- the 4 chosen at prestige plus the
 * even-level grants -- so this is deliberately separate from `grantsByLevel`,
 * which counts only what levelling hands out. Conflating the two undercounts
 * a build's abilities by 4.
 */
export function buildTotals(level: number = LEVEL_CAP): { abilities: number; talents: number } {
  const { spells, talents } = grantsByLevel(level);
  return { abilities: STARTING_ABILITIES + spells, talents };
}
