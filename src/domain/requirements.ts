/**
 * Prerequisites and redundancy — the two rules that make a loadout *usable*
 * rather than merely well-chosen.
 *
 * Every other ranking axis in this project is a prior: themes, rarity, utility
 * needs and the player-pick graph all nudge an order and none of them can make a
 * recommendation wrong. These two can. A card gated on Cat Form is uncastable in
 * a loadout with no Cat Form in it, and a card that shares its parent's
 * modifiers adds nothing the parent did not already provide. Both facts come
 * from Ascension's own client (see docs/dbc-findings.md), not from inference,
 * which is what earns them the right to remove a pick.
 *
 * No I/O, and no opinion about what to *do* about a violation -- the advisor
 * layer decides whether to drop, warn or repair. This module only says what is
 * true of a set of cards.
 */

/** The fields these rules read. `CatalogCard` satisfies it. */
export interface CardConstraints {
  readonly name: string;
  readonly requiresForms: readonly string[];
  readonly grantsForm: string | null;
  readonly requiresEquip: {
    readonly itemClass: 'weapon' | 'armor';
    readonly subclasses: readonly string[];
    readonly twoHandedOnly: boolean;
  } | null;
  readonly sharesModifiersWith: string | null;
}

// --------------------------------------------------------------------------
// Variant families
// --------------------------------------------------------------------------

/**
 * The redundancy key a card belongs to.
 *
 * A card with no marker is its own family, which is what makes the parent join
 * work in one direction: Aimed Shot keys as "Aimed Shot" and Arcane Bullet keys
 * as "Aimed Shot" because it declares that parent, so the two collide without
 * needing a second pass. Storm Maul, Dusk Maul and Maul all key as "Maul".
 *
 * 144 families in the pool have more than one member, covering 545 cards.
 */
export function variantFamily(card: CardConstraints): string {
  return card.sharesModifiersWith ?? card.name;
}

/**
 * Splits cards into the ones to keep and the ones a kept card makes redundant.
 *
 * Order is the caller's priority order and is respected: the first member of a
 * family seen is the one kept. That matters because the caller has already
 * ranked by theme, so for a frost build the frost variant arrives first and the
 * shadow reskin is the one reported as redundant -- which is the whole point.
 * Picking by rarity or by name here would silently overrule that ranking.
 */
export function partitionVariants<T extends CardConstraints>(
  cards: readonly T[],
): { kept: T[]; redundant: { card: T; supersededBy: T }[] } {
  const kept: T[] = [];
  const redundant: { card: T; supersededBy: T }[] = [];
  const firstOfFamily = new Map<string, T>();
  for (const card of cards) {
    const family = variantFamily(card);
    const existing = firstOfFamily.get(family);
    if (existing) redundant.push({ card, supersededBy: existing });
    else {
      firstOfFamily.set(family, card);
      kept.push(card);
    }
  }
  return { kept, redundant };
}

// --------------------------------------------------------------------------
// Shapeshift forms
// --------------------------------------------------------------------------

/**
 * Forms a set of cards can put the character into.
 *
 * Only cards the loadout *guarantees* belong here. A watchlist entry must never
 * be counted: it names a roll worth building around, not a card the player will
 * have, so satisfying Aethershred with a hoped-for Cat Form would recommend a
 * loadout that is uncastable most of the time.
 */
export function formsGranted(cards: readonly CardConstraints[]): Set<string> {
  const forms = new Set<string>();
  for (const card of cards) if (card.grantsForm) forms.add(card.grantsForm);
  return forms;
}

/**
 * Cards in `cards` whose form requirement nothing in `guaranteed` meets.
 *
 * The requirement is an any-of: Maul lists Bear Form and Dire Bear Form, and
 * Bear Form alone satisfies it. Dire Bear Form is granted by no card in the
 * pool at all, so treating the list as an all-of would make 40 bear abilities
 * permanently unusable.
 */
export function unmetForms<T extends CardConstraints>(
  cards: readonly T[],
  guaranteed: readonly CardConstraints[],
): { card: T; forms: readonly string[] }[] {
  const available = formsGranted(guaranteed);
  return cards
    .filter((c) => c.requiresForms.length > 0 && !c.requiresForms.some((f) => available.has(f)))
    .map((card) => ({ card, forms: card.requiresForms }));
}

// --------------------------------------------------------------------------
// Equipped items
// --------------------------------------------------------------------------

/**
 * Weapon subclasses that can satisfy every weapon-gated card in the set at once.
 *
 * Null means there is no such weapon — the set contains cards demanding
 * disjoint weapons, e.g. Thrust (Polearms) beside Backstab (Daggers). An empty
 * `subclasses` list is "any weapon" and constrains nothing, so it is skipped
 * rather than intersected to nothing.
 *
 * Armor gates are not considered: a shield occupies a different slot from a
 * weapon, so a shield card never conflicts with a weapon card.
 */
export function sharedWeapons(cards: readonly CardConstraints[]): Set<string> | null {
  let shared: Set<string> | null = null;
  for (const card of cards) {
    const equip = card.requiresEquip;
    if (!equip || equip.itemClass !== 'weapon' || equip.subclasses.length === 0) continue;
    if (shared === null) {
      shared = new Set(equip.subclasses);
      continue;
    }
    shared = new Set(equip.subclasses.filter((s) => shared!.has(s)));
    if (shared.size === 0) return null;
  }
  return shared ?? new Set();
}

/**
 * Can this set of cards be used while dual wielding?
 *
 * True when no card demands a two-hander. Ranged gates do not count against it:
 * a bow sits in the ranged slot and never competes with a second one-hander,
 * which is why `twoHandedOnly` is derived from handedness rather than from
 * "needs a specific weapon".
 */
export function allowsDualWield(cards: readonly CardConstraints[]): boolean {
  return !cards.some((c) => c.requiresEquip?.twoHandedOnly);
}
