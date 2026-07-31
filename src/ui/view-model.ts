/**
 * The UI's non-DOM half: turning domain values into the strings and orderings
 * the page shows.
 *
 * Split out from the rendering modules so it can be tested in a plain Node
 * environment -- there is no jsdom in this project, and adding one to assert on
 * text content would be paying a dependency for something a pure function
 * gives away.
 *
 * Wording is part of the contract here, not decoration. The player-pick prior is
 * main-mode aggregate behaviour (see `data/suggestion-data.ts`), so it may be
 * reported as "commonly picked together by Ascension players" and never as
 * synergy the server implements. Likewise a card's class is origin flavour, so
 * it is labelled and never presented as a restriction.
 */

import type { CatalogCard } from '../data/catalog-data.ts';
import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import type { AdviceProblem, AdvicePick, ProblemGroup } from '../advisor/response.ts';
import type { CardGrade } from '../domain/cards.ts';
import { cardRarity, isStartingAbility } from '../domain/cards.ts';
import { assignSlots, ownershipState, type OwnedCollection } from '../domain/ownership.ts';
import { utilityLabel } from '../domain/utility.ts';

/** Full title of a card: "Frostbolt (Rank 3)". */
export function cardTitle(card: CatalogCard): string {
  return card.rank ? `${card.name} (${card.rank})` : card.name;
}

/**
 * The origin label shown under a card, or null when the catalog has none.
 *
 * A third of the pool has no class at all and that is not missing data -- the
 * game is classless. So this is a subtitle, and the absence of one means
 * nothing.
 */
export function originLabel(card: CatalogCard): string | null {
  if (!card.class) return null;
  return card.tab ? `${card.class} · ${card.tab}` : card.class;
}

/**
 * How hard the card is to own: "Legendary", "Common", or null if unrecorded.
 *
 * Shown because the player is the one who has to actually have the card. It is
 * acquisition scarcity and nothing else -- a Legendary is not a stronger spell
 * than a Common, so this must never be styled or worded as a quality rating.
 */
export function rarityLabel(card: CatalogCard): string | null {
  const rarity = cardRarity(card);
  return rarity ? rarity.charAt(0) + rarity.slice(1).toLowerCase() : null;
}

export function searchCards(
  catalog: readonly CatalogCard[],
  query: string,
  limit = 12,
): CatalogCard[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];

  const prefix: CatalogCard[] = [];
  const contains: CatalogCard[] = [];

  for (const card of catalog) {
    const name = card.name.toLowerCase();
    if (name.startsWith(needle)) prefix.push(card);
    else if (name.includes(needle)) contains.push(card);
    if (prefix.length >= limit) break;
  }

  const byName = (a: CatalogCard, b: CatalogCard) =>
    a.name.length - b.name.length || a.name.localeCompare(b.name);

  return [...prefix.sort(byName), ...contains.sort(byName)].slice(0, limit);
}

/**
 * Which slot a card fills, for the picker to say so before the player commits.
 *
 * Where a build-defining ability lands is not a choice anyone makes -- it falls
 * out of the card. An ability available at level 1 is one of the four chosen
 * outright at prestige; anything else can only be guaranteed by a slotted card
 * (see `isStartingAbility`). Showing it at pick time is the difference between a
 * rule the player can see and a placement that looks arbitrary in the result.
 */
export function slotLabel(card: CatalogCard): string {
  const parts: string[] = [];
  if (card.families.includes('DEFAULT')) {
    parts.push(isStartingAbility(card) ? 'starting ability' : 'ability card');
  }
  if (card.families.includes('TALENT')) parts.push('talent card');
  return parts.join(' / ') || 'unslottable';
}

/** Candidates by spell id, so a pick can be traced back to its evidence. */
export function candidatesById(retrieval: RetrievalResult): Map<number, Candidate> {
  const map = new Map<number, Candidate>();
  for (const candidate of [
    ...retrieval.startingAbilities,
    ...retrieval.abilities,
    ...retrieval.talents,
    ...retrieval.utilityAbilities,
    ...retrieval.utilityTalents,
  ]) {
    map.set(candidate.card.spell, candidate);
  }
  return map;
}

/**
 * Why this card was on the table, in the player's terms.
 *
 * `score === 0` with a non-zero `coPick` is retrieval's own signal that the
 * shortlist came from the player-pick prior rather than from text -- the
 * "these are my must-haves, what else?" mode -- and the player should be told,
 * because it is the one case where nothing in their words matched.
 *
 * A build-defining card is stated first and on its own. It is on the list
 * because the player put it there, not because retrieval ranked it, and dressing
 * the player's own decision up in matched tags would be evidence theatre.
 */
export function evidenceNotes(candidate: Candidate): string[] {
  if (candidate.required) return ['you marked this build-defining'];

  const notes: string[] = [];

  if (candidate.matchedTags.length > 0) {
    notes.push(`tagged ${candidate.matchedTags.join(', ')}`);
  }
  if (candidate.matchedTerms.length > 0) {
    notes.push(`matched "${candidate.matchedTerms.join('", "')}"`);
  }
  if (candidate.coPick > 0) {
    notes.push(
      candidate.score === 0
        ? 'shortlisted because it is commonly picked together with cards you hold by Ascension players'
        : 'commonly picked together by Ascension players',
    );
  }
  // Last, and only where there is something else to qualify: for a utility
  // candidate this is often the *only* note, because those cards are on the
  // list for the need they cover rather than for matching anything typed.
  if (candidate.utilities.length > 0) {
    notes.push(`covers ${candidate.utilities.map(utilityLabel).join(', ').toLowerCase()}`);
  }

  return notes;
}

export const GROUP_LABELS: Readonly<Record<ProblemGroup, string>> = {
  path: 'Path',
  startingAbilities: 'Starting abilities',
  abilityCards: 'Ability cards',
  talentCards: 'Talent cards',
  // Named for what they are: rolls, not choices. The player cannot pick a level
  // grant, so a heading like "Abilities to take" would promise a decision the
  // game never offers.
  watchAbilities: 'Abilities worth rolling',
  watchTalents: 'Talents worth rolling',
};

/**
 * What the group heading says about how full it is.
 *
 * The count is shown even when it is right, because "4 / 4" is how a player
 * knows a short group is short rather than a rendering accident. Nothing is
 * ever padded to reach the slot count.
 */
export function slotCount(filled: number, slots: number): string {
  return `${String(filled)} / ${String(slots)}`;
}

/** One-line headline for the problem list, or null when the reply was clean. */
export function problemHeadline(problems: readonly AdviceProblem[]): string | null {
  if (problems.length === 0) return null;

  // Pinning leads when it happened: it is the only entry that changed the
  // loadout rather than trimming it, so the player has to read it as a
  // correction they caused and not as the model misbehaving.
  const pinned = problems.filter((p) => p.kind === 'pinned-required').length;
  if (pinned > 0) {
    return `Your build-defining cards were placed into the loadout: ${String(pinned)} adjustment${
      pinned === 1 ? '' : 's'
    } to what the model returned.`;
  }

  const dropped = problems.filter(
    (p) => p.kind !== 'wrong-count' && p.kind !== 'over-subscribed',
  ).length;
  if (dropped === 0) {
    return 'The model returned fewer picks than there are slots. Nothing was invented to fill them.';
  }

  // Prerequisite and redundancy drops need their own sentence. Those picks *did*
  // resolve to real cards on the shortlist -- they were removed because the
  // client's own data says they could not be used, or added nothing -- so the
  // generic line would tell the player something untrue about their loadout.
  const unusable = problems.filter(
    (p) => p.kind === 'unmet-form' || p.kind === 'redundant-variant',
  ).length;
  if (unusable === dropped) {
    return `${String(dropped)} pick${dropped === 1 ? '' : 's'} from the model ${
      dropped === 1 ? 'was' : 'were'
    } dropped: ${dropped === 1 ? 'it' : 'they'} could not be used in this loadout.`;
  }

  return `${String(dropped)} pick${dropped === 1 ? '' : 's'} from the model ${
    dropped === 1 ? 'was' : 'were'
  } dropped: ${dropped === 1 ? 'it' : 'they'} did not resolve to a usable card on the shortlist.`;
}

export function usageLine(
  usage: { inputTokens: number; outputTokens: number } | null,
): string | null {
  if (!usage) return null;
  return `${String(usage.inputTokens)} tokens in, ${String(usage.outputTokens)} out`;
}

/**
 * Ownership overlay: the render-time marks that give the golden/normal split its
 * only meaning.
 *
 * All of this collapses to "nothing" when there is no imported collection --
 * `partitionSlots` returns null and every badge helper returns null -- so a
 * player who has not imported sees exactly today's view. The overlay never
 * reaches retrieval, ranking or the model; it is read from `(Advice, owned)`
 * here and nowhere else.
 */

/** A short mark shown next to a card. `owned` chooses the tone, not the words. */
export interface OwnershipBadge {
  readonly text: string;
  /** True when it says the player has the card; false when it is still to get. */
  readonly owned: boolean;
  /**
   * True only when the ownership being asserted is of the *golden* copy.
   *
   * The one thing the styling may key on: gold is the golden grade's colour, so
   * a card owned merely in normal must not be painted gold or it reads as owned
   * in golden -- a claim the player does not hold. Meaningless when `owned` is
   * false.
   */
  readonly golden: boolean;
}

export interface SlottedView {
  readonly golden: readonly AdvicePick[];
  readonly normal: readonly AdvicePick[];
}

/**
 * The golden/normal split for one slotted group, or null with no collection.
 *
 * Delegates the acquisition-cost optimisation to `assignSlots`; the only work
 * here is carrying the `AdvicePick` (with its reasoning and pinned flag) through
 * a domain function that speaks in bare `{ spell }`. A group's spells are unique
 * -- `parseAdvice` drops duplicates -- so a spell-keyed map round-trips them
 * without loss.
 */
export function partitionSlots(
  picks: readonly AdvicePick[],
  owned: OwnedCollection | null,
): SlottedView | null {
  if (!owned) return null;
  const bySpell = new Map(picks.map((p) => [p.card.spell, p]));
  const split = assignSlots(
    picks.map((p) => p.card),
    owned,
  );
  return {
    golden: split.golden.map((c) => bySpell.get(c.spell)!),
    normal: split.normal.map((c) => bySpell.get(c.spell)!),
  };
}

/**
 * The badge for a card sitting in a slot of a known grade.
 *
 * Grade-specific because the slot demands that exact copy: a golden slot needs a
 * golden copy, so owning the normal one does not fill it. "Still to acquire"
 * rather than "not owned" keeps it a to-do the player can act on.
 */
export function slotOwnership(
  card: CatalogCard,
  grade: CardGrade,
  owned: OwnedCollection | null,
): OwnershipBadge | null {
  if (!owned) return null;
  const state = ownershipState(card, owned);
  const has = grade === 'GOLDEN' ? state.golden : state.normal;
  const suffix = grade === 'GOLDEN' ? ' (golden)' : '';
  return has
    ? { text: `Owned${suffix}`, owned: true, golden: grade === 'GOLDEN' }
    : { text: `Still to acquire${suffix}`, owned: false, golden: false };
}

/**
 * The badge for a watchlist entry, or null when the player owns neither copy.
 *
 * A watchlist entry is a die roll, not a slot, so there is no grade to satisfy
 * and nothing to acquire -- the mark is only useful when the player *already*
 * owns the card, because then they can slot it outright instead of waiting for
 * the grant. Golden is surfaced when held because it is the scarcer copy and the
 * one worth spending a golden slot on.
 *
 * Starting abilities are exempt, exactly as in the picker: every player owns
 * them by the level-1 baseline, so the mark would be noise -- and worse, the
 * baseline records them owned in *both* grades, so an unowned level-1 ability
 * would otherwise show a false "Owned (golden)". The baseline seeds them for the
 * slot optimiser; it must not speak through a badge that claims a card the
 * player does not hold.
 */
export function watchOwnership(
  card: CatalogCard,
  owned: OwnedCollection | null,
): OwnershipBadge | null {
  if (!owned || isStartingAbility(card)) return null;
  const state = ownershipState(card, owned);
  if (state.golden) return { text: 'Owned (golden)', owned: true, golden: true };
  if (state.normal) return { text: 'Owned', owned: true, golden: false };
  return null;
}

/**
 * The badge for a card in the build-defining picker, or null.
 *
 * The same "you have it" hint as the watchlist, and the same rules -- including
 * the starting-ability exemption, which now lives in `watchOwnership` itself, so
 * this is a plain delegation.
 */
export function pickerOwnership(
  card: CatalogCard,
  owned: OwnedCollection | null,
): OwnershipBadge | null {
  return watchOwnership(card, owned);
}

/**
 * "just now", "5 minutes ago", "3 days ago" — coarse on purpose.
 *
 * The player only needs to know roughly how stale the import is, and a live
 * seconds counter would demand a timer. `now` is injectable so the wording is
 * testable without mocking the clock.
 */
export function importedAgo(isoTimestamp: string, now: Date = new Date()): string {
  const then = new Date(isoTimestamp).getTime();
  if (Number.isNaN(then)) return 'at an unknown time';

  const seconds = Math.max(0, Math.round((now.getTime() - then) / 1000));
  if (seconds < 45) return 'just now';

  const minutes = seconds / 60;
  if (minutes < 45) return plural(Math.round(minutes), 'minute');

  const hours = minutes / 60;
  if (hours < 22) return plural(Math.round(hours), 'hour');

  return plural(Math.round(hours / 24), 'day');
}

function plural(value: number, unit: string): string {
  return `${String(value)} ${unit}${value === 1 ? '' : 's'} ago`;
}

export function shortlistLine(retrieval: RetrievalResult): string {
  const { startingAbilities, abilities, talents, terms } = retrieval;
  const from =
    terms.length > 0
      ? `search terms ${terms.map((t) => `"${t}"`).join(', ')}`
      : 'the cards you marked build-defining';
  return (
    `${String(startingAbilities.length)} starting ability, ${String(abilities.length)} ability ` +
    `card and ${String(talents.length)} talent candidates, from ${from}.`
  );
}
