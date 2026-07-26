# DBC findings — Ascension client, 2026-07-26

Derivation notes for the client data layer. Re-run the commands here if a new
season or a client patch invalidates anything.

## Where the DBCs live

Client: `/mnt/c/Games/ascension-live/Data` — 65 archives plus 11 under `enUS/`,
44 GB total. Only **7** contain `DBFilesClient` entries:

| Archive                 | DBC files | Role                                      |
| ----------------------- | --------: | ----------------------------------------- |
| `enUS/locale-enUS.MPQ`  |       224 | stock base                                |
| `enUS/patch-enUS.MPQ`   |       168 | stock patch                               |
| `enUS/patch-enUS-2.MPQ` |       139 | stock patch                               |
| `enUS/patch-enUS-3.MPQ` |       111 | stock patch (last vanilla `Spell.dbc`)    |
| `patch-M.MPQ`           |       288 | **Ascension** — talents, skills, classes  |
| `patch-S.MPQ`           |        48 | **Ascension** — spell support tables      |
| `patch-T.MPQ`           |         1 | **Ascension** — `Spell.dbc`, nothing else |

The other 69 archives hold art, audio, and maps. Extracting everything would
cost 44 GB for no benefit.

### Priority

Ascension's client uses multi-character patch suffixes (`patch-CA`, `patch-CHA`)
which the stock 3.3.5a loader does not scan, so its load order cannot be read
off documented client behaviour. It does not matter for DBCs: no two of the
three Ascension archives above contain the same table, and each shadows the
stock copy. `patch-T`'s sole file is the authoritative `Spell.dbc`.

If a future patch puts the same table in two Ascension archives, this
assumption breaks and precedence has to be established before extracting.

## Extraction

Uses `smpq` (StormLib CLI, `apt install smpq`). Do not hand-roll an MPQ reader:
encrypted hash/block tables, five compression codecs, and sector tables are a
solved problem and getting them subtly wrong is silent data corruption.

Files land in `client/<archive>/DBFilesClient/` (gitignored, 1.1 GB).

## Spell.dbc

|                    |  Stock |        Ascension |
| ------------------ | -----: | ---------------: |
| Records            | 49,839 |      **208,727** |
| Fields             |    234 |          **234** |
| String block       | 2.3 MB |          13.3 MB |
| File size          |  49 MB |           208 MB |
| Modified timestamp |      — | 2026-07-26 04:15 |

**The schema is unchanged — only rows were added.** 158,920 spell ids exist only
in Ascension's client.

The timestamp is the same day this was captured, so the client tracks the live
season. Wildcard's content is in the client, not server-side only.

### Confirmed field layout

Derived with `pnpm dbc:probe`, not from a wiki:

| Field | Meaning       |
| ----- | ------------- |
| 0     | `Id`          |
| 136   | `Name` (enUS) |
| 153   | `Rank` (enUS) |
| 170   | `Description` |
| 187   | `ToolTip`     |

The four localized-string blocks are 17 fields wide (16 locale slots + flags),
spaced exactly 17 apart, and only the first slot of each is populated. The
unused slots all hold the same sentinel values (`20`, `16712190`), which is what
makes the block boundaries obvious in a probe.

Verified end to end: 49,136 of the 49,807 shared ids (98.7%) have byte-identical
names between the stock and Ascension clients.

### Ascension changes stock data

The remaining 671 shared ids are renamed. Examples:

| Id   | Stock           | Ascension                  |
| ---- | --------------- | -------------------------- |
| 2050 | `Lesser Heal`   | `Greater Heal`             |
| 475  | `Remove Curse`  | `Dispel Curse`             |
| 1098 | `Enslave Demon` | `Temporary Enslaved Demon` |

Treat every mechanical claim about this server as needing verification against
extracted data.

## Probing caveat

The first probe classified ~100 of 234 fields as strings. False positives: with
a 13 MB string block, most small integers land _inside_ some string and decode
to readable text. Requiring the offset to be a string **boundary** (preceding
byte is NUL) cut it to 2. `DbcTable.isStringStart` exists for this reason —
printability alone is not evidence of a string field.

## Skill cards — the player-facing pool

`SkillCard.dbc` (`patch-M`, 7,610 records x 12 fields) is the authoritative
table for cards slotted at prestige. Its string block is only 281 bytes because
every column is an enum token.

| Field | Meaning                                       |
| ----- | --------------------------------------------- |
| 3     | item entry (matches `Entry` in SkillCardData) |
| 4     | spell id                                      |
| 5     | family + grade token                          |
| 8     | rarity                                        |

Field 5 values, with record counts:

| Token                            | Records |
| -------------------------------- | ------: |
| `""` (offset 0 = DEFAULT_NORMAL) |   1,490 |
| `SKILL_CARD_DEFAULT_GOLDEN`      |   1,490 |
| `SKILL_CARD_TALENT_NORMAL`       |   1,750 |
| `SKILL_CARD_TALENT_GOLDEN`       |   1,750 |
| `SKILL_CARD_LUCKY_NORMAL`        |     565 |
| `SKILL_CARD_LUCKY_GOLDEN`        |     565 |

`DEFAULT_NORMAL` is encoded as string offset 0 (the empty string) rather than a
spelled-out token. Its 1,490 records pair exactly with `DEFAULT_GOLDEN`, which
is how the pairing was confirmed.

Distinct spells per family: DEFAULT 1,311 · TALENT 1,750 · LUCKY 565 —
**3,092 in the union**.

That 3,092 is the number that matters. It is the set of spells a player can
ever guarantee, against 208,727 rows in `Spell.dbc`. The catalog should be
built from the card pool outward, not by filtering `Spell.dbc` down.

Rarity (field 8): `COMMON` 1,546 · `UNCOMMON` 666 · `RARE` 2,426 · `EPIC` 1,948
· `LEGENDARY` 1,024.

### Verified against real cards

The player named four cards they have slotted. All four resolve correctly, and
the join is **unambiguous in every case**:

| Card               | Spell ids with that name | In card pool | Family    | Expected  |
| ------------------ | -----------------------: | -----------: | --------- | --------- |
| `Cryotherapist`    |                        4 |            1 | `TALENT`  | talent ✓  |
| `Endless Flames`   |                        2 |            1 | `TALENT`  | talent ✓  |
| `Void Multi-shot`  |                        9 |            1 | `DEFAULT` | ability ✓ |
| `Cloudburst Totem` |                        6 |            1 | `DEFAULT` | ability ✓ |

**Spell names are not unique in `Spell.dbc`** — up to nine ids share one name —
but exactly one is ever in the card pool. So `SkillCard.dbc` is not merely a
filter, it is what disambiguates a name to a single spell id. Resolving a card
name against `Spell.dbc` alone would pick the wrong row most of the time.

This also independently confirms that string offset 0 means `DEFAULT_NORMAL`:
Void Multi-shot reports grades `NORMAL+GOLDEN`, with NORMAL coming from the
empty-string token.

### Confirmed rules

- Slots are **3 normal + 3 golden abilities, and independently 3 normal + 3
  golden talents** — twelve cards, not six.
- Level cap is **60**. Not WotLK's 80, and not the 100 that
  `CharacterAdvancementData.json` `RequiredLevel` values reach.
- A build also starts with **4 abilities chosen outright** at prestige, before
  levelling. So a finished build holds **30 abilities** (4 chosen + 26 even-level
  grants) and **25 talents**. Counting only the level grants undercounts
  abilities by 4 — `buildTotals()` is the function to use, not `grantsByLevel()`.

### Open questions on cards

- `LUCKY` is a third family the player does not recognise, likely a removed
  feature. Its 565 spells **overlap** the other families rather than forming a
  separate pool (Cloudburst Totem is both `DEFAULT` and `LUCKY`), so it is not a
  separate card type so much as a leftover marker. `isSlottable` excludes it.
- `SealedCardCosts.dbc` (9.9 KB) is unexamined.

## `Content/*.json` — structured data, no DBC parsing needed

`/mnt/c/Games/ascension-live/Data/Content/` holds Ascension's own data as plain
JSON. This was an unexpected find and it changes the extraction strategy: prefer
these over DBC parsing wherever they cover the same ground.

- `CharacterAdvancementData.json` (23,709 records) — the richest source. Fields
  include `Name`, `Class`, `Tab`, `Type`, `Icon`, `RequiredLevel`, `Spells[]`,
  `Quality`, and crucially **`Quality_Random` / `AECost_Random` / `TECost_Random`**.
  The `_Random` variants almost certainly describe Wildcard mode, since the
  rarity spread differs sharply from the non-random one:

  | Quality   | `Quality` | `Quality_Random` |
  | --------- | --------: | ---------------: |
  | Normal    |    21,143 |           12,038 |
  | Rare      |       376 |            2,746 |
  | Uncommon  |       166 |            2,695 |
  | Epic      |       416 |            2,446 |
  | Legendary |        85 |            2,261 |
  | Poor      |     1,523 |            1,523 |

- `Type` distribution: `Trait` 11,657 · `Ability` 6,953 · `Talent` 4,522 ·
  `TalentAbility` 573. Ability/Talent is the split Wildcard grants alternate
  between.
- `SkillCardData.json` (49,670 records: `Entry`, `Spell`, `IsGolden`, `IsLucky`)
  is a second view of the card system, but it resolves mostly to `Trait` rows,
  so it is **not** interchangeable with `SkillCard.dbc`. Prefer the DBC.
- Also present: `SpellRankData.json`, `TradeSkillRecipeData.json`,
  `SpellToSpellSuggestionData.json` (11 MB of spell synergy hints — likely
  valuable for build advice later).

### Classes are not the vanilla ten

`CharacterAdvancementData.json` has **44** classes: the classic names, a parallel
`Reborn*` family, and customs (`Chronomancer`, `Necromancer`, `Runemaster`,
`Starcaller`, `Cultist`, `Tinker`, `Venomancer`, `WitchDoctor`, `Pyromancer`,
`SonOfArugal`, `KnightOfXoroth`, ...). `src/domain/catalog.ts` originally listed
the ten retail classes; that was wrong and is now generated from this list.

`RequiredLevel` values run to **100**, so the level cap is not WotLK's 80.
Unconfirmed — worth checking in game.

## Not yet derived

- `Talent.dbc` (`patch-M`, 219 KB vs 80 KB stock) and `TalentTab.dbc`.
- `SkillLineAbility.dbc` (`patch-M`, 2.3 MB vs 572 KB) — maps spells to classes,
  needed for the `class` field on a spell.
- Ascension-only tables with no stock counterpart, so no published layout exists
  at all: `SpellRank.dbc`, `SpellSpellSuggestions.dbc`, `SpellChargesCategory.dbc`,
  `ChrClassesRoles.dbc`.
- Whether Wildcard's random-grant pool is itself a table, or is server-side.
