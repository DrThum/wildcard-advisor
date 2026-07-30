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
 *
 * ## What the query cannot ask for
 *
 * Three things reach a shortlist without matching the text, and all three are
 * the same argument: a shortlist that cannot express a valid answer is worse
 * than a longer one. Form granters, because "Cat Form" is none of the words a
 * player types for a feral build. Gap fillers, because the prompt asks for only
 * 3-5 of the ten guaranteed abilities to be the build's axis and text
 * membership offers nothing else (see `addGapFillers`). And the utility lists,
 * for the watchlist, because a build's need for mana back has nothing to do
 * with what the player typed.
 */

import type { CatalogCard, CatalogFile } from '../data/catalog-data.ts';
import { coPickBoost, type SuggestionFile } from '../data/suggestion-data.ts';
import { cardScarcity, isStartingAbility } from '../domain/cards.ts';
import { cardThemes, type ThemeId } from '../domain/themes.ts';
import { variantFamily } from '../domain/requirements.ts';
import { cardUtilities, type UtilityId } from '../domain/utility.ts';
import { deriveBuildTheme, themeConflict, themeFit, type BuildTheme } from './theme.ts';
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

/**
 * How much sitting on the build's theme may move a card, as a fraction of the
 * top text score.
 *
 * Five times the co-pick prior and the largest term here, because unlike the
 * other two it is not a tie-break -- it is the difference between sixteen good
 * cards and a build. A frost talent that mentions frost only in passing should
 * outrank a stronger-scoring talent that has nothing to do with the loadout
 * around it, because the level grants are random and the slotted cards are the
 * only place coherence can come from.
 *
 * Still a prior, not a filter, and deliberately well under 1: a card the query
 * clearly matched better always stays ahead of an on-theme card it beat by more
 * than 0.25, and an off-theme card is never removed. That matters most for the
 * inferred case (see `deriveBuildTheme`), where the axis is the tool's guess --
 * a wrong guess costs some ordering, never a candidate.
 */
const THEME_WEIGHT = 0.25;

/**
 * The share of each group's shortlist reserved for on-theme cards, where enough
 * exist to fill it.
 *
 * A weight alone cannot deliver coherence, and raising it until it could would
 * wreck relevance. "Bleed-focused melee dps" is the case that proves it: the
 * incidental word "focused" is an exact name match for a dozen unrelated
 * talents (Focused Attacks, Focused Prayer, Focused Aim), which take the whole
 * talent shortlist at a text score of 1.0 while genuine bleed talents sit near
 * 0.3. No prior small enough to preserve relevance can close that gap, and one
 * large enough to close it would be a filter wearing a prior's clothes.
 *
 * So membership and ordering are separated. The prior orders; the quota
 * guarantees the model is *offered* enough on-theme cards to build a coherent
 * loadout from. That is a change to which cards the cut at `limit` discards, not
 * a new exclusion -- the shortlist was always a cut, and this decides it on the
 * axis the player asked about rather than on an accident of their phrasing.
 *
 * Half, not more: the rest of the list is what lets the model reject the theme
 * when the shortlist argues against it, which matters most when the theme was
 * inferred rather than named.
 */
const THEME_QUOTA = 0.5;

/**
 * Candidates in each utility list, per family.
 *
 * These are the cards offered for the *watchlist* — what a random grant is
 * worth if the dice produce it — not for the twelve slots. They are off-theme
 * by construction, so the list is smaller than the shortlists: it exists to
 * cover the handful of needs a build has beyond its axis, and a long one would
 * be a second shortlist competing with the first.
 */
const UTILITY_LIMIT = 18;

/**
 * Candidates any single need may contribute to a utility list.
 *
 * Without a cap the list is whatever need happens to be most common in the
 * catalog — `cooldown` matches 209 talents and `accuracy` 18, so a pure ranking
 * would return a page of cooldown talents and never mention hit rating. The cap
 * is what makes the list a *spread over needs* rather than a ranking, which is
 * the only shape that lets the model pick the needs this build actually has.
 */
const UTILITY_PER_NEED = 2;

/**
 * Need-covering cards added to each *ability* shortlist, beyond `limit`.
 *
 * The prompt asks for only 3–5 of the ten guaranteed abilities to be the
 * build's axis, and the other five to seven to cover what the axis leaves open
 * — survival, resource sustain, mobility, an interrupt, enough hit to land (see
 * `THEME_ABILITIES_MIN` in `advisor/prompt.ts`). The model can only do that with
 * cards it was shown, and the shortlist above cannot supply them: membership
 * there is decided by the text score, so for "a frost mage that freezes
 * everything" every ability on the list is a frost spell and the whole list
 * argues for the loadout the instruction exists to prevent.
 *
 * So these are injected the way form granters are, from the pool of cards
 * covering a need regardless of what the query matched, and for the same reason:
 * a shortlist that cannot express a valid answer is the failure, and a handful
 * of extra lines is the cheap fix. Six per group is enough to cover the gap
 * picks with room to choose between them, against ten guaranteed abilities.
 *
 * Abilities only, and deliberately. A talent modifies abilities the character
 * already holds, so an off-axis talent modifies cards this loadout mostly will
 * not have — the talent shortlist wants to be as on-axis as it can be, and the
 * off-axis needs are already served for talents by the watchlist lists.
 */
const GAP_FILLERS = 6;

/**
 * Gap fillers per need, counting what the shortlist already covers.
 *
 * The same argument as `UTILITY_PER_NEED`, applied to a list that is not empty
 * to begin with: the point is coverage across needs, and a need the on-theme
 * cards already supply twice does not want a third card spending a slot on it.
 * Seeding the count from the shortlist is what makes "if the axis cards already
 * supply it, spend the pick elsewhere" answerable from the list the model sees.
 */
const GAP_FILLER_PER_NEED = 2;

interface Doc {
  readonly card: CatalogCard;
  readonly tf: ReadonlyMap<string, number>;
  readonly length: number;
  /** Tag label by term, for explaining a hit back to the player and the model. */
  readonly tagTerms: ReadonlyMap<string, string[]>;
  /**
   * The card's coherence axes. Computed here rather than per query because it
   * is a fixed property of the card and involves regex over its whole tooltip --
   * once per card at load, not once per card per request.
   */
  readonly themes: readonly ThemeId[];
  /**
   * The general needs the card serves — accuracy, resource sustain, mobility.
   * Computed here for the same reason as `themes`, and orthogonal to them: a
   * card may carry both, either or neither.
   */
  readonly utilities: readonly UtilityId[];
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
    docs.push({
      card,
      tf,
      length,
      tagTerms,
      themes: cardThemes(card),
      utilities: cardUtilities(card),
    });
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
  /**
   * The coherence axes this card sits on, e.g. `['frost']` or
   * `['physical', 'shadow']` for one of Ascension's hybrid strikes. Empty means
   * neither Ascension's tags nor the card's text named one -- not that the card
   * is off-theme.
   */
  readonly themes: readonly ThemeId[];
  /**
   * The general needs this card serves, orthogonal to `themes`. Populated on
   * every candidate, not only the utility lists, because a card can be both
   * on-theme and a source of mana — and that is the best kind of pick.
   */
  readonly utilities: readonly UtilityId[];
  /** 1 if the card is on the build's theme, 0 otherwise. See `themeFit`. */
  readonly onTheme: number;
  /** The player marked this build-defining. It must survive into the loadout. */
  readonly required: boolean;
  /**
   * Added by `addGapFillers` to cover a need the shortlist left open, rather
   * than because the query matched it.
   *
   * A card can be both: one that matched the query and covers a need is in the
   * shortlist on its own merits and is never marked. So this says "here because
   * of what it covers", which is what the prompt has to tell the model and what
   * the UI would have to say to explain an off-theme card in a themed list.
   */
  readonly gapFiller: boolean;
}

export interface RetrievalResult {
  /** Abilities available at level 1: the only legal candidates to choose outright. */
  readonly startingAbilities: readonly Candidate[];
  /** Abilities that are not level-1 available, so they can only be slotted as cards. */
  readonly abilities: readonly Candidate[];
  readonly talents: readonly Candidate[];
  /**
   * Off-axis cards that serve a general need — accuracy, resource sustain,
   * mobility — for the **watchlist**, not for the twelve slots.
   *
   * Separate lists rather than a fourth section of the shortlist, because they
   * are selected on a different question. The shortlist answers "what is this
   * build made of"; these answer "what else is worth having if the dice offer
   * it". They are drawn from the whole pool regardless of whether the idea
   * matched them, which is the point: nothing in "a frost mage that freezes
   * everything" will ever retrieve a mana-regeneration talent, and the build
   * still wants one.
   *
   * Disjoint from the three shortlists above: a card already offered there is
   * not repeated here.
   */
  readonly utilityAbilities: readonly Candidate[];
  readonly utilityTalents: readonly Candidate[];
  /** Terms the query reduced to. Empty means the idea carried no usable signal. */
  readonly terms: readonly string[];
  /**
   * The axis this loadout is being built along, and where it came from.
   *
   * Part of the result rather than an internal detail because the prompt has to
   * ask the model to commit to it and the player deserves to know which axis was
   * chosen for them -- `source: 'inferred'` in particular is the tool's own
   * guess and must be presented as one.
   */
  readonly theme: BuildTheme;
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
  const utilityAbilities: Scored[] = [];
  const utilityTalents: Scored[] = [];
  /** Every form-granting card, whether or not the query matched it. */
  const formGranters: Scored[] = [];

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

    const entry = { ...scored, coPick, required: isRequired };

    // The utility pool is deliberately not gated on the query. A build's need
    // for mana back has nothing to do with the words the player typed, so
    // requiring a text match here would return exactly the cards the shortlist
    // already has and none of the ones it is missing.
    if (doc.utilities.length > 0) {
      if (isAbility) utilityAbilities.push(entry);
      else utilityTalents.push(entry);
    }

    // Collected before the text filter below for the same reason as the utility
    // pool: whether the loadout needs Cat Form is decided by the cards that get
    // shortlisted, not by whether the player typed the words "cat form".
    if (card.grantsForm) formGranters.push(entry);

    // With an idea to go on, the text decides membership and the prior only
    // reorders: a card the query never matched must not ride in on co-picks.
    // Without one, the prior is all there is, so it selects. A build-defining
    // card skips the question entirely -- it is in by the player's decision.
    if (!isRequired && (terms.length > 0 ? scored.text === 0 : coPick === 0)) continue;

    if (!isAbility) talents.push(entry);
    else if (isStartingAbility(card)) startingAbilities.push(entry);
    else abilities.push(entry);
  }

  // Inference sees the three shortlists only. The utility pool is off-axis by
  // construction and is most of the catalog, so letting it vote on the build's
  // theme would drown the signal it is meant to complement.
  const theme = buildTheme(terms, [startingAbilities, abilities, talents]);

  const ranked = {
    startingAbilities: rank(startingAbilities, limit, theme),
    abilities: rank(abilities, limit, theme),
    talents: rank(talents, limit, theme),
  };

  addFormGranters(ranked, formGranters, theme);

  // No build, no watchlist. An empty shortlist means the query said nothing the
  // catalog recognised, and a page of general-purpose utility cards would be an
  // answer to a question nobody asked.
  const empty =
    ranked.startingAbilities.length === 0 &&
    ranked.abilities.length === 0 &&
    ranked.talents.length === 0;

  // After the form granters, so a granted form counts as coverage the loadout
  // already has, and before `shortlisted`, so a card offered as a slottable gap
  // filler is not offered again as a lucky roll.
  if (!empty) addGapFillers(ranked, utilityAbilities, theme);

  const shortlisted = new Set(
    [...ranked.startingAbilities, ...ranked.abilities, ...ranked.talents].map((c) => c.card.spell),
  );

  return {
    terms,
    theme,
    ...ranked,
    utilityAbilities: empty ? [] : rankUtility(utilityAbilities, theme, shortlisted),
    utilityTalents: empty ? [] : rankUtility(utilityTalents, theme, shortlisted),
  };
}

/**
 * Picks the utility candidates for one family: best first, spread over needs.
 *
 * Ranked by the same priors as the shortlist, so a card that is *both* on the
 * build's axis and a source of mana leads — that is the pick with no cost. Text
 * score still counts where there is one, but most of this pool never matched the
 * query at all and sits at zero, which is expected rather than a defect.
 *
 * Then the per-need cap, and it is doing the real work. Ranking alone returns
 * the needs the catalog happens to be full of; the cap turns the list into
 * coverage, so every need the vocabulary knows about gets its two best cards in
 * front of the model and the model decides which needs this build actually has.
 * A card serving several needs counts against all of them, because it genuinely
 * covers all of them.
 *
 * Cards already on the shortlist are excluded: they are in the prompt once
 * already, and a second listing would spend tokens to say nothing.
 */
function rankUtility(
  scored: readonly Scored[],
  theme: BuildTheme,
  shortlisted: ReadonlySet<number>,
): Candidate[] {
  const eligible = scored.filter((s) => !shortlisted.has(s.doc.card.spell));
  const top = eligible.reduce((max, s) => Math.max(max, s.text), 0);

  const ranked = eligible
    .map((s) => toCandidate(s, top, theme))
    .sort((a, b) => priors(b) - priors(a));

  const used = new Map<UtilityId, number>();
  const chosen: Candidate[] = [];

  for (const candidate of ranked) {
    if (chosen.length >= UTILITY_LIMIT) break;
    if (!candidate.utilities.some((u) => (used.get(u) ?? 0) < UTILITY_PER_NEED)) continue;
    for (const u of candidate.utilities) used.set(u, (used.get(u) ?? 0) + 1);
    chosen.push(candidate);
  }

  return chosen;
}

/**
 * Settles the build's axis, once, across all three groups.
 *
 * Deliberately not per group: a frost loadout is frost in its abilities *and*
 * its talents, and letting each group choose its own axis would produce exactly
 * the incoherence this is meant to remove. Inference sees text scores normalised
 * within their group, because a raw BM25 score is only meaningful against its
 * own pool (see `rank`) and the talent pool routinely scores lower than the
 * ability pool for the same query.
 */
function buildTheme(terms: readonly string[], groups: readonly (readonly Scored[])[]): BuildTheme {
  const required = groups.flatMap((g) => g.filter((s) => s.required).map((s) => s.doc.themes));

  const scored = groups.map((group) => {
    const top = group.reduce((max, s) => Math.max(max, s.text), 0);
    return [...group]
      .sort((a, b) => b.text - a.text)
      .map((s) => ({ themes: s.doc.themes, score: top > 0 ? s.text / top : 0 }));
  });

  return deriveBuildTheme({ terms, required, groups: scored });
}

/**
 * Normalises text scores within a group and applies the three priors.
 *
 * Per-group normalisation because the three lists are chosen independently for
 * separate slots; a raw BM25 score is only meaningful relative to its own pool.
 *
 * Build-defining cards sort above everything and are never cut by `limit`. A
 * limit that would drop one is raised instead of honoured: `limit` exists to
 * keep the prompt affordable, and paying for a few more lines is strictly better
 * than shipping a shortlist that cannot express what the player asked for.
 *
 * All three priors are added to the normalised text score rather than applied as
 * separate sort keys, which bounds each one by construction: a card has to be
 * within a prior's weight of another on text before that prior can reorder them,
 * and none of them can pull a card past one the query clearly matched better.
 * The theme prior is the big one at `THEME_WEIGHT`, because coherence is the
 * point of the loadout rather than a tie-break; scarcity and co-picks stay small
 * for the reasons given at their own constants. Comparing scarcity here is
 * like-for-like -- the group is one slot type, and the normal and golden slots
 * draw from this one ranking rather than being ordered against each other (see
 * `rarityScarcity`).
 *
 * Nothing is dropped for being off-theme. The theme is at best a reading of the
 * player's words and at worst the tool's own inference, and a shortlist that
 * hid real cards on the strength of a guess would be the one failure mode this
 * module is built to prevent.
 */
/**
 * One scored document as a candidate, with its text score normalised against
 * `top` -- the best score in whichever list it is being ranked for. Raw BM25 is
 * only meaningful against its own pool, and the four lists are chosen
 * independently.
 */
/**
 * The three priors, summed onto the normalised text score.
 *
 * Adding rather than sorting by each in turn bounds every one of them by
 * construction: a card has to be within a prior's weight of another on text
 * before that prior can reorder them, so none can pull a card past one the query
 * clearly matched better. See each constant for why it is the size it is.
 */
function priors(c: Candidate): number {
  return (
    c.score + THEME_WEIGHT * c.onTheme + CO_PICK_WEIGHT * c.coPick + RARITY_WEIGHT * c.scarcity
  );
}

function toCandidate(s: Scored, top: number, theme: BuildTheme): Candidate {
  return {
    card: s.doc.card,
    score: top > 0 ? s.text / top : 0,
    matchedTerms: s.matchedTerms,
    matchedTags: s.matchedTags,
    coPick: s.coPick,
    scarcity: cardScarcity(s.doc.card),
    themes: s.doc.themes,
    utilities: s.doc.utilities,
    onTheme: themeFit(theme, s.doc.themes),
    required: s.required,
    gapFiller: false,
  };
}

/**
 * Keeps one card per variant family, the highest-ranked.
 *
 * Applied after the sort so the survivor is chosen by the ranking that already
 * ran: for a frost request the frost member leads on theme and the shadow reskin
 * is the one that goes. Choosing here rather than leaving it to the model is
 * what makes the saving real — the Lava Lash family alone has nine members, and
 * a shortlist spending nine lines on one spell is nine cards the model never
 * sees.
 *
 * A build-defining card is never removed and still claims its family, so a
 * player who names one gets that member and not a sibling. Two build-defining
 * cards from one family both survive: the player asked for both, and retrieval
 * is not the layer that argues with them.
 */
function collapseVariants(ranked: readonly Candidate[]): Candidate[] {
  const seen = new Set<string>();
  return ranked.filter((c) => {
    const family = variantFamily(c.card);
    const duplicate = seen.has(family);
    seen.add(family);
    return c.required || !duplicate;
  });
}

function rank(scored: readonly Scored[], limit: number, theme: BuildTheme): Candidate[] {
  const top = scored.reduce((max, s) => Math.max(max, s.text), 0);
  const requiredCount = scored.filter((s) => s.required).length;

  const ranked = collapseVariants(
    scored
      .map((s) => toCandidate(s, top, theme))
      .sort((a, b) => Number(b.required) - Number(a.required) || priors(b) - priors(a)),
  );

  const size = Math.max(limit, requiredCount);
  return applyThemeQuota(ranked, size).slice(0, size);
}

/**
 * Adds the cards that unlock the form-gated cards already shortlisted.
 *
 * Without this the gate is unsatisfiable rather than merely unsatisfied: a
 * request for a feral build retrieves Shred and Rake on text, Cat Form matches
 * none of the query's words, and the model is handed cards it cannot legally
 * pick together with no way to fix it. The validator would then drop every one
 * of them and the player would get an empty loadout for a perfectly good idea.
 *
 * These bypass `limit` for the same reason build-defining cards do — a handful
 * of extra lines is cheaper than a shortlist that cannot express a valid answer
 * — and only forms nothing already grants are added.
 */
function addFormGranters(
  ranked: {
    startingAbilities: Candidate[];
    abilities: Candidate[];
    talents: Candidate[];
  },
  granters: readonly Scored[],
  theme: BuildTheme,
): void {
  const shortlisted = [...ranked.startingAbilities, ...ranked.abilities, ...ranked.talents];
  const needed = new Set(shortlisted.flatMap((c) => c.card.requiresForms));
  if (needed.size === 0) return;
  for (const c of shortlisted) if (c.card.grantsForm) needed.delete(c.card.grantsForm);
  if (needed.size === 0) return;

  const top = granters.reduce((max, s) => Math.max(max, s.text), 0);
  const available = granters
    .map((s) => toCandidate(s, top, theme))
    .sort((a, b) => priors(b) - priors(a));
  const already = new Set(shortlisted.map((c) => c.card.spell));

  for (const form of needed) {
    const granter = available.find((c) => c.card.grantsForm === form && !already.has(c.card.spell));
    if (!granter) continue; // Dire Bear Form has no granting card in the pool.
    already.add(granter.card.spell);
    if (!granter.card.families.includes('DEFAULT')) ranked.talents.push(granter);
    else if (isStartingAbility(granter.card)) ranked.startingAbilities.push(granter);
    else ranked.abilities.push(granter);
  }
}

/**
 * Adds the abilities the build needs for reasons that are not its axis.
 *
 * The counterpart to `applyThemeQuota`, and the reason both are needed: the
 * quota guarantees the model is offered enough on-theme cards to build a
 * coherent loadout, and this guarantees it is offered enough off-theme ones to
 * build a *playable* one. Neither is expressible as a weight — these cards
 * score zero on the query by construction, so no prior can lift them, exactly
 * as with the utility lists and the form granters.
 *
 * Selection is coverage, not ranking. The `used` map starts from the needs the
 * group's shortlist already covers, so a build whose frost cards already slow
 * and shield gets fillers for the needs it is actually missing rather than two
 * more of what it has. Within that, the ordinary priors decide, which means an
 * on-theme card covering a need still leads — the pick that costs nothing.
 *
 * Two exclusions. Form-gated cards are skipped: a filler that costs a second
 * pick to unlock is not filling a gap, it is opening one. Variant siblings of a
 * card already in the group are skipped for the reason `collapseVariants` gives
 * — it is the same spell, and a second copy adds nothing.
 *
 * Appended rather than merged into the ranking, so "best match first" stays
 * true of the list the model reads: these matched nothing, and they belong
 * after the cards that did.
 */
function addGapFillers(
  ranked: {
    startingAbilities: Candidate[];
    abilities: Candidate[];
    talents: Candidate[];
  },
  pool: readonly Scored[],
  theme: BuildTheme,
): void {
  const top = pool.reduce((max, s) => Math.max(max, s.text), 0);
  // Wrong-school cards go last rather than out. A frost caster has no use for
  // Auto shot's ranged haste, but the pool for a given need can be thin, and a
  // card the theme data merely disagrees with is still a card — dropping it
  // could leave a need uncovered on the strength of a label. Demoting costs it
  // nothing when better options exist, which is the whole difference.
  const available = pool
    .map((s) => toCandidate(s, top, theme))
    .sort(
      (a, b) =>
        Number(themeConflict(theme, a.themes)) - Number(themeConflict(theme, b.themes)) ||
        priors(b) - priors(a),
    );

  const already = new Set(
    [...ranked.startingAbilities, ...ranked.abilities, ...ranked.talents].map((c) => c.card.spell),
  );

  // The two ability groups are filled separately because they are separate
  // slots: an ability that is not available at level 1 cannot be one of the four
  // chosen outright, however well it covers a need.
  for (const [group, starting] of [
    [ranked.startingAbilities, true],
    [ranked.abilities, false],
  ] as const) {
    const used = new Map<UtilityId, number>();
    const families = new Set<string>();
    for (const c of group) {
      for (const u of c.utilities) used.set(u, (used.get(u) ?? 0) + 1);
      families.add(variantFamily(c.card));
    }

    let added = 0;
    for (const candidate of available) {
      if (added >= GAP_FILLERS) break;
      const { card } = candidate;
      if (already.has(card.spell)) continue;
      if (isStartingAbility(card) !== starting) continue;
      if (card.requiresForms.length > 0) continue;
      if (families.has(variantFamily(card))) continue;
      if (!candidate.utilities.some((u) => (used.get(u) ?? 0) < GAP_FILLER_PER_NEED)) continue;

      for (const u of candidate.utilities) used.set(u, (used.get(u) ?? 0) + 1);
      families.add(variantFamily(card));
      already.add(card.spell);
      group.push({ ...candidate, gapFiller: true });
      added++;
    }
  }
}

/**
 * Promotes on-theme cards into the shortlist until they hold `THEME_QUOTA` of
 * it, if there are that many to promote.
 *
 * Works by promotion rather than by demotion so the guarantee is easy to state:
 * the best on-theme cards that missed the cut move up, each displacing the
 * weakest off-theme card that made it. Build-defining cards are untouchable --
 * they are the player's own decision and outrank any axis, including one derived
 * from them.
 *
 * Ordering is preserved throughout, so the promoted cards land in their proper
 * place by score rather than being tacked on at the end; the model reads the
 * list as "best match first" and that has to stay true.
 */
function applyThemeQuota(ranked: readonly Candidate[], size: number): Candidate[] {
  const target = Math.min(
    Math.floor(size * THEME_QUOTA),
    ranked.filter((c) => c.onTheme > 0).length,
  );
  if (target === 0 || ranked.length <= size) return [...ranked];

  const head = ranked.slice(0, size);
  const tail = ranked.slice(size);

  let shortfall = target - head.filter((c) => c.onTheme > 0).length;
  if (shortfall <= 0) return [...ranked];

  const promoted = new Set<Candidate>();
  for (const candidate of tail) {
    if (shortfall === 0) break;
    if (candidate.onTheme === 0) continue;
    promoted.add(candidate);
    shortfall--;
  }

  // Drop the weakest off-theme, non-required cards to make room -- as many as
  // were promoted, taken from the bottom of the head.
  const dropped = new Set<Candidate>();
  for (let i = head.length - 1; i >= 0 && dropped.size < promoted.size; i--) {
    const candidate = head[i]!;
    if (candidate.onTheme > 0 || candidate.required) continue;
    dropped.add(candidate);
  }

  const order = new Map(ranked.map((c, i) => [c, i]));
  return [...head.filter((c) => !dropped.has(c)), ...promoted].sort(
    (a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0),
  );
}
