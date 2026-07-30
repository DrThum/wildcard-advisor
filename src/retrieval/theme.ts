/**
 * Deciding what the build is *about*, so retrieval can rank for coherence.
 *
 * `domain/themes.ts` says what axes exist and which ones a card carries. This
 * module answers the other half: which axes *this request* is on. The two are
 * separate because the vocabulary is a fact about the game and the choice of
 * axis is a reading of the player.
 *
 * ## Three ways a theme is established, in descending order of authority
 *
 * 1. **The player said it.** "Frost burst" names frost. Nothing outranks this,
 *    and if they name two ("fire and frost") both stand -- a hybrid is a
 *    legitimate build and overriding it would be answering a different question
 *    than the one asked.
 * 2. **Their build-defining cards imply it.** They have already committed to
 *    those cards, so the axes those cards share are the axes the rest of the
 *    loadout has to support. Only themes carried by at least half the
 *    build-defining cards count -- one card in five contributing an axis is a
 *    coincidence, not a plan.
 * 3. **Inferred from what the query actually retrieved.** For an idea with no
 *    theme word in it ("a tanky bruiser"), the top-scoring cards usually agree
 *    about something, and committing to that beats leaving the loadout
 *    scattered. This is the only guessed case, so it is the strictest: one
 *    theme only, and only when it is clearly ahead.
 *
 * When none of the three speaks, there is no theme and ranking behaves exactly
 * as it did before. A guessed axis applied weakly is worse than none, because it
 * spends the prior on noise.
 */

import { THEME_ALIASES, themeGroup, type ThemeId } from '../domain/themes.ts';
import { tokenize } from './text.ts';

/**
 * How the theme was arrived at.
 *
 * Carried all the way to the prompt and the UI because the three cases deserve
 * different language: a theme the player named can be stated back as fact, and
 * an inferred one has to be offered as a choice the tool made on their behalf.
 */
export type ThemeSource = 'idea' | 'required' | 'inferred' | 'none';

export interface BuildTheme {
  /** The axes in play. Empty exactly when `source` is `none`. */
  readonly themes: readonly ThemeId[];
  readonly source: ThemeSource;
}

export const NO_THEME: BuildTheme = { themes: [], source: 'none' };

/**
 * Aliases run through the same stemmer as the index.
 *
 * Built once at module load. This is the join between the domain's plain-English
 * vocabulary and retrieval's term space, and it has to be this stemmer rather
 * than a copy of it -- `lightning` stems to `lightn`, and an alias list that
 * disagreed with the tokeniser by one rule would match nothing while looking
 * completely correct.
 */
const ALIAS_TERMS: ReadonlyMap<string, ThemeId[]> = (() => {
  const map = new Map<string, ThemeId[]>();
  for (const [id, aliases] of THEME_ALIASES) {
    for (const alias of aliases) {
      // Through `tokenize`, not `stem` alone, so an alias that the tokeniser
      // would drop entirely (too short, a stopword) is visibly absent here
      // rather than silently unmatchable.
      for (const term of tokenize(alias)) {
        const ids = map.get(term);
        if (ids) ids.push(id);
        else map.set(term, [id]);
      }
    }
  }
  return map;
})();

/**
 * Themes the player's own words name.
 *
 * Takes `tokenize()` output, and does not stem again: both sides of this lookup
 * have been through the tokeniser exactly once, and a second pass is not a
 * no-op ("powers" → "power" → "pow").
 */
export function themesFromTerms(terms: readonly string[]): ThemeId[] {
  const found = new Set<ThemeId>();
  for (const term of terms) {
    for (const id of ALIAS_TERMS.get(term) ?? []) found.add(id);
  }
  return [...found];
}

/**
 * Themes the build-defining cards agree on.
 *
 * "Agree" is the operative word: a card contributes an axis only if at least
 * half the build-defining cards carry it. With one card that is all of its
 * themes, which is right -- a single Froststrike card genuinely is both a frost
 * and a physical commitment, and the player should get both supported.
 */
function themesFromRequired(cards: readonly (readonly ThemeId[])[]): ThemeId[] {
  if (cards.length === 0) return [];
  const counts = new Map<ThemeId, number>();
  for (const themes of cards) {
    for (const id of themes) counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const quorum = Math.ceil(cards.length / 2);
  return [...counts].filter(([, n]) => n >= quorum).map(([id]) => id);
}

/** Cards to tally when inferring, per group, best text score first. */
const INFER_POOL = 20;

/** The leader must hold this share of all tallied weight to be a real signal. */
const INFER_MIN_SHARE = 0.15;

/** ...and must lead the runner-up by this factor, or the field is a tie. */
const INFER_MIN_LEAD = 1.2;

/**
 * ...and must be carried by at least this many cards.
 *
 * A share threshold alone is not enough, because share is relative: a query that
 * retrieves five cards at all can hand a theme 40% of the weight on the strength
 * of two of them. "A tanky character that can survive anything" did exactly
 * that, inferring Parry from a single card, and then the prompt would have told
 * the model to commit to an axis with nothing on it.
 */
const INFER_MIN_CARDS = 3;

export interface ScoredCard {
  /** The card's themes, as `cardThemes` computed them at index build. */
  readonly themes: readonly ThemeId[];
  /** Any positive relevance measure; only the ordering and ratios are used. */
  readonly score: number;
}

/**
 * The one axis the retrieved cards agree on, or none.
 *
 * Weighted by relevance rather than counted, so a theme carried by the three
 * best matches outweighs one carried by ten cards that barely scraped in. Both
 * thresholds have to clear: a leader that is merely first among fifteen
 * near-equal themes is noise, and applying a prior to noise is worse than
 * applying none.
 */
function inferTheme(groups: readonly (readonly ScoredCard[])[]): ThemeId[] {
  const weight = new Map<ThemeId, number>();
  const cards = new Map<ThemeId, number>();
  let total = 0;

  for (const group of groups) {
    for (const { themes, score } of group.slice(0, INFER_POOL)) {
      if (score <= 0) continue;
      for (const id of themes) {
        weight.set(id, (weight.get(id) ?? 0) + score);
        cards.set(id, (cards.get(id) ?? 0) + 1);
        total += score;
      }
    }
  }

  const ranked = [...weight].sort((a, b) => b[1] - a[1]);
  const [leader, runnerUp] = ranked;
  if (!leader || total === 0) return [];
  if ((cards.get(leader[0]) ?? 0) < INFER_MIN_CARDS) return [];
  if (leader[1] / total < INFER_MIN_SHARE) return [];
  if (runnerUp && leader[1] < runnerUp[1] * INFER_MIN_LEAD) return [];
  return [leader[0]];
}

export interface ThemeInput {
  /** The tokenised idea, as the index sees it. */
  readonly terms: readonly string[];
  /** Themes of the build-defining cards, one entry per card. */
  readonly required: readonly (readonly ThemeId[])[];
  /** Text-scored candidates per group, best first. Used only for inference. */
  readonly groups: readonly (readonly ScoredCard[])[];
}

/** Applies the three rules in order and reports which one spoke. */
export function deriveBuildTheme(input: ThemeInput): BuildTheme {
  const named = themesFromTerms(input.terms);
  if (named.length > 0) return { themes: named, source: 'idea' };

  const fromRequired = themesFromRequired(input.required);
  if (fromRequired.length > 0) return { themes: fromRequired, source: 'required' };

  const inferred = inferTheme(input.groups);
  if (inferred.length > 0) return { themes: inferred, source: 'inferred' };

  return NO_THEME;
}

/**
 * Does this card sit on the build's axis? Binary, not graded.
 *
 * With a single axis there is nothing to grade. With two named ones the player
 * asked for a hybrid, so a card on either is on theme and ranking one above the
 * other would quietly re-decide which half of the hybrid matters. A card with no
 * detected theme scores zero here and is never demoted for it -- absence of a
 * label is absence of evidence, and a third of the pool has no usable text to
 * label from.
 */
export function themeFit(theme: BuildTheme, themes: readonly ThemeId[]): number {
  if (theme.themes.length === 0) return 0;
  return theme.themes.some((t) => themes.includes(t)) ? 1 : 0;
}

/**
 * Does this card sit on a *different* school from the build's?
 *
 * The distinction `themeFit` cannot make: it scores an unlabelled card and a
 * card from the wrong school identically at zero, which is right for ranking
 * the shortlist — absence of a label is absence of evidence, and nothing is
 * dropped for being off-theme. But when retrieval is *choosing what to add* to a
 * list (see `addGapFillers`), the two are not the same. Auto shot is labelled
 * Physical and a frost caster will never fire it; Blink carries no label at all
 * and any build can use it. Offering the first ahead of the second is the one
 * case where the theme data has something to say about a card that is not on the
 * axis.
 *
 * Schools only, and both sides must have one. Bleed, poison and the mitigation
 * stats are not alternatives to a school — a bleed build is physical, and an
 * armor card conflicts with nothing — so a build with no school axis has no
 * school to conflict with and this is always false.
 */
export function themeConflict(theme: BuildTheme, themes: readonly ThemeId[]): boolean {
  const buildSchools = theme.themes.filter((t) => themeGroup(t) === 'school');
  if (buildSchools.length === 0) return false;
  const cardSchools = themes.filter((t) => themeGroup(t) === 'school');
  if (cardSchools.length === 0) return false;
  return !cardSchools.some((t) => buildSchools.includes(t));
}
