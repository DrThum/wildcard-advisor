# HANDOFF

State of Wildcard Advisor as of **2026-07-26**, written to start a fresh
conversation. Read `CLAUDE.md` first for the project's rules and constraints,
then `docs/dbc-findings.md` for how the game data was derived.

## Where things stand

The project is scaffolded and green: TypeScript + Vite + vitest, 26 tests
passing, clean `typecheck` and `lint`, building to a static site. Three commits.

**Milestone 1 (the data layer) is roughly half done.** Every source has been
located and verified. What has _not_ happened is joining them into the committed
catalog the site will actually ship.

### What exists

| Path                    | What it is                                                        |
| ----------------------- | ----------------------------------------------------------------- |
| `tools/dbc/reader.ts`   | WDBC (3.3.5a) reader. Tested, including failure modes.            |
| `tools/dbc/probe.ts`    | Infers field types from data. `pnpm dbc:probe <file.dbc>`.        |
| `tools/dbc/layout.ts`   | Verified `Spell.dbc` field offsets + a field-count guard.         |
| `src/domain/catalog.ts` | Spells, talents, 44 classes, grant schedule, `buildTotals()`.     |
| `src/domain/cards.ts`   | Skill card families/grades/rarities, slot limits, loadout checks. |
| `src/llm/`              | Provider-agnostic chat interface + OpenAI-compatible adapter.     |
| `docs/dbc-findings.md`  | **All derived game-data knowledge. Read this.**                   |

### What does not exist yet

- No catalog is generated. `data/` is empty and `src/data/` is a stub.
- The UI is a placeholder that prints two numbers. No real interface.
- No scraper. `tools/scrape/` is an empty directory — and it may never be
  needed, see below.
- Nothing calls an LLM yet; the plumbing exists but no prompt or flow does.

## The next task

**Write the catalog extractor** (`tools/build-catalog.ts`) that joins the three
sources into a single committed JSON file under `data/`, which the static site
loads.

The join, in the order that matters:

1. **`SkillCard.dbc`** (`client/patch-M/DBFilesClient/SkillCard.dbc`) — start
   here. Field 4 is the spell id, field 5 the family+grade token, field 8 the
   rarity. This defines the 3,092-spell universe.
2. **`Spell.dbc`** (`client/patch-T/DBFilesClient/Spell.dbc`) — name (136),
   rank (153), description (170), tooltip (187).
3. **`CharacterAdvancementData.json`** — class, tab, required level, and the
   `_Random` fields. **Not yet joined; this is the open question.**

### The open question to resolve first

`CharacterAdvancementData.json` links to spells through a `Spells[]` array. An
early join attempt matched cards mostly to `Trait` rows rather than
`Ability`/`Talent`, which did not fit the player's description of the game.

That attempt joined against the wrong card set (`SkillCardData.json`, 12,404
spells) before `SkillCard.dbc` was found. **Re-run the join restricted to the
3,092 spells from `SkillCard.dbc`** and check that each resolves to a sensible
`Ability` or `Talent` entry carrying a class. If it does, the catalog has
everything a recommendation needs. If it does not, the class/tab data has to
come from somewhere else and that needs investigating before the extractor is
written.

## Decisions already made — do not relitigate

- **Static site on GitHub Pages, no backend.** All data baked in at build time.
- **User-supplied API key in `localStorage`**, browser calls the provider
  directly. Nothing may send the key or prompts anywhere else.
- **Provider-agnostic LLM layer.** DeepSeek is the likely default, not committed.
- **Client DBC/JSON over web scraping.** The client is updated daily with the
  live season, so the scraper is not on the critical path and may be unnecessary.
- **Vanilla TS UI for now.** A framework is a live option once the UI has weight.
- **Never hardcode DBC layouts from public 3.3.5a docs.** Derive with the probe
  and verify. Ascension renames stock content (spell 2050 is "Lesser Heal" in
  the stock client, "Greater Heal" here).

## Traps worth knowing

- **Spell names are not unique** in `Spell.dbc` (up to 9 ids per name), but
  exactly one is in the card pool. Always resolve names _through_
  `SkillCard.dbc`.
- **`SkillCardData.json` is not `SkillCard.dbc`.** The JSON resolves mostly to
  `Trait` rows and is the wrong source for slottable cards. Prefer the DBC.
- **`DEFAULT_NORMAL` is the empty string** (offset 0) in `SkillCard.dbc` field
  5, not a spelled-out token.
- **Ascension has 44 classes**, not the retail ten.
- **`pnpm lint` output is mangled** by the user's global RTK hook. Use
  `rtk proxy "npx eslint ."` to see real output.
- **`client/` is 1.1 GB and gitignored.** Regenerate with `smpq` if missing;
  the archive list is in `docs/dbc-findings.md`.

## Open questions for the player

- Does a season reset invalidate the card pool, or only the roll tables?
- Are there constraints on which 4 starting abilities can be combined
  (class restrictions, cost budget)? `AECost`/`AECost_Random` in
  `CharacterAdvancementData.json` hints at a budget but this is unverified.
- Is `SpellToSpellSuggestionData.json` (11 MB of Ascension's own spell-synergy
  data) meaningful in game? It could be a strong grounding signal for
  recommendations rather than letting the model invent synergies.

## Commands

```bash
pnpm dev / build / test / typecheck / format
pnpm dbc:probe <file.dbc>      # classify fields of an unknown table
pnpm dbc:dump <file.dbc> [n]   # raw uint32 records
rtk proxy "npx eslint ."       # lint, bypassing the RTK hook
```
