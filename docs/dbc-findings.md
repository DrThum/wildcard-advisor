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

`pnpm dbc:extract` (`tools/extract-dbc.sh`) does this for `patch-M`, `patch-S`
and `patch-T` — the only three the catalog build reads. `pnpm data:build` runs
that, then `catalog:build`, then `suggestions:build`, i.e. the whole re-fetch in
one step.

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

Plus the prerequisite columns, derived later and separately (see
[Prerequisites](#prerequisites--the-columns-that-make-a-pick-wrong)):

| Field     | Meaning                                            |
| --------- | -------------------------------------------------- |
| 6         | `AttributesEx2`; bit 19 makes the stance mask permissive |
| 12 / 13   | `Stances`, a uint64 shapeshift-form mask           |
| 14 / 15   | `StancesNot`, the excluded forms (not extracted)   |
| 68        | `EquippedItemClass` (-1 none, 2 weapon, 4 armor)   |
| 69        | `EquippedItemSubClassMask`                         |
| 95–97     | `EffectApplyAuraName` for the three effects        |
| 110–112   | `EffectMiscValue` for the three effects            |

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

## Prerequisites — the columns that make a pick _wrong_

Every other axis the advisor ranks on is a preference. These two are not: a card
gated on Cat Form is uncastable without Cat Form, and a card gated on Polearms is
unusable by a build that dual wields. Both were reported by the player as
recommendations the advisor had no way to avoid making, because none of it was in
the catalog.

### Shapeshift forms — and the attribute that decides what the mask means

Found by looking for a column where the Cat Form abilities agree, the Bear Form
abilities agree differently, and unrelated casters agree with neither. Field 12
answers: Shred / Rake / Rip = `0x1`, Maul / Enrage / Demoralizing Roar = `0x90`.

Decoding bit _n_ as form _n+1_ against `SpellShapeshiftForm.dbc` (61 rows, id at
field 0, name at field 2) names those as form 1 and forms 5 + 8 (Bear + Dire
Bear), and reads every other mask in the pool sensibly too:

| Mask         | Forms                    | Cards                             |
| ------------ | ------------------------ | --------------------------------- |
| `0x00020000` | Defensive Stance         | Revenge, Shield Slam              |
| `0x20000000` | Stealth                  | Garrote, Ambush, Cheap Shot, Sap  |
| `0x40000000` | Moonkin Form             | Starfire, Hurricane, Faerie Fire  |
| `0x00008000` | Ghost Wolf               | Earth Shock, Frost Shock          |

**The mask alone is ambiguous, and reading it unguarded is a real bug.** Shred
lists Cat Form because it cannot be used outside it, but Fireball lists
Metamorphosis and Holy Light lists Spirit of Redemption — and those are forms the
spell is _also_ allowed in, which is the opposite claim. Taking every non-zero
mask as a requirement puts a fictional prerequisite on 84 caster spells.

`AttributesEx2` bit 19 (field 6) separates the two groups perfectly. Clear on
every spell whose mask is a genuine requirement (Shred, Rake, Rip, Maul, Enrage,
Revenge, Shield Slam, Garrote, Ambush, Cheap Shot); set on every spell whose mask
is a permission (Fireball, Renew, Holy Light, Power Word: Shield, Starfire,
Hurricane, Rejuvenation, Corruption). Read the mask as a requirement only when
the bit is clear. That gives **157 form-gated cards**.

Field 14 is the mirror, `StancesNot`, and it confirms the reading independently:
the rogue openers exclude the druid forms (`0x9f`) and the healing spells exclude
Shadowform and Moonkin Form (`0x48000000`). Not extracted — a card you cannot use
in a form you are not in restricts nothing.

#### Form 1 has no name, and it is the most important one

Ascension leaves form 1's name blank in `SpellShapeshiftForm.dbc`. Form 1 is Cat
Form, and 62 cards are gated on it. Establishing that by name is impossible, so
it comes from the granting card's effects instead: fields 95–97 hold the
per-effect aura type and 110–112 the matching misc value, and aura **36** is the
shapeshift aura. Every known form-granting card carries it with its own form id —
Cat Form → 1, Bear Form → 5, Moonkin Form → 31, Travel Form → 3, Ghost Wolf → 16,
Shadowform → 28.

21 cards in the pool grant a form. Three of them (Cat Form, Serpent Form, Worgen
Form) grant form 1, so any of the three satisfies Shred.

**The requirement is an any-of.** Maul lists Bear Form _and_ Dire Bear Form, and
Bear Form alone satisfies it — no card in the pool grants Dire Bear Form at all,
so reading the list as an all-of would make 40 bear abilities permanently
unusable.

### Equipped items

`EquippedItemClass` (field 68) takes exactly three values across the pool: -1 (no
requirement, 2,719 cards), 2 (a weapon, 348) and 4 (armor, 25 — all shields).
`EquippedItemSubClassMask` (field 69) decodes against `ItemSubClass.dbc` (keyed
by class at field 0 and subclass at field 1, display name at field 27) and lands
on the nose every time:

| Card        | Mask       | Subclasses               |
| ----------- | ---------- | ------------------------ |
| Thrust      | `0x40`     | Polearms                 |
| Backstab    | `0x8000`   | Daggers                  |
| Aimed Shot  | `0x4000c`  | Bows, Guns, Crossbows    |
| Shield Bash | class 4, `0x40` | Shields             |

A zero mask means any subclass of the class — 99 cards demand "a weapon" without
naming a kind, and that is not the same as no requirement.

`ItemSubClass.dbc` field 9 is handedness: value **2** partitions the weapon
subclasses exactly into the two-handers (Two-Handed Axes/Maces/Swords/Exotics,
Polearms, Staves, Spears, Fishing Poles) and nothing else. Ranged subclasses sit
on the not-two-handed side, which is correct rather than a near-miss: a bow
occupies the ranged slot and never competes with a second one-hander. That column
is what makes `twoHandedOnly` — and so the dual-wield check — possible. 17 cards
carry it.

## Variant families — `@ext:This uses X modifiers.:ext@`

Ascension writes a machine-readable marker into the tooltip saying that a spell
is driven by another spell's stats. 390 cards carry one:

```
Arcane Bullet  → @ext:This uses Aimed Shot modifiers.:ext@
Storm Maul     → @ext:This uses Maul modifiers.:ext@
Dusk Maul      → @ext:This uses Maul modifiers.:ext@
Thrust         → @ext:This uses Sinister Strike modifiers.:ext@
```

This is the only structured evidence in the client that two cards are the same
spell — a school reskin (Storm Maul / Dusk Maul) or a straight substitute (Arcane
Bullet for Aimed Shot). It yields **145 families with more than one member**,
covering 545 cards; the Lava Lash family alone has nine.

Three things the parser has to handle, each found against the real catalog:

- **The sentence is not the whole block.** Holy Supernova leads with "These
  effects cause no threat."; Slice and Ice trails with an equipment note. Scan
  inside the block rather than anchoring to its edges.
- **The phrase is not always a card name.** "This heal uses Penance heal
  modifiers" names Penance. Trailing words are dropped until the remainder
  resolves against the pool, and a phrase that never resolves is discarded rather
  than kept — a family key naming a card outside the pool groups nothing while
  looking like it worked.
- **The marker drops a qualifier the name keeps.** Fire Swipe (Cat) says it uses
  "Swipe" modifiers, and the pool holds Swipe (Cat) and Swipe (Bear) but no bare
  Swipe. The card's own qualifier is carried across, which resolves the Cat
  variants to the Cat parent — they are gated on different forms and are not
  interchangeable.

Where the parent is real but **not slottable**, its variants are still redundant
with each other: there is no bear Swipe in the pool, yet the six bear school
variants are one spell six ways. Those are grouped under an arbitrary but stable
member of the group, so the family key always names a card that exists. 386 of
the 390 markers end up in a family; the 9 that resolve to nothing name cards
outside the pool (Claw, Feral Spirits) or are junk text.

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

Rarity (field 8), counted per record across all families: `COMMON` 1,546 ·
`UNCOMMON` 666 · `RARE` 2,426 · `EPIC` 1,948 · `LEGENDARY` 1,024.

Those are record counts, not card counts, and the two do not collapse cleanly.
A spell's `LUCKY` copy can carry a different tier from its `DEFAULT` one: nine
spells do, including Cyclone (`EPIC` as an ability card, `LEGENDARY` as a
LUCKY one) and Shadowform (`LEGENDARY` vs `RARE`). Since `LUCKY` is not
slottable, the catalog reads rarity from `DEFAULT` and `TALENT` records only.
That makes every slottable card single-valued — the per-card spread is `COMMON`
457 · `UNCOMMON` 268 · `RARE` 1,065 · `EPIC` 800 · `LEGENDARY` 471 — and leaves
the 31 LUCKY-only cards with no rarity, which is correct rather than missing.

### Verified against real cards

The player named four cards they have slotted. All four resolve correctly, and
the join is **unambiguous in every case**:

| Card               | Spell ids with that name | In card pool | Family    | Expected  |
| ------------------ | -----------------------: | -----------: | --------- | --------- |
| `Cryotherapist`    |                        4 |            1 | `TALENT`  | talent ✓  |
| `Endless Flames`   |                        2 |            1 | `TALENT`  | talent ✓  |
| `Void Multi-Shot`  |                        9 |            1 | `DEFAULT` | ability ✓ |
| `Cloudburst Totem` |                        6 |            1 | `DEFAULT` | ability ✓ |

**Spell names are not unique in `Spell.dbc`** — up to nine ids share one name —
but exactly one is ever in the card pool. So `SkillCard.dbc` is not merely a
filter, it is what disambiguates a name to a single spell id. Resolving a card
name against `Spell.dbc` alone would pick the wrong row most of the time.

This also independently confirms that string offset 0 means `DEFAULT_NORMAL`:
Void Multi-Shot reports grades `NORMAL+GOLDEN`, with NORMAL coming from the
empty-string token.

(The exact name is `Void Multi-Shot`, spell 910600 — capital S. The lowercase
spelling in earlier notes does not match `Spell.dbc` and will not resolve.)

### Confirmed rules

- Slots are **3 normal + 3 golden abilities, and independently 3 normal + 3
  golden talents** — twelve cards, not six.
- **Golden is a scarcity tier only.** Same spell, same guarantee, a rarer card
  to own — confirmed by the player 2026-07-26. This matches the table above:
  every pool spell has both grades (1,490 DEFAULT pairs, 1,750 TALENT pairs), so
  the grade was never a property of the spell. Treat the 6 ability picks as one
  priority-ordered list, not as a better and a worse trio.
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
- `SpellRankData.json` (13,311 records: `firstSpellId`, `spellId`, `rank`,
  `level`) is a rank chain. Barely relevant to the card pool: only **288** pool
  cards sit in a chain at all, and **285** of those are rank 1. So the pool is
  already the top of the chain and there is nothing to collapse. Unused.
- The four `*SuggestionData.json` files are player-behaviour aggregates — see
  their own section below.
- Also present: `TradeSkillRecipeData.json`, `ItemVariationData.json`,
  `HandOfFateQuestData.json`, the `EnchantmentTo*` family.

### Classes are not the vanilla ten

`CharacterAdvancementData.json` has **44** classes: the classic names, a parallel
`Reborn*` family, and customs (`Chronomancer`, `Necromancer`, `Runemaster`,
`Starcaller`, `Cultist`, `Tinker`, `Venomancer`, `WitchDoctor`, `Pyromancer`,
`SonOfArugal`, `KnightOfXoroth`, ...). `src/domain/catalog.ts` originally listed
the ten retail classes; that was wrong and is now generated from this list.

`RequiredLevel` values run to **100**, so the level cap is not WotLK's 80.
Unconfirmed — worth checking in game.

## Class attribution — resolved, and it is only partial

The open question from the previous milestone was whether the 3,092 card-pool
spells join cleanly to `Ability`/`Talent` rows in `CharacterAdvancementData.json`.
**They do — but the file only covers 43% of the pool.**

Re-running the join restricted to `SkillCard.dbc`'s 3,092 spells (rather than
`SkillCardData.json`'s 12,404) produces **zero `Trait` matches**, which confirms
the earlier `Trait`-heavy result was purely an artefact of the wrong card set:

| `Type`          | Cards |
| --------------- | ----: |
| `Talent`        |   682 |
| `Ability`       |   505 |
| `TalentAbility` |   144 |
| `Trait`         | **0** |

Family agrees with type: `TALENT` cards resolve to `Talent` rows 681/682 times,
`DEFAULT` cards to `Ability`/`TalentAbility`.

### Coverage, source by source

| Source                            | Cards |   % |
| --------------------------------- | ----: | --: |
| `CharacterAdvancementData.json`   | 1,331 | 43% |
| `SkillLineAbility.dbc` (fallback) |   709 | 23% |
| **Neither — no class anywhere**   | 1,052 | 34% |

The 1,052 are **almost entirely `TALENT`-family** (1,050 of them). They are not
junk: every one has a real name and a full description in `Spell.dbc`
("Gul'dan's Chosen", "Insatiable Blood", "Frenzied Unholy Presence"). Ascension
simply does not file them under a class.

Routes that were tried and **do not** close the gap, so do not retry them:

- **`SpellRankData.json` rank chains** — only 19 of the orphans appear at all,
  none at rank > 1.
- **Name matching against `CharacterAdvancementData.Name`** — recovers 174, but
  only 26 unambiguously, and 59 land back on `Trait` rows. Unusable.
- **`SkillCardData.json` via the item `Entry`** — recovers 132 of 1,761. Its
  `Spell` field is a genuine `Spell.dbc` id (20,674 of its rows resolve as one)
  and only 1,159 resolve as advancement ids, so the "it's really a CAD id"
  theory is dead. This file remains the wrong source.
- **A brute-force scan of every DBC in `patch-M/S/T`** for a column covering the
  orphans — the only 100% hits are `ItemStat.dbc` and friends, where item ids
  merely span the same numeric range. Coincidence, not a join.

**This gap does not matter, and that is now confirmed rather than assumed.** The
player states the game is **truly classless: every spell and every card is
class-agnostic**, slottable by any character. Class is not a gate on anything.

So `class` / `tab` are **origin flavour** — useful for labelling and grouping,
never as a filter that excludes a card. What makes a recommendation valid is
that a spell _exists and is slottable_, which `SkillCard.dbc` + `Spell.dbc`
establish for 100% of the pool. The catalog still records a `classSource` field
(`advancement` | `skill-line` | `none`) so the provenance of a label is visible,
but no logic should branch on class being absent.

Corollary: **do not spend further effort closing the 34% gap.** It buys nothing.

Where both sources exist they **agree in every case checked** — Tranquilizing
Shot is Hunter in both, Starsurge Druid, Elemental Blast Shaman, and so on.
That agreement is what justifies using the skill line as a fallback at all.

## `SpellTags.dbc` — Ascension's own semantic index

The best grounding signal found so far, and it was not on the radar before.
`SpellTags.dbc` (`patch-S`, 488,662 x 3) joins spells to 200 named tags in
`SpellTagTypes.dbc` (`patch-S`, 200 x 61). **2,535 of 3,092 cards (82%) carry
tags.**

| Table           | Field | Meaning                              |
| --------------- | ----- | ------------------------------------ |
| `SpellTags`     | 0     | row id (unique — _not_ the join key) |
| `SpellTags`     | 1     | spell id                             |
| `SpellTags`     | 2     | tag id                               |
| `SpellTagTypes` | 0     | tag id                               |
| `SpellTagTypes` | 26    | icon path                            |
| `SpellTagTypes` | 27    | bare name                            |
| `SpellTagTypes` | 44    | `Category: Name` label               |

Field 0 of `SpellTags` being a row id is the trap: it is unique across all
488,662 records, so joining on it silently produces nothing.

Use field 44, not field 27. The bare names **collide across categories** —
`Magic` is both an ability type and a dispel type, `Frost` both a school and a
Death Knight spec. The qualified label disambiguates.

Categories present: `Crowd Control` (~25 tags), `Ability Type`, `Ability School`,
`Ability Category`, `Class`, `<Class>: <Spec>`, `Role`, `Power Type`,
`Cooldowns`, `Target Type`, `Dispel`, `Buffs`, `Debuffs`, `Utility`.

Cloudburst Totem, for example, tags as `Role: Healer`, `Ability Type: Direct
Heal`, `Ability Type: Instant Cast`, `Target Type: AoE (Area of Effect)`,
`Power Type: Mana Cost`, `Cooldowns: Healer Cooldowns`, `Class: Shaman`,
`Shaman: Restoration`.

**Caveat:** tags do _not_ rescue the unclassified 1,052. Only 71% of them carry
any tag, and almost always just `Ability Type: Instant Cast`, which is noise on
a passive talent. Tags are a strong signal for the classed majority and a weak
one for the orphans.

## `*SuggestionData.json` — real player behaviour, from the wrong mode

Three files, all keyed by **`Spell.dbc` id** and all covering exactly the same
2,447 spells, of which **1,163 are in the card pool**:

| File                              |    Rows | Shape                                              |
| --------------------------------- | ------: | -------------------------------------------------- |
| `SpellToSpellSuggestionData.json` | 195,760 | `PeopleWhoPick`, `AlsoPick`, `RelevancyScore`      |
| `SpellToRoleSuggestionData.json`  |   2,447 | `Spell`, `DamageScore`, `HealerScore`, `TankScore` |
| `SpellToStatSuggestionData.json`  |   2,447 | `Spell`, `Strength/Agility/Intellect/Spirit` score |

Extracted by `pnpm suggestions:build` into `data/suggestions.json`: 53,473 edges
with both ends in the pool, 594 kB raw / 183 kB gzipped.

### The join key is a spell id, verified

Worth stating because this project keeps getting caught by join keys. 2,446 of
2,447 ids appear in `CharacterAdvancementData.json`'s `Spells[]` values, versus
only 1,186 matching an advancement row `ID`; ids run to **988,256**, far past the
advancement `ID` range (max 35,426); and sampled ids resolve to sensible names
(78 = Heroic Strike, 100 = Charge, 465 = Devotion Aura).

### It is main-mode data, not Wildcard

**Confirmed with the player 2026-07-26:** the "players who picked this also
picked" UI appears in Ascension's main classless mode and **not** in Wildcard.
Consistent with the coverage: every spell it mentions is in the main mode's pick
index, and 1,284 of them are not slottable cards at all.

The mtime is also **2026-02-08** — months behind the daily-updated DBCs. Unlike
the DBCs these are static content files, not refreshed with the live season.

So it is a **soft prior**: usable to promote a candidate, never to filter one
out, and never to be stated as a mechanical interaction. The rules are written
into the artifact's own `provenance` field so no consumer can lose them.

### The graph is directed

Only **13,950 of 53,473** in-pool edges are reciprocal. "People who pick A also
pick B" genuinely does not imply the reverse, and symmetrising would fabricate
evidence. A test asserts the asymmetry survives re-extraction.

### Relevancy magnitude measures popularity, not strength

Raw `RelevancyScore` spans **1..607**, and per-source out-degree runs 11..65
(median 46). A high raw score mostly means the source spell is popular. So
`coPickBoost()` normalises per source spell — each spell's own top edge is 1.0 —
otherwise a card co-picked with something popular outranks a card that is the
single most-picked companion of something niche. Scores are stored **raw** in the
artifact so a different normalisation stays possible.

Role and stat scores need the same treatment for the same reason: `roleLean()`
reports fractions of a card's own total, not raw counts.

### `AECost` does not apply to Wildcard

**Confirmed with the player 2026-07-26:** there is no points budget on the 4
starting abilities — free choice of any four. `AECost` / `AECost_Random` on every
advancement row belong to the main mode's essence economy. Not extracted, not
enforced.

## `Talent.dbc` is the old tree, not Wildcard's pool

`Talent.dbc` (`patch-M`) holds 2,383 records across 23 fields, pointing at 37
tabs in `TalentTab.dbc` (`Frost`, `Arcane`, `Arms`, `Protection`...). Field 1 is
the tab id, fields 4-8 the spell ranks. This is the **classic WotLK talent
tree**, not the 1,750-card Wildcard talent pool, and it does not cover the
orphans. Not useful for the catalog.

## `SkillLineAbility.dbc` layout

Derived by scanning full columns rather than the probe's 512-row sample — the
sample makes distinct-value counts meaningless on a 40,855-row table.

| Field | Meaning     | Evidence                                     |
| ----- | ----------- | -------------------------------------------- |
| 0     | `Id`        | unique across all 40,855 records             |
| 1     | `SkillLine` | 100% of values are valid `SkillLine.dbc` ids |
| 2     | `Spell`     | 100% of values are valid `Spell.dbc` ids     |
| 4     | class mask  | 70 distinct values, flag-shaped              |

`SkillLine.dbc` (872 x 56) names them at field 3.

## Paths — `CharacterAdvancement.dbc`, and they are not cards

Derived 2026-07-27 after a player report that the advisor ignores Paths. All
five exist in the client, as **spells**, and are **not in the card pool** —
`SkillCard.dbc` has no record for any of them, which is why `data/catalog.json`
contains none of them and why searching the catalog for "Path of" finds only
"Path of Frost" (the Death Knight water-walking buff, unrelated).

| Path                 | Spell id | Icon                              |
| -------------------- | -------: | --------------------------------- |
| Path of Strength     |   84,864 | `Spell_Holy_SealOfWrath`          |
| Path of Agility      |   84,865 | `Ability_Rogue_Sprint`            |
| Path of Intelligence |   84,866 | `Spell_Holy_ArcaneIntellect`      |
| Path of Healing      |   84,867 | `Spell_Holy_SealOfWisdom`         |
| Path of Duality      |  129,243 | `Ability_DualWieldSpecialization` |

Name, description and tooltip read off `Spell.dbc` at the confirmed offsets. The
descriptions carry Ascension's own `@ext:...:ext@` and `@s:<spell>:0@` markup,
which the existing description cleaner does not know about.

The four stat Paths are contiguous at rows 633-636; Duality sits at row 4931,
consistent with it being added in a later patch.

### The marker that isolates them

`CharacterAdvancement.dbc` field 1 is an advancement **type**: `Talent` (6,127
rows), empty (3,645), `TalentAbility` (399), and `None` — **exactly 5 rows, and
they are exactly the five Paths**. Field 5 is the spell id, field 47 the name,
field 64 the icon. So a Path extractor does not have to match on the string
"Path of": the closed set falls out of the type column, which will survive a
rename and will pick up a sixth Path if a season adds one.

Verified the other way too: field 29 == 1 also selects precisely those five
rows, and no other field/value pair that constant-across-the-Paths matches fewer
than 40 rows table-wide.

### This table breaks the reader, and the header is wrong

`parseDbc()` rejects `CharacterAdvancement.dbc`:

```
recordSize 692 != fieldCount 179 * 4; this table does not use uniform 4-byte fields
```

The record size is 692 = **173** x 4, so the records _are_ uniform 4-byte
fields — the header's field count of 179 is simply wrong. Reading at 173 fields
per record makes every row line up: the name lands at field 47 for all 10,176
records, the layout strings (`TOP`, `TEAL`, `SpendSquare`) land in the same
columns throughout, and the spell ids at field 5 are all valid `Spell.dbc` ids.
Reading at 179 would drift by 24 bytes per record and produce garbage after the
first row.

The reader's guard is still the right default — it is what catches a genuinely
non-uniform table — but this file needs `recordSize / 4` as the field count with
the header's count ignored. Do not relax the guard globally; make it an explicit
per-table override, because "trust recordSize" would silently accept a table
that really does pack sub-4-byte columns.

One consequence for probing: small ints in this table (1, 27) are valid string
block offsets, so `getString()` returns plausible-looking fragments (`"bility"`
from the middle of `"Ability"`) for fields that are not strings at all. Treat a
string read here as evidence only when the offset lands on a string _start_.

### How a Path is chosen

Confirmed with the player 2026-07-27: the character runs **exactly one** Path,
and it can be **changed at any time, including mid-run, at no cost and under no
constraint**. It is not a prestige pick, not a level grant, and costs none of
the 16 slots.

That makes it the only recommendation the advisor produces that is free to get
wrong, which is a fact about the *wording* as much as the mechanic — see the
`prompt.ts` and `advice-view.ts` notes. Both the prompt and the UI have to say
switching is free, or a player reads it as another irreversible prestige
decision.

### What is not yet established

- Whether a Path constrains or interacts with the card pool at all, beyond the
  stat effects in its tooltip.
- The referenced sub-spells (`986202`, `986203`, `92839`, `129245`...) that carry
  the actual stat coefficients have not been read.

## Not yet derived

- Ascension-only tables with no stock counterpart, so no published layout exists
  at all: `SpellRank.dbc`, `SpellChargesCategory.dbc`, `ChrClassesRoles.dbc`.
- `SpellSpellSuggestions.dbc` — the DBC counterpart to
  `SpellToSpellSuggestionData.json`, which was examined and extracted instead
  (see above). Worth a look only if the JSON's staleness becomes a problem.
- Whether Wildcard's random-grant pool is itself a table, or is server-side.
  Resolved since: the 1,052 unclassified talents needed no further chasing — the
  game is classless, so a missing class is not a missing fact.
