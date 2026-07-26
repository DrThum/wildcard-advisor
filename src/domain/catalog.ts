/**
 * The rules of Wildcard Mode: the grant schedule, and what a finished build
 * holds. No I/O, and deliberately no description of the catalog's *contents* --
 * that shape lives in `src/data/catalog-data.ts`, which is generated from the
 * client and is the single authority on what a card actually carries.
 *
 * A build in Wildcard is not chosen, it is assembled from what the character
 * was dealt: a random spell at every even level and a random talent at every
 * odd level from 10 onward. The player's leverage is entirely at prestige --
 * the 4 chosen starting abilities and the 12 slotted cards.
 *
 * This file once also declared `Spell`, `Talent`, `Catalog`, `ResourceCost` and
 * a `Provenance` union, written before any data was in hand and describing
 * fields the extractor never populated. They were removed rather than
 * half-filled: an aspirational type that looks authoritative is worse than no
 * type, because it invites code to depend on fields that do not exist.
 */

export type SpellId = number & { readonly __brand: 'SpellId' };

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

/**
 * A label, never a constraint. A catalog card's `class` is typed `string | null`
 * rather than `PlayerClass`, because the skill-line fallback yields skill-line
 * names that are not in this list at all -- and because the game is classless,
 * so nothing may branch on the value.
 */
export type PlayerClass = (typeof PLAYER_CLASSES)[number];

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
