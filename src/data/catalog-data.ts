/**
 * The site's access to the committed catalog.
 *
 * The catalog is ~1.6 MB, so it is referenced as a build-time *asset* rather
 * than imported as a module: `new URL(..., import.meta.url)` makes Vite emit
 * the JSON as a hashed file and hand back its URL, keeping it out of the JS
 * bundle while still baking it into the deployed artifact. There is no backend
 * to fetch it from -- see CLAUDE.md.
 */

/**
 * Card vocabulary comes from the domain, which documents what each value means
 * and why `LUCKY` is excluded from the slottable pool. It used to be declared
 * here as well; two independent copies of the same union is how they drift.
 */
export type { CardFamily, CardGrade, CardRarity } from '../domain/cards.ts';

import type { CardFamily, CardGrade, CardRarity } from '../domain/cards.ts';

/**
 * How firm this card's class attribution is.
 *
 * `none` covers about a third of the pool -- overwhelmingly TALENT-family cards
 * that Ascension's own advancement data never mentions.
 *
 * That is not a gap to close. The game is **classless**: every card is
 * slottable by any character, confirmed by the player. `class` is origin
 * flavour, good for labelling and grouping and nothing else. Never filter a
 * card out because of its class, and never treat a null class as missing data.
 */
export type ClassSource = 'advancement' | 'skill-line' | 'none';

/**
 * An item the card cannot be used without, from `Spell.dbc`'s equipped-item gate.
 *
 * `subclasses` is an any-of list. An empty one means any item of the class, not
 * the absence of a requirement — 99 cards demand "a weapon" without naming a
 * kind, and reading that as unrestricted is how a build with no weapon equipped
 * gets handed a weapon ability.
 */
export interface EquipRequirement {
  readonly itemClass: 'weapon' | 'armor';
  readonly subclasses: readonly string[];
  /** Every named subclass is two-handed, so the card rules out dual wielding. */
  readonly twoHandedOnly: boolean;
}

export interface CatalogCard {
  readonly spell: number;
  readonly name: string;
  readonly rank: string | null;
  readonly description: string;
  /**
   * Shapeshift forms the card is unusable outside of; any one satisfies it.
   *
   * A hard prerequisite, unlike every other axis in the catalog: a loadout
   * holding Aethershred and no card granting Cat Form holds a card it can never
   * cast. 157 cards carry one.
   */
  readonly requiresForms: readonly string[];
  /** The form this card puts the character into, which is how the above is met. */
  readonly grantsForm: string | null;
  readonly requiresEquip: EquipRequirement | null;
  /**
   * The card whose modifiers this one shares, from Ascension's own marker.
   *
   * Two cards naming the same parent are variants of one spell — a school
   * reskin like Storm Maul and Dusk Maul, or a substitute like Arcane Bullet for
   * Aimed Shot. A loadout wants one member of a family, not several, because the
   * second adds no scaling the first did not already have.
   */
  readonly sharesModifiersWith: string | null;
  readonly families: readonly CardFamily[];
  readonly grades: readonly CardGrade[];
  readonly rarities: readonly CardRarity[];
  readonly class: string | null;
  readonly tab: string | null;
  readonly classSource: ClassSource;
  readonly requiredLevel: number | null;
  readonly quality: string | null;
  /** Qualified tag labels from Ascension's own index, e.g. `Role: Healer`. */
  readonly tags: readonly string[];
}

/**
 * One of the five Paths: the stat specialisation a character runs under.
 *
 * Deliberately not a `CatalogCard`, because it is not a card. A Path is never
 * slotted, never granted by a level, never owned, and has no family, grade or
 * rarity — it lives outside the 16 picks entirely. It is also the only choice
 * in the mode the player can **change at any time, mid-run, at no cost and
 * under no constraint** (confirmed with the player), which is why advice about
 * one is a starting point to try rather than a commitment to get right.
 */
export interface CatalogPath {
  readonly spell: number;
  readonly name: string;
  readonly description: string;
  readonly icon: string | null;
}

export interface CatalogFile {
  readonly capturedAt: string;
  readonly sourceModifiedAt: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly cards: readonly CatalogCard[];
  readonly paths: readonly CatalogPath[];
}

const CATALOG_URL = new URL('../../data/catalog.json', import.meta.url).href;

let cached: Promise<CatalogFile> | undefined;

/**
 * Fetches and caches the catalog.
 *
 * Failure is loud on purpose. A silently empty catalog would let the advisor
 * recommend spells it has no evidence exist, which is the exact failure this
 * project is built to avoid.
 */
export function loadCatalog(): Promise<CatalogFile> {
  cached ??= fetch(CATALOG_URL).then(async (res) => {
    if (!res.ok) {
      throw new Error(`catalog fetch failed: ${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as CatalogFile;
    if (!Array.isArray(data.cards) || data.cards.length === 0) {
      throw new Error('catalog loaded but contains no cards; the build produced a bad artifact');
    }
    // Same reasoning as the cards, one step weaker: an empty Path list would not
    // let the advisor invent anything, it would just silently stop advising on
    // Paths at all. Loud is still better than a feature that quietly vanishes.
    if (!Array.isArray(data.paths) || data.paths.length === 0) {
      throw new Error('catalog loaded but contains no Paths; the build produced a bad artifact');
    }
    return data;
  });
  return cached;
}

/** Ability cards. `LUCKY` is excluded; it is not slottable (see domain/cards.ts). */
export function abilityCards(catalog: CatalogFile): CatalogCard[] {
  return catalog.cards.filter((c) => c.families.includes('DEFAULT'));
}

export function talentCards(catalog: CatalogFile): CatalogCard[] {
  return catalog.cards.filter((c) => c.families.includes('TALENT'));
}
