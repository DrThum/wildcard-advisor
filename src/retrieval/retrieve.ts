/**
 * Retrieval: 3,092 cards in, a few dozen candidates out.
 *
 * The whole catalog cannot go in a prompt, and stuffing it would be the wrong
 * shape even if it fit. This module narrows to a shortlist the model can reason
 * over, and it is the only place that decides *what the model gets to see* --
 * so a card missing from here can never be recommended, and a card present here
 * is guaranteed to exist on the server. That is the anti-confabulation
 * mechanism; the prompt layer only has to forbid inventing names.
 *
 * ## Why BM25 over a lexical index, and not embeddings
 *
 * There is no backend (see CLAUDE.md), so a semantic index would mean either
 * shipping an embedding model to the browser or spending an API round-trip per
 * query before the real one. BM25 over name + tags + description is free,
 * deterministic, testable, and rides on Ascension's own semantic tags -- which
 * are hand-curated and class-independent, exactly the shape this game needs.
 * Embeddings stay a live option once the prompt layer proves what retrieval is
 * actually missing.
 *
 * ## Inverse document frequency is load-bearing
 *
 * `Ability Type: Instant Cast` covers 2,358 of 3,092 cards and `Role: DPS`
 * covers 1,150, while `Crowd Control: Sap` covers one. Tag frequency spans two
 * orders of magnitude, so any scheme that counts tag matches equally is
 * dominated by the tags that say nothing. BM25's idf falls to zero for terms in
 * most of the corpus, which is precisely the correction needed -- it is not an
 * incidental detail of the algorithm choice.
 *
 * ## What must never narrow the pool
 *
 * **Class.** The game is classless; `class` is origin flavour. A query that
 * mentions "mage" ranks mage-flavoured cards higher -- that is the player's own
 * theme talking -- but nothing is ever excluded for its class.
 *
 * The only structural narrowing is into the three groups the loadout is made
 * of, because they are genuinely different slots: talents cannot fill ability
 * slots, and an ability that is not available at level 1 cannot be one of the
 * four chosen outright (see `isStartingAbility`). Each group needs its own
 * ranked list, or the group with the smallest pool comes back empty -- only 82
 * of 1,311 ability cards are level-1 available, so a single text-ranked ability
 * list would usually contain no legal starting pick at all.
 */

import type { CatalogCard, CatalogFile } from '../data/catalog-data.ts';
import { coPickBoost, type SuggestionFile } from '../data/suggestion-data.ts';
import { cardScarcity, isStartingAbility } from '../domain/cards.ts';
import { tokenize } from './text.ts';

/**
 * Field weights, as term-count multipliers.
 *
 * A card's name is the strongest signal that it *is* the thing the player named
 * ("Frost Nova"), tags are Ascension's own curated classification, and the
 * description is prose that mentions everything a spell touches. The ordering
 * matters more than the exact values.
 */
const WEIGHTS = { name: 4, tag: 3, description: 1 } as const;

/** Standard BM25 constants; nothing about this corpus argues for tuning them. */
const K1 = 1.2;
const B = 0.75;

/**
 * How much the player-pick prior may move a card, as a fraction of the top
 * text score.
 *
 * Small on purpose. The co-pick graph is main-mode data covering 38% of the
 * pool (see `suggestion-data.ts`), so it is allowed to break ties between cards
 * the text already likes, and not to promote a card the query never matched.
 */
const CO_PICK_WEIGHT = 0.1;

/**
 * How much card scarcity may move a card, as a fraction of the top text score.
 *
 * Half the co-pick weight, and deliberately the smallest prior here, because it
 * is the least selective one: the co-pick graph is silent for most cards, but
 * every card has a rarity, so this term applies to the whole shortlist at once.
 * A weight that merely *looked* small would still act as a standing thumb on
 * the scale for the 41% of the pool that is Epic or Legendary.
 *
 * At 0.05 it can only reorder cards already within 5% of each other on text --
 * a tie-break, which is what the player asked for. Rarity says a card is harder
 * to acquire, so a guaranteed slot spent on it is worth more; it says nothing
 * about the spell being better, and must never outrank fitting the idea.
 */
const RARITY_WEIGHT = 0.05;

interface Doc {
  readonly card: CatalogCard;
  readonly tf: ReadonlyMap<string, number>;
  readonly length: number;
  /** Tag label by term, for explaining a hit back to the player and the model. */
  readonly tagTerms: ReadonlyMap<string, string[]>;
}

export interface CardIndex {
  readonly docs: readonly Doc[];
  readonly df: ReadonlyMap<string, number>;
  readonly avgLength: number;
}

function addTerms(tf: Map<string, number>, terms: readonly string[], weight: number): number {
  for (const term of terms) tf.set(term, (tf.get(term) ?? 0) + weight);
  return terms.length * weight;
}

/**
 * Builds the searchable index. Roughly 3,000 documents of ~40 terms, so this is
 * milliseconds of work -- cheap enough to do once at page load and keep.
 */
export function buildIndex(catalog: CatalogFile): CardIndex {
  const docs: Doc[] = [];
  const df = new Map<string, number>();
  let totalLength = 0;

  for (const card of catalog.cards) {
    const tf = new Map<string, number>();
    const tagTerms = new Map<string, string[]>();

    let length = addTerms(tf, tokenize(card.name), WEIGHTS.name);
    for (const tag of card.tags) {
      const terms = tokenize(tag);
      length += addTerms(tf, terms, WEIGHTS.tag);
      for (const term of terms) {
        const labels = tagTerms.get(term);
        if (labels) labels.push(tag);
        else tagTerms.set(term, [tag]);
      }
    }
    length += addTerms(tf, tokenize(card.description), WEIGHTS.description);

    for (const term of tf.keys()) df.set(term, (df.get(term) ?? 0) + 1);
    totalLength += length;
    docs.push({ card, tf, length, tagTerms });
  }

  return { docs, df, avgLength: docs.length > 0 ? totalLength / docs.length : 0 };
}

/**
 * Inverse document frequency, floored at zero.
 *
 * This is Robertson's form, not Lucene's `log(1 + ...)` variant, and the
 * difference matters here. Lucene's stays positive however common a term is, so
 * `Instant Cast` (2,358 of 3,092 cards) would still contribute a little to
 * every card carrying it -- multiplied across a pool this skewed, "a little"
 * decides orderings. Robertson's goes negative past roughly half the corpus,
 * and the floor turns that into exactly zero: a ubiquitous tag is
 * uninformative, not evidence against, so it should move nothing at all.
 */
function idf(df: number, total: number): number {
  return Math.max(0, Math.log((total - df + 0.5) / (df + 0.5)));
}

export interface RetrievalQuery {
  /** The player's own words. May be empty if they only supplied cards. */
  readonly idea?: string;
  /**
   * Build-defining spells: cards the player has decided the build is about.
   *
   * These are guaranteed a place in their group's shortlist whatever they score,
   * because the loadout has to end up containing them -- a shortlist that omits
   * one makes it unpickable, and `parseAdvice` could then only report the
   * omission rather than fix it. They are also the co-pick source, which is what
   * makes "these are my must-haves, what goes with them?" a query with no idea
   * typed at all.
   */
  readonly required?: readonly number[];
  /** Candidates per group. A few dozen is the point of this module. */
  readonly limit?: number;
  /** Optional player-pick prior. Omitted means text scoring alone. */
  readonly suggestions?: SuggestionFile;
}

export interface Candidate {
  readonly card: CatalogCard;
  /** 0..1 within its group, top text hit = 1 before the co-pick tie-break. */
  readonly score: number;
  /** Query terms this card actually matched -- the evidence for the shortlist. */
  readonly matchedTerms: readonly string[];
  /** Tags that produced those matches, for the prompt to quote honestly. */
  readonly matchedTags: readonly string[];
  /** The co-pick prior's contribution, 0..1 before weighting. */
  readonly coPick: number;
  /**
   * Acquisition scarcity, 0..1 before weighting: `COMMON` 0, `LEGENDARY` 1.
   *
   * Reported so the prompt and the UI can say *why* one card outranked another
   * without re-deriving the rule, and so a caller can show the player which
   * picks are the hard ones to actually own.
   */
  readonly scarcity: number;
  /** The player marked this build-defining. It must survive into the loadout. */
  readonly required: boolean;
}

export interface RetrievalResult {
  /** Abilities available at level 1: the only legal candidates to choose outright. */
  readonly startingAbilities: readonly Candidate[];
  /** Abilities that are not level-1 available, so they can only be slotted as cards. */
  readonly abilities: readonly Candidate[];
  readonly talents: readonly Candidate[];
  /** Terms the query reduced to. Empty means the idea carried no usable signal. */
  readonly terms: readonly string[];
}

const DEFAULT_LIMIT = 30;

interface Scored {
  readonly doc: Doc;
  readonly text: number;
  readonly coPick: number;
  readonly matchedTerms: string[];
  readonly matchedTags: string[];
  readonly required: boolean;
}

function scoreDoc(
  index: CardIndex,
  doc: Doc,
  terms: readonly string[],
): Omit<Scored, 'coPick' | 'required'> {
  let text = 0;
  const matchedTerms: string[] = [];
  const matchedTags = new Set<string>();

  for (const term of terms) {
    const tf = doc.tf.get(term);
    if (!tf) continue;
    const weight = idf(index.df.get(term) ?? 0, index.docs.length);
    if (weight === 0) continue; // ubiquitous term: no signal, and no false "match"
    text +=
      (weight * (tf * (K1 + 1))) / (tf + K1 * (1 - B + (B * doc.length) / (index.avgLength || 1)));
    matchedTerms.push(term);
    for (const tag of doc.tagTerms.get(term) ?? []) matchedTags.add(tag);
  }

  return { doc, text, matchedTerms, matchedTags: [...matchedTags] };
}

/**
 * Ranks the pool against the player's idea and their build-defining cards.
 *
 * Two query modes, both legitimate:
 *
 * - **With an idea**, text scoring decides the shortlist and the co-pick prior
 *   only reorders within it.
 * - **With build-defining cards but no usable idea** ("these are my must-haves,
 *   what goes with them?"), there is no text to score, so the co-pick prior *is*
 *   the ranking. That is the one place it drives rather than nudges, and it is
 *   stated in the result via a zero `score` with a non-zero `coPick`, so a
 *   caller can caveat it honestly.
 *
 * With neither, it returns nothing rather than an arbitrary slice of the
 * catalog -- a shortlist with no reason behind it is worse than no shortlist.
 *
 * Build-defining cards bypass both filters and are ranked first in their group.
 * They are the one thing here that is not a ranking judgement: the player has
 * already decided, and retrieval's job is to make sure the decision is
 * expressible downstream.
 */
export function retrieve(index: CardIndex, query: RetrievalQuery): RetrievalResult {
  const terms = [...new Set(tokenize(query.idea ?? ''))];
  const required = query.required ?? [];
  const requiredSet = new Set(required);
  const limit = query.limit ?? DEFAULT_LIMIT;

  const startingAbilities: Scored[] = [];
  const abilities: Scored[] = [];
  const talents: Scored[] = [];

  for (const doc of index.docs) {
    const card = doc.card;

    const isAbility = card.families.includes('DEFAULT');
    const isTalent = card.families.includes('TALENT');
    if (!isAbility && !isTalent) continue; // LUCKY-only: not slottable

    const isRequired = requiredSet.has(card.spell);
    const scored = scoreDoc(index, doc, terms);
    // A card cannot be evidence for itself, and `required` is the co-pick source.
    const coPick =
      query.suggestions && !isRequired ? coPickBoost(query.suggestions, required, card.spell) : 0;

    // With an idea to go on, the text decides membership and the prior only
    // reorders: a card the query never matched must not ride in on co-picks.
    // Without one, the prior is all there is, so it selects. A build-defining
    // card skips the question entirely -- it is in by the player's decision.
    if (!isRequired && (terms.length > 0 ? scored.text === 0 : coPick === 0)) continue;

    const entry = { ...scored, coPick, required: isRequired };
    if (!isAbility) talents.push(entry);
    else if (isStartingAbility(card)) startingAbilities.push(entry);
    else abilities.push(entry);
  }

  return {
    terms,
    startingAbilities: rank(startingAbilities, limit),
    abilities: rank(abilities, limit),
    talents: rank(talents, limit),
  };
}

/**
 * Normalises text scores within a group and applies the co-pick tie-break.
 *
 * Per-group normalisation because the three lists are chosen independently for
 * separate slots; a raw BM25 score is only meaningful relative to its own pool.
 *
 * Build-defining cards sort above everything and are never cut by `limit`. A
 * limit that would drop one is raised instead of honoured: `limit` exists to
 * keep the prompt affordable, and paying for a few more lines is strictly better
 * than shipping a shortlist that cannot express what the player asked for.
 *
 * Both priors are added to the normalised text score rather than applied as
 * separate sort keys, which keeps them tie-breaks by construction: a card has to
 * be within `CO_PICK_WEIGHT + RARITY_WEIGHT` of another on text before either
 * can reorder them, and neither can pull a card past one the query clearly
 * matched better. Comparing scarcity here is like-for-like -- the group is one
 * slot type, and the normal and golden slots draw from this one ranking rather
 * than being ordered against each other (see `rarityScarcity`).
 */
function rank(scored: readonly Scored[], limit: number): Candidate[] {
  const top = scored.reduce((max, s) => Math.max(max, s.text), 0);
  const requiredCount = scored.filter((s) => s.required).length;

  const priors = (c: Candidate) =>
    c.score + CO_PICK_WEIGHT * c.coPick + RARITY_WEIGHT * c.scarcity;

  return scored
    .map((s) => ({
      card: s.doc.card,
      score: top > 0 ? s.text / top : 0,
      matchedTerms: s.matchedTerms,
      matchedTags: s.matchedTags,
      coPick: s.coPick,
      scarcity: cardScarcity(s.doc.card),
      required: s.required,
    }))
    .sort((a, b) => Number(b.required) - Number(a.required) || priors(b) - priors(a))
    .slice(0, Math.max(limit, requiredCount));
}
