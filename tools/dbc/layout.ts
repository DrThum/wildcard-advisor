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

  /**
   * Shapeshift form mask, as a uint64 split across two fields.
   *
   * Derived by looking for a column where the Cat Form abilities agree, the Bear
   * Form abilities agree differently, and unrelated casters agree with neither:
   * field 12 gives Shred/Rake/Rip = 0x1 and Maul/Enrage/Demoralizing Roar =
   * 0x90. Decoding bit *n* as form *n+1* against `SpellShapeshiftForm.dbc` then
   * names those 1 (Cat), and 5 + 8 (Bear + Dire Bear), and reads every other
   * mask in the pool sensibly too — Revenge and Shield Slam as Defensive Stance,
   * Garrote and Ambush as Stealth, Starfire and Hurricane as Moonkin Form.
   *
   * The high half matters: Ascension's `Tree of Wrath` is form 48, which lands
   * in field 13 and is the only value that column takes.
   */
  stances: 12,
  stancesHigh: 13,

  /**
   * Forms the spell may *not* be used in, same uint64 split.
   *
   * Confirmed on cases that are unambiguous from the game's own text: the rogue
   * openers exclude the druid forms (0x9f = Cat, Tree, Travel, Aquatic, Bear,
   * Dire Bear) and the healing spells exclude Shadowform and Moonkin Form
   * (0x48000000). Not currently extracted — a card the player cannot use *in a
   * form they are not in* restricts nothing — but recorded so the next reader
   * does not re-derive it.
   */
  stancesExclude: 14,
  stancesExcludeHigh: 15,

  /**
   * Attribute mask whose bit 19 flips the meaning of `stances`.
   *
   * This is the field that makes the stance mask usable. Without it the mask is
   * ambiguous: Shred lists Cat Form because it is unusable outside it, but
   * Fireball lists Metamorphosis and Holy Light lists Spirit of Redemption, and
   * neither of those is a requirement — they are forms the spell is *also*
   * allowed in, which is the opposite claim.
   *
   * Bit 19 separates the two groups perfectly. It is clear on every spell whose
   * mask is a genuine requirement (Shred, Rake, Rip, Maul, Enrage, Revenge,
   * Shield Slam, Garrote, Ambush, Cheap Shot) and set on every spell whose mask
   * is a permission (Fireball, Renew, Holy Light, Power Word: Shield, Starfire,
   * Hurricane, Rejuvenation, Corruption). Read the mask as a requirement only
   * when this bit is clear; `STANCES_ARE_PERMISSIVE` is that bit.
   */
  attributesEx2: 6,

  /**
   * Equipped-item gate: item class, then a mask of subclasses within it.
   *
   * `equippedItemClass` takes exactly three values across the card pool: -1 (no
   * requirement, 2,719 cards), 2 (a weapon, 348) and 4 (armor, 25 — all of them
   * shields). The subclass mask decodes against `ItemSubClass.dbc` and lands on
   * the nose every time: Thrust = 0x40 = Polearms, Backstab and Mutilate =
   * 0x8000 = Daggers, Aimed Shot = 0x4000c = Bows + Guns + Crossbows, Shield
   * Bash = class 4 bit 6 = Shields. A zero mask means any subclass of the class.
   */
  equippedItemClass: 68,
  equippedItemSubClassMask: 69,

  /**
   * Per-effect aura type and its parameter, for the three spell effects.
   *
   * Only used to find which card grants which shapeshift form, which cannot be
   * done by name: Ascension leaves form 1's name blank in
   * `SpellShapeshiftForm.dbc`, and form 1 is Cat Form — the single most
   * load-bearing entry in the table. Reading it off the effects instead is exact:
   * every known form-granting card carries aura `SHAPESHIFT_AURA` with its own
   * form id in the matching misc value (Cat Form -> 1, Bear Form -> 5, Moonkin
   * Form -> 31, Travel Form -> 3, Aquatic Form -> 4, Ghost Wolf -> 16,
   * Shadowform -> 28).
   */
  effectAura: [95, 96, 97],
  effectMiscValue: [110, 111, 112],
} as const;

/** `SPELL.attributesEx2` bit 19: the stance mask permits rather than requires. */
export const STANCES_ARE_PERMISSIVE = 1 << 19;

/** `SPELL.effectAura` value that puts the character into a shapeshift form. */
export const SHAPESHIFT_AURA = 36;

/**
 * SpellShapeshiftForm.dbc (patch-S) — names the 61 forms the stance mask indexes.
 *
 * Field 0 is the form id (1..63, with gaps) and field 2 its name. Beware field
 * 0: the mask indexes forms from 1, so bit *n* is form *n+1*.
 *
 * Form 1's name is the empty string in Ascension's copy. Do not read that as a
 * missing form — it is Cat Form, established through the granting card's
 * shapeshift effect rather than through this table.
 */
export const SPELL_SHAPESHIFT_FORM = {
  fieldCount: 35,
  id: 0,
  name: 2,
} as const;

/**
 * ItemSubClass.dbc (patch-M) — names the bits of `equippedItemSubClassMask`.
 *
 * Keyed by (class, subclass): field 0 is the item class, field 1 the subclass,
 * field 27 the display name (`One-Handed Axes`). Field 10 carries a shorter
 * name and is the fallback; a weapon subclass with neither is not something the
 * extractor should invent a label for.
 */
export const ITEM_SUB_CLASS = {
  fieldCount: 44,
  itemClass: 0,
  subClass: 1,
  shortName: 10,
  name: 27,
  /**
   * Handedness. Value 2 partitions the weapon subclasses exactly into the
   * two-handers — Two-Handed Axes/Maces/Swords/Exotics, Polearms, Staves,
   * Spears, Fishing Poles — and nothing else. Everything the player can hold in
   * one hand, plus the ranged subclasses, takes 0 or 1.
   *
   * Ranged sitting on the not-two-handed side is correct rather than a
   * near-miss: a bow occupies the ranged slot, so it never competes with a
   * second one-hander. That is what makes this column the right test for
   * whether a card rules out dual wielding.
   */
  handedness: 9,
} as const;

/** `ITEM_SUB_CLASS.handedness` value that marks a subclass two-handed. */
export const TWO_HANDED = 2;

/** The two `equippedItemClass` values the card pool actually uses. */
export const ITEM_CLASS_WEAPON = 2;
export const ITEM_CLASS_ARMOR = 4;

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
