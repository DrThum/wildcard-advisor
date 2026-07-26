# HANDOFF

State of Wildcard Advisor as of **2026-07-26**, written to start a fresh
conversation. Read `CLAUDE.md` first for the project's rules and constraints,
then `docs/dbc-findings.md` for how the game data was derived.

## Where things stand

**Milestone 1 (the data layer) is done.** The catalog exists, is committed, and
the site loads it. 40 tests passing, clean `typecheck` and `lint`.

`data/catalog.json` holds **all 3,092 slottable cards** — every one with a name,
a full description, family/grade/rarity, and Ascension's own semantic tags. 1.6 MB
raw, 230 kB gzipped, emitted as a hashed build asset rather than bundled into JS.

### What exists

| Path                       | What it is                                                        |
| -------------------------- | ----------------------------------------------------------------- |
| `tools/dbc/reader.ts`      | WDBC (3.3.5a) reader. Tested, including failure modes.            |
| `tools/dbc/probe.ts`       | Infers field types from data. `pnpm dbc:probe <file.dbc>`.        |
| `tools/dbc/layout.ts`      | Verified field offsets for all six tables the catalog joins.      |
| `tools/build-catalog.ts`   | **The extractor.** `pnpm catalog:build`.                          |
| `data/catalog.json`        | **The committed catalog. The only data the site reads.**          |
| `src/data/catalog-data.ts` | Typed loader + `abilityCards` / `talentCards`.                    |
| `src/domain/catalog.ts`    | Spells, talents, 44 classes, grant schedule, `buildTotals()`.     |
| `src/domain/cards.ts`      | Skill card families/grades/rarities, slot limits, loadout checks. |
| `src/llm/`                 | Provider-agnostic chat interface + OpenAI-compatible adapter.     |
| `docs/dbc-findings.md`     | **All derived game-data knowledge. Read this.**                   |

### What does not exist yet

- The UI is still a placeholder — it prints catalog counts and nothing more.
- Nothing calls an LLM yet; the plumbing exists but no prompt or flow does.
- No scraper. `tools/scrape/` is empty, and is probably unnecessary: the client
  is updated daily with the live season.

## What the catalog contains

Per card: `spell`, `name`, `rank`, `description`, `families[]`, `grades[]`,
`rarities[]`, `class`, `tab`, `classSource`, `requiredLevel`, `quality`, `tags[]`.

Joined from six sources — `SkillCard.dbc` (the pool), `Spell.dbc` (text),
`CharacterAdvancementData.json` (class/tab/level/quality), `SkillLineAbility.dbc`

- `SkillLine.dbc` (fallback class), `SpellTags.dbc` + `SpellTagTypes.dbc` (tags).

**Class coverage is deliberately partial: 43% from the advancement data, 23%
from skill lines, and 34% have no class anywhere in the client.** That last
third is almost entirely talent cards. This is recorded in `classSource`, not
guessed. It is not a blocker — Ascension is classless and Wildcard rolls across
the whole pool, so validity depends on a spell existing and being slottable,
which is established for 100% of the pool. `docs/dbc-findings.md` lists the four
routes already tried and ruled out; do not retry them.

**82% of cards carry tags** from Ascension's own index (`Role: Healer`,
`Crowd Control: Silence`, `Ability School: Frost`, ...). This is the strongest
grounding signal found and it should shape whatever prompt gets written.

## The next task

**The recommendation flow.** The data gate is passed, so this is now unblocked.

Suggested order:

1. **A retrieval step before the prompt.** 3,092 cards with descriptions will not
   fit a context window, and stuffing them would be the wrong shape anyway.
   Filter by tags and text against the player's stated idea, then pass a
   few dozen candidates. Tags are the cheap, high-precision filter.
2. **A prompt that cannot confabulate.** The model picks from the candidates it
   was handed; anything it names that is not in the catalog is rejected before
   display, not shown with a caveat.
3. **Output the loadout, not the build** — 4 starting abilities plus 12 cards
   (3 normal + 3 golden abilities, 3 normal + 3 golden talents). That is the
   actionable advice; the level grants are random.
4. **Then the UI**, once there is something real to render. A framework is a live
   option at that point.

Worth doing alongside: examine `SpellToSpellSuggestionData.json` (11 MB of
Ascension's own spell-synergy data). If it is meaningful in game it grounds
synergy claims far better than letting the model invent them.

## Decisions already made — do not relitigate

- **Static site on GitHub Pages, no backend.** All data baked in at build time.
- **User-supplied API key in `localStorage`**, browser calls the provider
  directly. Nothing may send the key or prompts anywhere else.
- **Provider-agnostic LLM layer.** DeepSeek is the likely default, not committed.
- **Client DBC/JSON over web scraping.** The client is updated daily with the
  live season, so the scraper is not on the critical path and may be unnecessary.
- **Build the catalog from the card pool outward**, never by filtering `Spell.dbc`.
- **Vanilla TS UI for now.** A framework is a live option once the UI has weight.
- **Never hardcode DBC layouts from public 3.3.5a docs.** Derive with the probe
  and verify. Ascension renames stock content (spell 2050 is "Lesser Heal" in
  the stock client, "Greater Heal" here).

## Traps worth knowing

- **Spell names are not unique** in `Spell.dbc` (up to 9 ids per name), but
  exactly one is in the card pool. Always resolve names _through_
  `SkillCard.dbc`.
- **`SpellTags.dbc` field 0 is a row id, not the spell.** It is unique across all
  488,662 records, so joining on it yields nothing. The spell is field 1.
- **Use `SpellTagTypes` field 44, not field 27.** Bare tag names collide across
  categories (`Frost` is both a school and a Death Knight spec).
- **The probe samples 512 rows.** Its distinct-value counts are meaningless on a
  large table; scan full columns when identifying a join key.
- **`SkillCardData.json` is not `SkillCard.dbc`** and is the wrong source for
  slottable cards. Prefer the DBC.
- **`DEFAULT_NORMAL` is the empty string** (offset 0) in `SkillCard.dbc` field 5.
- **Ascension has 44 classes**, not the retail ten.
- **`pnpm lint` output is mangled** by the user's global RTK hook. Use
  `rtk proxy "npx eslint ."` to see real output.
- **`client/` is 1.1 GB and gitignored.** Regenerate with `smpq` if missing;
  the archive list is in `docs/dbc-findings.md`. The catalog is committed, so
  tests and builds do **not** need it — only `pnpm catalog:build` does.

## Open questions for the player

- **Are the 1,052 unclassified talent cards genuinely class-agnostic in game?**
  This is the most useful one to answer — it decides whether class is a real
  filter for recommendations or mostly decorative.
- Does a season reset invalidate the card pool, or only the roll tables?
- Are there constraints on which 4 starting abilities can be combined
  (class restrictions, cost budget)? `AECost`/`AECost_Random` in
  `CharacterAdvancementData.json` hints at a budget but this is unverified.

## Commands

```bash
pnpm dev / build / test / typecheck / format
pnpm catalog:build             # regenerate data/catalog.json (needs client/)
pnpm dbc:probe <file.dbc>      # classify fields of an unknown table
pnpm dbc:dump <file.dbc> [n]   # raw uint32 records
rtk proxy "npx eslint ."       # lint, bypassing the RTK hook
```
