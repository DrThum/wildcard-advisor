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

## Not yet derived

- `Talent.dbc` (`patch-M`, 219 KB vs 80 KB stock) and `TalentTab.dbc`.
- `SkillLineAbility.dbc` (`patch-M`, 2.3 MB vs 572 KB) — maps spells to classes,
  needed for the `class` field on a spell.
- Ascension-only tables with no stock counterpart, so no published layout exists
  at all: `SpellRank.dbc`, `SpellSpellSuggestions.dbc`, `SpellChargesCategory.dbc`,
  `ChrClassesRoles.dbc`.
- Whether Wildcard's random-grant pool is itself a table, or is server-side.
