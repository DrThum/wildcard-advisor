/**
 * Skill cards — the part of Wildcard the player actually controls.
 *
 * Levelling grants are random, but on prestige (restarting from level 1 to
 * chase a better build) the player slots cards that *guarantee* specific
 * abilities and talents during the run. So the advisor's real output is not
 * "here is a build" but "here are the cards to slot before you prestige".
 *
 * Sourced from `SkillCard.dbc` (see docs/dbc-findings.md). The card pool is
 * 3,092 distinct spells, which is the player-facing universe -- two orders of
 * magnitude smaller than Spell.dbc's 208,727 rows, most of which are internal,
 * NPC, or test entries the player can never hold.
 */

import type { SpellId } from './catalog.ts';

/**
 * Card families, named as the client names them. `DEFAULT` (an ability) is
 * stored as an empty string in the DBC (offset 0) rather than a spelled-out
 * token.
 *
 * `LUCKY` is believed to be a removed feature: the player does not recognise
 * it, and its 565 spells overlap the other families rather than forming a
 * separate pool (Cloudburst Totem is both DEFAULT and LUCKY). Excluded from
 * the slottable pool by `isSlottable` until something proves otherwise.
 */
export type CardFamily = 'DEFAULT' | 'TALENT' | 'LUCKY';

/** Families a player can actually slot at prestige today. */
export function isSlottable(family: CardFamily): boolean {
  return family === 'DEFAULT' || family === 'TALENT';
}

/** Golden cards are the scarcer variant; every family has both. */
export type CardGrade = 'NORMAL' | 'GOLDEN';

export type CardRarity = 'COMMON' | 'UNCOMMON' | 'RARE' | 'EPIC' | 'LEGENDARY';

/**
 * Rarity from most to least common: how hard the card is to *acquire*.
 *
 * This is collection scarcity, not power. Cards are discovered by opening packs,
 * so a Legendary the player already owns is worth more of a guaranteed slot than
 * a Common they can get again easily -- the Common is likely to turn up anyway,
 * and the slot spent on it buys less. Nothing here claims a Legendary is the
 * stronger spell, and no ranking built on it may say so.
 */
export const RARITY_ORDER: readonly CardRarity[] = [
  'COMMON',
  'UNCOMMON',
  'RARE',
  'EPIC',
  'LEGENDARY',
];

/**
 * Scarcity as 0..1, `COMMON` = 0 and `LEGENDARY` = 1, for use as a ranking prior.
 *
 * Only comparable **within one slot group**, confirmed with the player: golden
 * cards are harder to find than normal ones, so a normal Legendary and a golden
 * Common are not on one scale and asking which is rarer is not a real question.
 * Since the normal and golden slots are filled from the same per-spell ranking,
 * every comparison this feeds is like-for-like; do not reuse it to order picks
 * across grades.
 *
 * An unrecognised or absent rarity scores 0 rather than throwing. Scarcity is a
 * tie-break, and a card missing one should sit at the bottom of the tie-break
 * instead of failing a recommendation the player is waiting on.
 */
export function rarityScarcity(rarity: string | undefined): number {
  const index = RARITY_ORDER.indexOf(rarity as CardRarity);
  return index < 0 ? 0 : index / (RARITY_ORDER.length - 1);
}

/** The fields the rarity rules read. `CatalogCard` satisfies it. */
export interface CardRarities {
  readonly rarities: readonly string[];
}

/**
 * The one rarity to show and rank a card by, where it lists more than one.
 *
 * The catalog records rarity per spell across its slottable copies, which is
 * normally a single value. Where copies disagree the **lowest** wins: the prior
 * is meant to say "this is hard to come by", and a spell obtainable at Common is
 * not hard to come by just because another copy of it is rarer.
 *
 * Null means the card carries no rarity the vocabulary recognises -- worth
 * saying nothing about rather than guessing a tier.
 */
export function cardRarity(card: CardRarities): CardRarity | null {
  let best: CardRarity | null = null;
  for (const rarity of card.rarities) {
    const index = RARITY_ORDER.indexOf(rarity as CardRarity);
    if (index < 0) continue;
    if (best === null || index < RARITY_ORDER.indexOf(best)) best = RARITY_ORDER[index]!;
  }
  return best;
}

/** Acquisition scarcity of a card, 0..1. See `rarityScarcity` for the caveats. */
export function cardScarcity(card: CardRarities): number {
  return rarityScarcity(cardRarity(card) ?? undefined);
}

export interface SkillCard {
  readonly id: number;
  /** Item entry the card exists as in the player's collection. */
  readonly entry: number;
  readonly spell: SpellId;
  readonly family: CardFamily;
  readonly grade: CardGrade;
  readonly rarity: CardRarity;
}

/**
 * Slots available at prestige, confirmed by the player: 3 normal and 3 golden
 * for abilities, and independently 3 normal and 3 golden for talents. Twelve
 * cards in total, not six.
 */
export const SLOTS = {
  abilityNormal: 3,
  abilityGolden: 3,
  talentNormal: 3,
  talentGolden: 3,
} as const;

/**
 * The level an ability must be available at to be one of the 4 chosen outright.
 *
 * A prestige starts the character at level 1, so the abilities picked before the
 * run begins are only the ones the character could already use there. Everything
 * else has to arrive the other way -- by a level grant, or by a slotted card
 * guaranteeing it during the run. That is what makes the two ability groups
 * different pools rather than two lists drawn from one.
 */
export const STARTING_ABILITY_LEVEL = 1;

/** The fields the starting-ability rule reads. `CatalogCard` satisfies it. */
export interface AbilityAvailability {
  readonly families: readonly CardFamily[];
  readonly requiredLevel: number | null;
}

/**
 * Can this ability be chosen outright at prestige?
 *
 * A `null` `requiredLevel` is **not** treated as level 1. It means the card has
 * no entry in `CharacterAdvancementData.json`, which covers 43% of the pool (see
 * docs/dbc-findings.md) -- so null is "unknown", and 692 of the 1,311 ability
 * cards are in that state. Reading unknown as unrestricted would put ~774 cards
 * in the starting pool on an inference the data does not support, and offering a
 * start the game then refuses is the same class of failure as naming a spell
 * that does not exist. Known-level-1 only; everything else is a slotted card.
 */
export function isStartingAbility(card: AbilityAvailability): boolean {
  return card.families.includes('DEFAULT') && card.requiredLevel === STARTING_ABILITY_LEVEL;
}

export interface CardLoadout {
  readonly abilities: readonly SkillCard[];
  readonly talents: readonly SkillCard[];
}

export function slotLimitFor(family: CardFamily, grade: CardGrade): number | null {
  if (family === 'TALENT') return grade === 'GOLDEN' ? SLOTS.talentGolden : SLOTS.talentNormal;
  if (family === 'DEFAULT') return grade === 'GOLDEN' ? SLOTS.abilityGolden : SLOTS.abilityNormal;
  return null; // LUCKY: slot rules unknown
}

export interface LoadoutProblem {
  readonly kind: 'over-slot' | 'duplicate-spell';
  readonly message: string;
}

/**
 * Checks a loadout against the slot limits. Deliberately reports every problem
 * rather than the first, because a player fixing a loadout wants the whole
 * list, not one error at a time.
 */
export function validateLoadout(loadout: CardLoadout): LoadoutProblem[] {
  const problems: LoadoutProblem[] = [];

  const check = (cards: readonly SkillCard[], label: string) => {
    for (const grade of ['NORMAL', 'GOLDEN'] as const) {
      const used = cards.filter((c) => c.grade === grade);
      const limit = used.length > 0 ? slotLimitFor(used[0]!.family, grade) : null;
      if (limit !== null && used.length > limit) {
        problems.push({
          kind: 'over-slot',
          message: `${used.length} ${grade.toLowerCase()} ${label} cards slotted, limit is ${limit}`,
        });
      }
    }
  };

  check(loadout.abilities, 'ability');
  check(loadout.talents, 'talent');

  // The same spell from two cards wastes a slot for no benefit.
  const seen = new Map<SpellId, number>();
  for (const c of [...loadout.abilities, ...loadout.talents]) {
    seen.set(c.spell, (seen.get(c.spell) ?? 0) + 1);
  }
  for (const [spell, n] of seen) {
    if (n > 1) {
      problems.push({
        kind: 'duplicate-spell',
        message: `spell ${spell} is slotted ${n} times, which wastes ${n - 1} slot(s)`,
      });
    }
  }

  return problems;
}
