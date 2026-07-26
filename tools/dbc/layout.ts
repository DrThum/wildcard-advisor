/**
 * Field layouts for Ascension's DBC tables.
 *
 * These are NOT copied from published 3.3.5a documentation. They were derived
 * from Ascension's own client with `pnpm dbc:probe` and then verified against
 * the stock client: of 49,807 spell ids present in both, 49,136 (98.7%) have
 * byte-identical names at field 136, which is not something a wrong offset
 * produces. See docs/dbc-findings.md for the full derivation.
 *
 * The verification matters because Ascension does change data: 671 shared
 * spells are renamed (spell 2050 is "Lesser Heal" in the stock client and
 * "Greater Heal" in Ascension's). Only the *layout* is stock; the contents
 * are not, so never answer a question about this server from general WoW
 * knowledge.
 */

/**
 * WotLK stores a localized string as 16 locale slots followed by one flags
 * column. Only the enUS slot (the first) is populated in this client, so the
 * block's base index is the field to read.
 */
export const LOCALE_BLOCK_SIZE = 17;

/** Spell.dbc — 234 fields, confirmed identical in stock and Ascension clients. */
export const SPELL = {
  fieldCount: 234,
  id: 0,
  name: 136,
  rank: 153,
  description: 170,
  tooltip: 187,
} as const;

/**
 * Guards against silently reading a table whose shape is not what we derived
 * against. A future Ascension patch that adds a column would otherwise shift
 * every offset and produce plausible-looking nonsense.
 */
export function assertFieldCount(actual: number, expected: number, table: string): void {
  if (actual !== expected) {
    throw new Error(
      `${table}: expected ${expected} fields but found ${actual}. The client layout ` +
        `has changed -- re-derive it with 'pnpm dbc:probe' before trusting any extraction.`,
    );
  }
}
