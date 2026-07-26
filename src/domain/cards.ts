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
