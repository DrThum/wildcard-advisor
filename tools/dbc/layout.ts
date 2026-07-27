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
 * SkillCard.dbc (patch-M) — the player-facing card pool, 3,092 distinct spells.
 *
 * Field 5 carries family and grade in one token (`SKILL_CARD_TALENT_GOLDEN`).
 * `DEFAULT_NORMAL` is the empty string at offset 0 rather than a spelled-out
 * token, which is why the family parser cannot simply split on `_`.
 */
export const SKILL_CARD = {
  fieldCount: 12,
  entry: 3,
  spell: 4,
  familyGrade: 5,
  rarity: 8,
} as const;

/**
 * SkillLineAbility.dbc (patch-M) — the fallback route to a class for card
 * spells that `CharacterAdvancementData.json` does not mention.
 *
 * Derived by scanning full columns rather than a sample: field 0 is unique
 * across all 40,855 records (an id), every value of field 1 is a valid
 * `SkillLine.dbc` id, and every value of field 2 is a valid `Spell.dbc` id.
 * Where a spell appears in both this table and the advancement JSON, the class
 * they report agrees in every case checked.
 */
export const SKILL_LINE_ABILITY = {
  fieldCount: 14,
  id: 0,
  skillLine: 1,
  spell: 2,
  classMask: 4,
} as const;

/** SkillLine.dbc (patch-M) — names the lines SkillLineAbility points at. */
export const SKILL_LINE = {
  fieldCount: 56,
  id: 0,
  name: 3,
} as const;

/**
 * CharacterAdvancement.dbc (patch-M) — where the five Paths live.
 *
 * Read with `fieldCountFromRecordSize`: this table's header claims 179 fields
 * against a 692-byte record (= 173), and 173 is the count that lines every row
 * up. See `DbcOptions` and docs/dbc-findings.md.
 *
 * Field 1 is the advancement type: `Talent` (6,127 rows), empty (3,645),
 * `TalentAbility` (399), and `None` — which selects **exactly the five Paths**
 * and nothing else. That is the marker a Path extractor keys on, rather than
 * matching the string "Path of": the type column survives a rename and picks up
 * a sixth Path if a season adds one, whereas a name match does neither.
 *
 * Beware `getString()` here. Small ints in this table (1, 27) are valid string
 * block offsets, so a non-string field reads back as a plausible fragment
 * (`"bility"` from the middle of `"Ability"`). Check `isStringStart()` before
 * believing a string read from a field you have not confirmed.
 */
export const CHARACTER_ADVANCEMENT = {
  fieldCount: 173,
  /** `Talent` / `TalentAbility` / empty / `None`. `None` means Path. */
  type: 1,
  spell: 5,
  name: 47,
  icon: 64,
} as const;

/** The `type` value carried by the Paths, and by nothing else in the table. */
export const ADVANCEMENT_TYPE_PATH = 'None';

/**
 * SpellTags.dbc (patch-S) — Ascension's own semantic index over spells.
 *
 * Field 0 is a row id (unique across all 488,662 records), so the join key is
 * field 1. This is the richest categorical signal in the client: schools,
 * crowd-control kinds, roles, cooldowns, and specs, authored by the server
 * rather than inferred by us.
 */
export const SPELL_TAGS = {
  fieldCount: 3,
  id: 0,
  spell: 1,
  tag: 2,
} as const;

/**
 * SpellTagTypes.dbc (patch-S) — names for the 200 tag ids.
 *
 * Field 44 is a `Category: Name` label (`Crowd Control: Silence`); field 27 is
 * the bare name. The category prefix is what makes the tags usable, because
 * the bare names collide across categories (`Magic` is both an ability type
 * and a dispel type, `Frost` both a school and a Death Knight spec).
 */
export const SPELL_TAG_TYPES = {
  fieldCount: 61,
  id: 0,
  icon: 26,
  name: 27,
  qualifiedName: 44,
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
