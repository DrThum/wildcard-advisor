# HANDOFF

State of Wildcard Advisor as of **2026-07-26**, written to start a fresh
conversation. Read `CLAUDE.md` first for the project's rules and constraints,
then `docs/dbc-findings.md` for how the game data was derived.

## Where things stand

**Milestone 1 (the data layer) is done.** The catalog exists, is committed, and
the site loads it. Ascension's player-pick data is extracted alongside it, and
the two competing catalog models are reconciled. 57 tests passing, clean
`typecheck` and `lint`.

`data/catalog.json` holds **all 3,092 slottable cards** — every one with a name,
a full description, family/grade/rarity, and Ascension's own semantic tags. 1.6 MB
raw, 230 kB gzipped, emitted as a hashed build asset rather than bundled into JS.

### What exists

| Path                          | What it is                                                        |
| ----------------------------- | ----------------------------------------------------------------- |
| `tools/dbc/reader.ts`         | WDBC (3.3.5a) reader. Tested, including failure modes.            |
| `tools/dbc/probe.ts`          | Infers field types from data. `pnpm dbc:probe <file.dbc>`.        |
| `tools/dbc/layout.ts`         | Verified field offsets for all six tables the catalog joins.      |
| `tools/build-catalog.ts`      | **The extractor.** `pnpm catalog:build`.                          |
| `data/catalog.json`           | **The committed catalog. The only data the site reads.**          |
| `src/data/catalog-data.ts`    | Typed loader + `abilityCards` / `talentCards`.                    |
| `tools/build-suggestions.ts`  | Player-pick enrichment. `pnpm suggestions:build`.                 |
| `data/suggestions.json`       | Co-pick graph + role/stat leans. 594 kB, 183 kB gzipped.          |
| `src/data/suggestion-data.ts` | Loader + `coPickBoost()` / `roleLean()`.                          |
| `src/retrieval/text.ts`       | Tokeniser: strips the client's `$`-template syntax, crude stemmer. |
| `src/retrieval/retrieve.ts`   | **The retrieval step.** `buildIndex()` / `retrieve()`.            |
| `src/domain/catalog.ts`       | 44 class labels, grant schedule, `buildTotals()`.                 |
| `src/domain/cards.ts`         | Skill card families/grades/rarities, slot limits, loadout checks. |
| `src/llm/`                    | Provider-agnostic chat interface + OpenAI-compatible adapter.     |
| `docs/dbc-findings.md`        | **All derived game-data knowledge. Read this.**                   |

### What does not exist yet

- The UI is still a placeholder — it prints catalog counts and nothing more.
- Nothing calls an LLM yet; the plumbing exists but no prompt or flow does.
- No scraper. `tools/scrape/` is empty, and is probably unnecessary: the client
  is updated daily with the live season.

### Resolved: the two competing catalog models

`src/domain/catalog.ts` used to declare `Spell`, `Talent`, `Catalog`,
`ResourceCost` and a `Provenance` union describing fields the extractor never
populated. Nothing outside that file imported them, so they were **deleted**
rather than half-filled — an aspirational type that looks authoritative invites
code to depend on fields that do not exist.

The division now: `src/data/catalog-data.ts` owns the _contents_ of a card
(`CatalogCard`, `CatalogFile`) and is generated from the client;
`src/domain/catalog.ts` owns the _rules_ (grant schedule, `buildTotals()`,
`PLAYER_CLASSES` as labels) and has no I/O. `CardFamily` / `CardGrade` /
`CardRarity` are declared once, in `src/domain/cards.ts`, and re-exported by the
data layer.

## What the catalog contains

Per card: `spell`, `name`, `rank`, `description`, `families[]`, `grades[]`,
`rarities[]`, `class`, `tab`, `classSource`, `requiredLevel`, `quality`, `tags[]`.

Joined from six sources:

| Source                                   | Contributes                |
| ---------------------------------------- | -------------------------- |
| `SkillCard.dbc`                          | the pool, family, rarity   |
| `Spell.dbc`                              | name, rank, description    |
| `CharacterAdvancementData.json`          | class, tab, level, quality |
| `SkillLineAbility.dbc` + `SkillLine.dbc` | fallback class             |
| `SpellTags.dbc` + `SpellTagTypes.dbc`    | tags                       |

### Class is flavour, not a constraint — confirmed by the player

**The game is truly classless. Every spell and every card is class-agnostic.**
Any card can be slotted by any character regardless of the `class` field.

So the `class` / `tab` / `classSource` fields are **origin metadata** — where a
card came from thematically — and nothing more. They are fine for grouping or
labelling in a UI ("the Frost Mage ones"). They must **not** be used as a filter
that excludes cards from a recommendation, and a recommendation must never say a
card is unavailable because of the player's class.

This also retires what used to be the milestone's blocking unknown. Class
coverage is partial (43% from the advancement data, 23% from skill lines, 34%
with no class at all, almost all talent cards) and **that no longer matters**.
Do not spend effort closing the gap; `docs/dbc-findings.md` lists the four
routes already tried and ruled out.

**Tags are the real signal.** 82% of cards carry them from Ascension's own index
(`Role: Healer`, `Crowd Control: Silence`, `Ability School: Frost`, ...). They
are class-independent, which is exactly right for a classless game, and they
should shape whatever prompt gets written. 136 distinct tags across 9 real
categories; `Ability Type: Instant Cast` alone covers 2,358 cards, so tag
frequency varies by two orders of magnitude and a naive tag match will be
dominated by the useless ones.

## The player-pick data — a soft prior, never a filter

`data/suggestions.json` joins three `Data/Content` files to the card pool:

| Source                            | Contributes                                    |
| --------------------------------- | ---------------------------------------------- |
| `SpellToSpellSuggestionData.json` | 53,473 directed co-pick edges over 1,163 cards |
| `SpellToRoleSuggestionData.json`  | per-card damage/healer/tank pick counts        |
| `SpellToStatSuggestionData.json`  | per-card str/agi/int/spirit pick counts        |

This is aggregate behaviour of real Ascension players, and it is much better
grounding for a "these go together" claim than anything a model would invent.
Three caveats, all load-bearing:

1. **It is main-mode data, not Wildcard.** Confirmed with the player: the co-pick
   UI appears in Ascension's main classless mode, not in Wildcard. All 2,447
   spells it covers are in `CharacterAdvancementData.json`; only 1,163 are in the
   card pool.
2. **Coverage is 38%** of the pool. A missing edge is absence of evidence, not
   evidence against a card. `coPickBoost()` returns 0 for uncovered cards so it
   can only promote, never demote. Do **not** filter on it.
3. **The source lags.** Its mtime is 2026-02-08, months behind the daily-updated
   DBCs.

So a recommendation may say "commonly picked together by Ascension players". It
may **not** say "these synergise" or imply a server-implemented interaction.

The graph is **directed** — only 13,950 of 53,473 edges are reciprocal, so
"people who pick A also pick B" really does not imply the reverse. Do not
symmetrise it; a test guards this. Scores are stored raw because the right
normalisation depends on the query: `coPickBoost()` normalises per source spell
(each spell's top edge = 1.0), because raw relevancy magnitude tracks how
_popular_ the source spell is, not how strong the association is.

`SpellRankData.json` (13,311 rows, `firstSpellId` → ranks) is identified but
unused. Only 288 pool cards sit in a rank chain and 285 of those are rank 1, so
it is not on the critical path.

## The retrieval step — done

`src/retrieval/` narrows the pool to a shortlist before anything reaches a
prompt. It is the anti-confabulation mechanism: a card absent from the shortlist
can never be recommended, and everything in it provably exists on the server.

`buildIndex(catalog)` builds a BM25 index over **name (×4), tags (×3),
description (×1)** — 54 ms for 3,092 cards, so it is page-load work, not build
work. `retrieve(index, { idea, held, limit, suggestions })` returns ranked
`abilities` and `talents` separately (they fill different slots), each candidate
carrying `score`, `matchedTerms` and `matchedTags` so a recommendation can cite
its evidence.

Decisions worth not relitigating:

- **BM25, not embeddings.** No backend, so semantic search would mean shipping a
  model to the browser or burning an API round-trip before the real one. Live
  option later, once the prompt layer shows what lexical retrieval misses.
- **Robertson idf, floored at zero** — not Lucene's `log(1 + …)` variant, which
  never reaches zero. `Instant Cast` is on 76% of the pool; it must contribute
  *nothing*, not a little to every card that has it.
- **Letters-only tokenisation.** Descriptions are templates
  (`${$42208m1*8*$<mult>}`), so numbers are junk here; splitting on letters
  disintegrates every `$`-variable into fragments too short to survive.
- **Two query modes.** With an idea, text decides membership and `coPickBoost()`
  only reorders (weight 0.1) — a card the query never matched cannot ride in on
  the prior. With held cards and no idea ("I have these, what else?"), the prior
  *is* the ranking, and says so via `score === 0`. With neither, it returns
  nothing rather than an arbitrary slice.
- **Family is the only narrowing.** Never class. A query mentioning "mage" ranks
  mage-flavoured cards up — that is the player's theme, not a restriction.

Smoke-tested against the real catalog: "a frost mage that freezes everything"
returns Deep Freeze / Frost Nova / Brain Freeze / Frostbite; "tank build with
taunts" returns Challenging Roar / Mocking Blow / Vigilance. Queries run in
1–8 ms. Talent cards mostly lack tags, so they rank on description text alone
and are visibly noisier than abilities — the first place to look if shortlist
quality disappoints.

## The next task

**The prompt.** Retrieval is done, so this is unblocked.

1. **A prompt that cannot confabulate.** The model picks from the candidates it
   was handed; anything it names that is not in the catalog is rejected before
   display, not shown with a caveat.
2. **Output the loadout, not the build** — 4 starting abilities plus 12 cards
   (3 normal + 3 golden abilities, 3 normal + 3 golden talents). That is the
   actionable advice; the level grants are random.
3. **Then the UI**, once there is something real to render. A framework is a live
   option at that point.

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
- **The game is classless — never filter or gate on `class`.** The field is
  origin flavour. `PLAYER_CLASSES` in `src/domain/catalog.ts` lists Ascension's
  44 class names (not the retail ten) for labelling, not for restriction.
- **`pnpm lint` output is mangled** by the user's global RTK hook. Use
  `rtk proxy "npx eslint ."` to see real output.
- **`client/` is 1.1 GB and gitignored.** Regenerate with `smpq` if missing;
  the archive list is in `docs/dbc-findings.md`. The catalog is committed, so
  tests and builds do **not** need it — only `pnpm catalog:build` does.

## Open questions for the player

- Does a season reset invalidate the card pool, or only the roll tables?

### Answered

- **Are cards class-restricted?** No. The game is truly classless; every spell
  and card is class-agnostic. Confirmed by the player 2026-07-26.
- **Is there a cost budget on the 4 starting abilities?** No — free choice of any
  four. `AECost` / `AECost_Random` in `CharacterAdvancementData.json` belong to
  the main mode's essence economy and do not apply to Wildcard prestige. Not
  extracted, not enforced. Confirmed by the player 2026-07-26.
- **Does the game surface "players who picked this also picked"?** Only in the
  main mode, not in Wildcard. Hence the soft-prior treatment above. Confirmed by
  the player 2026-07-26.

## Commands

```bash
pnpm dev / build / test / typecheck / format
pnpm catalog:build             # regenerate data/catalog.json (needs client/)
pnpm suggestions:build         # regenerate data/suggestions.json (needs Data/Content)
pnpm dbc:probe <file.dbc>      # classify fields of an unknown table
pnpm dbc:dump <file.dbc> [n]   # raw uint32 records
rtk proxy "npx eslint ."       # lint, bypassing the RTK hook
```
