/**
 * What the player already owns, and the one optimisation ownership unlocks.
 *
 * No I/O and no policy: this says what is true of a collection and a set of
 * picks, and the UI decides what to show. It exists because ownership is the
 * *only* thing that gives the golden/normal split a meaning. The loadout the
 * advisor produces is aspirational -- it recommends the best cards regardless of
 * what the player has -- and that never changes. But the twelve slots are three
 * golden and three normal, a golden slot takes only a golden copy, and golden
 * copies are strictly harder to acquire. So if a recommended card is already
 * owned in golden, placing it in a golden slot satisfies a scarce slot for free
 * and spares the player hunting a golden copy of some *other* pick.
 *
 * That is acquisition-cost minimisation, exactly like the rarity tie-break: a
 * golden slot is worth spending on a card that is hard to come by. Nothing here
 * says a golden card is a stronger spell, and no caller may.
 *
 * Ownership is keyed by `spellId:grade` and nothing else. The in-game export
 * gives the normal and golden copies of one spell two different `cardId`s in two
 * different lists, so which list an entry sits in *is* its grade; `cardId` and
 * `rank` carry no information this layer needs.
 */

import type { CardGrade } from './cards.ts';
import { isStartingAbility, type AbilityAvailability } from './cards.ts';

function key(spell: number, grade: CardGrade): string {
  return `${String(spell)}:${grade}`;
}

/**
 * Membership test over the cards a player holds.
 *
 * An opaque wrapper rather than a bare `Set` so callers cannot accidentally read
 * the key format, and so the level-1 baseline (see `buildOwnedCollection`) is
 * baked in once at construction rather than re-applied at every check.
 */
export interface OwnedCollection {
  owns(spell: number, grade: CardGrade): boolean;
}

/** One entry from the in-game export; only `spellId` is load-bearing here. */
export interface OwnedEntry {
  readonly spellId: number;
}

/**
 * The four disjoint lists the addon emits. Ability and talent lists are kept
 * apart only to mirror the export's shape -- the resulting set is keyed by
 * spellId+grade regardless of which family an entry came from.
 */
export interface ParsedOwnership {
  readonly abilityNormal: readonly OwnedEntry[];
  readonly abilityGolden: readonly OwnedEntry[];
  readonly talentNormal: readonly OwnedEntry[];
  readonly talentGolden: readonly OwnedEntry[];
}

/** The catalog fields the level-1 baseline reads. `CatalogCard` satisfies it. */
export interface OwnableCard extends AbilityAvailability {
  readonly spell: number;
}

/**
 * Builds the owned-set from an import, seeded with the level-1 baseline.
 *
 * Every ability available at level 1 is owned by every player in both grades,
 * whether or not it appears in the export -- the game hands them out for free at
 * prestige. Seeding them means a level-1 ability slotted golden reads as owned
 * rather than as something to hunt, and the split optimiser can place it in a
 * golden slot at zero cost. There is no talent baseline: talents start at level
 * 10, so none is a free level-1 pick.
 *
 * The baseline is unioned *before* the import so a real owned copy cannot be
 * lost to it, though the two never disagree -- both assert ownership.
 */
export function buildOwnedCollection(
  parsed: ParsedOwnership,
  catalog: readonly OwnableCard[],
): OwnedCollection {
  const keys = new Set<string>();

  for (const card of catalog) {
    if (isStartingAbility(card)) {
      keys.add(key(card.spell, 'NORMAL'));
      keys.add(key(card.spell, 'GOLDEN'));
    }
  }

  for (const entry of parsed.abilityNormal) keys.add(key(entry.spellId, 'NORMAL'));
  for (const entry of parsed.abilityGolden) keys.add(key(entry.spellId, 'GOLDEN'));
  for (const entry of parsed.talentNormal) keys.add(key(entry.spellId, 'NORMAL'));
  for (const entry of parsed.talentGolden) keys.add(key(entry.spellId, 'GOLDEN'));

  return {
    owns: (spell, grade) => keys.has(key(spell, grade)),
  };
}

/** Whether a card is owned in each grade, for a badge to render. */
export interface OwnershipState {
  readonly golden: boolean;
  readonly normal: boolean;
}

export function ownershipState(
  card: { readonly spell: number },
  owned: OwnedCollection,
): OwnershipState {
  return {
    golden: owned.owns(card.spell, 'GOLDEN'),
    normal: owned.owns(card.spell, 'NORMAL'),
  };
}

const GOLDEN_SLOTS = 3;
const NORMAL_SLOTS = 3;

/**
 * Acquisition cost of placing an unowned card in a golden slot.
 *
 * Heavier than a normal slot (`NORMAL_MISS`) because a golden copy is strictly
 * harder to find, so a plan that leaves a golden slot to be filled by a card the
 * player does not yet own is worse than one leaving a normal slot open. Owning
 * the matching copy costs nothing -- the point of the whole exercise.
 */
const GOLDEN_MISS = 2;
const NORMAL_MISS = 1;

export interface SlotAssignment<T> {
  readonly golden: readonly T[];
  readonly normal: readonly T[];
}

/**
 * Splits a group's picks into the three golden and three normal slots so the
 * player has to acquire as little as possible.
 *
 * Brute force over every way to choose which picks go golden -- at most
 * `C(6,3) = 20` splits -- minimising total acquisition cost. A card owned in
 * golden wants a golden slot (cost 0); an unowned card would rather take a
 * normal slot (cost 1) than a golden one (cost 2). When more than three cards
 * are owned golden, the optimiser keeps the three whose displacement to a normal
 * slot costs most, which falls out of the cost sum without a special case.
 *
 * Deterministic by construction: costs decide, and equal-cost splits are broken
 * by preferring fewer golden cards and then the earliest picks for the golden
 * slots. Golden confers no advantage, so the tie-break is arbitrary and exists
 * only to make the output stable. Each returned list preserves the model's pick
 * order.
 *
 * Works for a short group too (fewer than six picks): the golden count is
 * allowed to range so neither the three golden nor the three normal slots is
 * over-filled.
 */
export function assignSlots<T extends { readonly spell: number }>(
  picks: readonly T[],
  owned: OwnedCollection,
): SlotAssignment<T> {
  const n = picks.length;
  const goldenCost = picks.map((p) => (owned.owns(p.spell, 'GOLDEN') ? 0 : GOLDEN_MISS));
  const normalCost = picks.map((p) => (owned.owns(p.spell, 'NORMAL') ? 0 : NORMAL_MISS));

  const minGolden = Math.max(0, n - NORMAL_SLOTS);
  const maxGolden = Math.min(GOLDEN_SLOTS, n);

  let best: { total: number; golden: readonly number[] } | null = null;
  // `g` ascending, then combinations in lexicographic order, gives the tie-break
  // its meaning: the first split at the minimum total is the one with the fewest
  // and earliest golden picks.
  for (let g = minGolden; g <= maxGolden; g++) {
    for (const combo of combinations(n, g)) {
      const inGolden = new Set(combo);
      let total = 0;
      for (let i = 0; i < n; i++) total += inGolden.has(i) ? goldenCost[i]! : normalCost[i]!;
      if (best === null || total < best.total) best = { total, golden: combo };
    }
  }

  const inGolden = new Set(best?.golden ?? []);
  const golden: T[] = [];
  const normal: T[] = [];
  picks.forEach((pick, i) => {
    (inGolden.has(i) ? golden : normal).push(pick);
  });
  return { golden, normal };
}

/** Every size-`k` subset of `0..n-1`, in lexicographic order. */
function* combinations(n: number, k: number): Generator<number[]> {
  if (k === 0) {
    yield [];
    return;
  }
  if (k > n) return;

  const combo = Array.from({ length: k }, (_, i) => i);
  while (true) {
    yield combo.slice();
    let i = k - 1;
    while (i >= 0 && combo[i] === n - k + i) i--;
    if (i < 0) return;
    combo[i]!++;
    for (let j = i + 1; j < k; j++) combo[j] = combo[j - 1]! + 1;
  }
}
