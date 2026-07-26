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
import type { AdviceGroup, AdviceProblem } from '../advisor/response.ts';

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

/** Which slots a card can fill, for the held-cards picker to say so. */
export function familyLabel(card: CatalogCard): string {
  const parts: string[] = [];
  if (card.families.includes('DEFAULT')) parts.push('ability');
  if (card.families.includes('TALENT')) parts.push('talent');
  return parts.join(' / ') || 'unslottable';
}

/** Candidates by spell id, so a pick can be traced back to its evidence. */
export function candidatesById(retrieval: RetrievalResult): Map<number, Candidate> {
  const map = new Map<number, Candidate>();
  for (const candidate of [...retrieval.abilities, ...retrieval.talents]) {
    map.set(candidate.card.spell, candidate);
  }
  return map;
}

/**
 * Why this card was on the table, in the player's terms.
 *
 * `score === 0` with a non-zero `coPick` is retrieval's own signal that the
 * shortlist came from the player-pick prior rather than from text -- the
 * "I hold these, what else?" mode -- and the player should be told, because it
 * is the one case where nothing in their words matched.
 */
export function evidenceNotes(candidate: Candidate): string[] {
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

  return notes;
}

export const GROUP_LABELS: Readonly<Record<AdviceGroup, string>> = {
  startingAbilities: 'Starting abilities',
  abilityCards: 'Ability cards',
  talentCards: 'Talent cards',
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

  const dropped = problems.filter((p) => p.kind !== 'wrong-count').length;
  if (dropped === 0) {
    return 'The model returned fewer picks than there are slots. Nothing was invented to fill them.';
  }
  return `${String(dropped)} pick${dropped === 1 ? '' : 's'} from the model ${
    dropped === 1 ? 'was' : 'were'
  } dropped: ${dropped === 1 ? 'it' : 'they'} did not resolve to a card on the shortlist.`;
}

export function usageLine(
  usage: { inputTokens: number; outputTokens: number } | null,
): string | null {
  if (!usage) return null;
  return `${String(usage.inputTokens)} tokens in, ${String(usage.outputTokens)} out`;
}

export function shortlistLine(retrieval: RetrievalResult): string {
  const { abilities, talents, terms } = retrieval;
  const from =
    terms.length > 0
      ? `search terms ${terms.map((t) => `"${t}"`).join(', ')}`
      : 'the cards you already hold';
  return `${String(abilities.length)} ability and ${String(talents.length)} talent candidates, from ${from}.`;
}
