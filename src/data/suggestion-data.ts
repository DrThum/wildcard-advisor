/**
 * The site's access to Ascension's aggregate player-pick data.
 *
 * Loaded as a hashed build asset, exactly like the catalog and for the same
 * reason -- 594 kB has no business in the JS bundle, and there is no backend to
 * fetch it from. See `catalog-data.ts`.
 *
 * ## What this is, and the one thing not to do with it
 *
 * Ascension aggregates what its players pick, and ships the result in the
 * client: which spells get picked alongside which, and how each spell's pickers
 * distribute across roles and stat priorities. It is real evidence about which
 * spells work together, and far better grounding than a language model's guess.
 *
 * But it is **main-mode data, not Wildcard data** (confirmed with the player --
 * the co-pick UI does not appear in Wildcard), it covers only ~38% of the card
 * pool, and the source file lags the daily-updated DBCs by months. So it is a
 * **soft prior**:
 *
 * - **Never a filter.** With 62% of the pool absent, a missing edge is absence
 *   of evidence, not evidence against a card. `coPickBoost` returns 0 for an
 *   unknown card so it can only ever *promote*, never demote.
 * - **Never asserted as mechanics.** "Commonly picked together by Ascension
 *   players" is honest. "These synergise" is not, and would be exactly the kind
 *   of unverifiable claim this project exists to avoid.
 */

export type RoleScores = readonly [damage: number, healer: number, tank: number];
export type StatScores = readonly [
  strength: number,
  agility: number,
  intellect: number,
  spirit: number,
];
export type CoPickEdge = readonly [spell: number, relevancy: number];

export interface SuggestionFile {
  readonly capturedAt: string;
  readonly sourceModifiedAt: string;
  readonly provenance: {
    readonly mode: 'main';
    readonly appliesToWildcard: false;
    readonly note: string;
  };
  readonly counts: Readonly<Record<string, number>>;
  /** Directed adjacency, descending relevancy. Do not symmetrise -- see above. */
  readonly coPicks: Readonly<Record<string, readonly CoPickEdge[]>>;
  readonly roles: Readonly<Record<string, RoleScores>>;
  readonly stats: Readonly<Record<string, StatScores>>;
}

const SUGGESTIONS_URL = new URL('../../data/suggestions.json', import.meta.url).href;

let cached: Promise<SuggestionFile> | undefined;

/**
 * Fetches and caches the suggestion data.
 *
 * Unlike the catalog this is enrichment, so a caller may legitimately choose to
 * proceed without it. It still rejects loudly rather than resolving to an empty
 * object: a silent fallback would make a degraded ranking indistinguishable
 * from a good one.
 */
export function loadSuggestions(): Promise<SuggestionFile> {
  cached ??= fetch(SUGGESTIONS_URL).then(async (res) => {
    if (!res.ok) {
      throw new Error(`suggestions fetch failed: ${res.status} ${res.statusText}`);
    }
    const data = (await res.json()) as SuggestionFile;
    if (!data.coPicks || Object.keys(data.coPicks).length === 0) {
      throw new Error(
        'suggestions loaded but hold no co-pick data; the build produced a bad artifact',
      );
    }
    return data;
  });
  return cached;
}

/**
 * Relevancy of `candidate` to a player already holding `held`, in 0..1.
 *
 * Normalised per source spell -- each spell's own top edge is 1.0 -- because
 * raw relevancy spans 1..607 and its magnitude tracks how *popular* the source
 * spell is, not how strong the association is. Without this, a card co-picked
 * with something popular would outrank a card that is the single most-picked
 * companion of something niche.
 *
 * Returns 0 when either spell is uncovered, which is the whole point: an
 * uncovered card is scored as neutral, never as bad.
 */
export function coPickBoost(
  suggestions: SuggestionFile,
  held: readonly number[],
  candidate: number,
): number {
  let best = 0;
  for (const spell of held) {
    const edges = suggestions.coPicks[String(spell)];
    if (!edges || edges.length === 0) continue;
    const top = edges[0]![1]; // sorted descending, so this is the per-spell max
    const hit = edges.find(([other]) => other === candidate);
    if (hit) best = Math.max(best, hit[1] / top);
  }
  return best;
}

/**
 * A card's role lean as fractions of its own total, or `null` when uncovered.
 *
 * Fractions rather than raw counts, so a rarely-picked card that is
 * overwhelmingly a tank pick is recognisable as one next to a popular card that
 * merely happens to have a high absolute tank count.
 */
export function roleLean(
  suggestions: SuggestionFile,
  spell: number,
): { damage: number; healer: number; tank: number } | null {
  const scores = suggestions.roles[String(spell)];
  if (!scores) return null;
  const total = scores[0] + scores[1] + scores[2];
  if (total === 0) return null;
  return { damage: scores[0] / total, healer: scores[1] / total, tank: scores[2] / total };
}
