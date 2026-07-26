/**
 * Extracts Ascension's own player-behaviour data into `data/suggestions.json`.
 *
 * Three files in the client's `Data/Content` carry aggregate statistics over
 * real player picks, keyed by spell id:
 *
 *   SpellToSpellSuggestionData.json  {PeopleWhoPick, AlsoPick, RelevancyScore}
 *   SpellToRoleSuggestionData.json   {Spell, DamageScore, HealerScore, TankScore}
 *   SpellToStatSuggestionData.json   {Spell, Strength/Agility/Intellect/Spirit}
 *
 * This is the closest thing to ground truth about which spells actually work
 * together that exists outside the game's own code, and it is worth far more
 * than letting a language model invent synergies. But it comes with a caveat
 * that has to travel with the data, which is why `provenance` is written into
 * the output file rather than living only in a comment:
 *
 * **It is main-mode data, not Wildcard data.** Confirmed with the player: the
 * "players who picked this also picked" UI appears in Ascension's main
 * classless mode and not in Wildcard. All 2,447 spells it covers appear in
 * `CharacterAdvancementData.json` (the main mode's pick index); only ~1,163 of
 * them are in the Wildcard card pool at all.
 *
 * So this is a **soft prior**. Two rules follow, and the retrieval layer must
 * honour both:
 *
 *  1. Never a filter. Coverage is 38% of the pool, so absence of an edge is
 *     absence of evidence, not evidence of a bad card. A card with no co-pick
 *     data must not be ranked below one that has it.
 *  2. Never asserted as fact. A recommendation may say "commonly picked
 *     together by Ascension players"; it may not say "these synergise" or
 *     imply the server implements an interaction between them.
 *
 * Scores are written raw rather than normalised. Magnitudes are wildly uneven
 * (co-pick relevancy spans 1..607, role scores are unbounded counts), and how
 * to normalise depends on the query -- that belongs to the retrieval layer, not
 * to the committed artifact. Baking in one normalisation would quietly discard
 * the information needed to choose a different one.
 */

import { readFileSync, statSync, writeFileSync } from 'node:fs';

const DEFAULT_CONTENT = '/mnt/c/Games/ascension-live/Data/Content';
const DEFAULT_CATALOG = 'data/catalog.json';
const DEFAULT_OUT = 'data/suggestions.json';

// --------------------------------------------------------------------------
// Source shapes
// --------------------------------------------------------------------------

interface CoPickRow {
  readonly PeopleWhoPick: number;
  readonly AlsoPick: number;
  readonly RelevancyScore: number;
}

interface RoleRow {
  readonly Spell: number;
  readonly DamageScore: number;
  readonly HealerScore: number;
  readonly TankScore: number;
}

interface StatRow {
  readonly Spell: number;
  readonly StrengthScore: number;
  readonly AgilityScore: number;
  readonly IntellectScore: number;
  readonly SpiritScore: number;
}

// --------------------------------------------------------------------------
// Output shape
// --------------------------------------------------------------------------

/**
 * Raw affinity counts, in fixed order so the file stays compact: a keyed object
 * per spell would roughly triple the size for no added meaning.
 */
export type RoleScores = readonly [damage: number, healer: number, tank: number];
export type StatScores = readonly [
  strength: number,
  agility: number,
  intellect: number,
  spirit: number,
];

/** One directed edge target: the co-picked spell and its raw relevancy score. */
export type CoPickEdge = readonly [spell: number, relevancy: number];

export interface SuggestionFile {
  readonly capturedAt: string;
  readonly sourceModifiedAt: string;
  /** Travels with the data so no consumer can lose the caveat. See file header. */
  readonly provenance: {
    readonly mode: 'main';
    readonly appliesToWildcard: false;
    readonly note: string;
  };
  readonly counts: Readonly<Record<string, number>>;
  /**
   * Co-pick adjacency, keyed by the spell that was picked, sorted by descending
   * relevancy. **Directed**: only 13,950 of 53,473 in-pool edges are reciprocal,
   * so "people who pick A also pick B" genuinely does not imply the reverse.
   * Do not symmetrise this.
   */
  readonly coPicks: Readonly<Record<string, readonly CoPickEdge[]>>;
  readonly roles: Readonly<Record<string, RoleScores>>;
  readonly stats: Readonly<Record<string, StatScores>>;
}

// --------------------------------------------------------------------------
// Build
// --------------------------------------------------------------------------

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/**
 * Restricted to the card pool on both ends. The advisor can only ever recommend
 * a slottable card, so an edge pointing at a spell outside the pool is noise --
 * and a role score for such a spell is a row the site would never look up. The
 * dropped counts are reported so a coverage regression after a season change is
 * visible rather than silent.
 */
export function buildSuggestions(contentDir: string, catalogPath: string): SuggestionFile {
  const catalog = readJson<{ cards: readonly { spell: number }[] }>(catalogPath);
  const pool = new Set(catalog.cards.map((c) => c.spell));
  if (pool.size === 0) {
    throw new Error(`${catalogPath} contains no cards; build the catalog first`);
  }

  const coPickPath = `${contentDir}/SpellToSpellSuggestionData.json`;
  const coPickRows = readJson<readonly CoPickRow[]>(coPickPath);
  const roleRows = readJson<readonly RoleRow[]>(`${contentDir}/SpellToRoleSuggestionData.json`);
  const statRows = readJson<readonly StatRow[]>(`${contentDir}/SpellToStatSuggestionData.json`);

  const counts: Record<string, number> = {
    poolSize: pool.size,
    coPickRowsRead: coPickRows.length,
    coPickEdgesKept: 0,
    coPickEdgesDroppedOutOfPool: 0,
    spellsWithCoPicks: 0,
    roleRowsRead: roleRows.length,
    roleRowsKept: 0,
    statRowsRead: statRows.length,
    statRowsKept: 0,
  };

  const edges = new Map<number, CoPickEdge[]>();
  for (const row of coPickRows) {
    if (!pool.has(row.PeopleWhoPick) || !pool.has(row.AlsoPick)) {
      counts.coPickEdgesDroppedOutOfPool!++;
      continue;
    }
    const list =
      edges.get(row.PeopleWhoPick) ?? edges.set(row.PeopleWhoPick, []).get(row.PeopleWhoPick)!;
    list.push([row.AlsoPick, row.RelevancyScore]);
    counts.coPickEdgesKept!++;
  }

  const coPicks: Record<string, readonly CoPickEdge[]> = {};
  for (const [spell, list] of [...edges].sort((a, b) => a[0] - b[0])) {
    list.sort((a, b) => b[1] - a[1] || a[0] - b[0]);
    coPicks[String(spell)] = list;
  }
  counts.spellsWithCoPicks = edges.size;

  const roles: Record<string, RoleScores> = {};
  for (const row of roleRows) {
    if (!pool.has(row.Spell)) continue;
    roles[String(row.Spell)] = [row.DamageScore, row.HealerScore, row.TankScore];
    counts.roleRowsKept!++;
  }

  const stats: Record<string, StatScores> = {};
  for (const row of statRows) {
    if (!pool.has(row.Spell)) continue;
    stats[String(row.Spell)] = [
      row.StrengthScore,
      row.AgilityScore,
      row.IntellectScore,
      row.SpiritScore,
    ];
    counts.statRowsKept!++;
  }

  // A total miss means the join key changed, which is exactly the failure this
  // project has to catch loudly rather than ship as a thin artifact.
  if (counts.coPickEdgesKept === 0 || counts.roleRowsKept === 0) {
    throw new Error(
      `no suggestion rows joined to the card pool (${counts.coPickEdgesKept} edges, ` +
        `${counts.roleRowsKept} role rows). The suggestion files key on Spell.dbc ids; ` +
        `if that changed, the join is wrong.`,
    );
  }

  return {
    capturedAt: new Date().toISOString(),
    sourceModifiedAt: statSync(coPickPath).mtime.toISOString(),
    provenance: {
      mode: 'main',
      appliesToWildcard: false,
      note:
        "Aggregate pick statistics from Ascension's main classless mode, not " +
        'Wildcard (confirmed with the player). Use as a soft prior only: never ' +
        'as a filter, and never stated as a mechanical interaction.',
    },
    counts,
    coPicks,
    roles,
    stats,
  };
}

// --------------------------------------------------------------------------
// CLI
// --------------------------------------------------------------------------

function arg(flag: string, fallback: string): string {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

function main(): void {
  const out = arg('--out', DEFAULT_OUT);
  const suggestions = buildSuggestions(
    arg('--content', DEFAULT_CONTENT),
    arg('--catalog', DEFAULT_CATALOG),
  );
  writeFileSync(out, JSON.stringify(suggestions, null, 0));

  const { counts } = suggestions;
  const pct = (n: number) => `${((n / counts.poolSize!) * 100).toFixed(0)}%`;
  console.log(`wrote ${out}`);
  console.log(`  co-pick edges kept:    ${counts.coPickEdgesKept} (of ${counts.coPickRowsRead})`);
  console.log(`  dropped, out of pool:  ${counts.coPickEdgesDroppedOutOfPool}`);
  console.log(
    `  cards with co-picks:   ${counts.spellsWithCoPicks} / ${counts.poolSize} (${pct(counts.spellsWithCoPicks!)})`,
  );
  console.log(`  role scores kept:      ${counts.roleRowsKept} (of ${counts.roleRowsRead})`);
  console.log(`  stat scores kept:      ${counts.statRowsKept} (of ${counts.statRowsRead})`);
  console.log(`  source modified:       ${suggestions.sourceModifiedAt}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
