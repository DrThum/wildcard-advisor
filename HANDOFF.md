# HANDOFF

State of Wildcard Advisor as of **2026-07-27**, written to start a fresh
conversation.

This file is **state**, not rules. It says what is built, what is not, and what
to do next. It does not restate the domain — that lives in two places and this
file defers to both:

- **`CLAUDE.md`** — the Wildcard rules, the design constraints, and every
  decision about how advice may be phrased. Read it first.
- **`docs/dbc-findings.md`** — everything derived from the client, and the DBC
  traps. Read it before touching `tools/`.

If something here contradicts either, they win and this file is stale.

## Where things stand

**The pipeline is complete end to end.** A player can type an idea, name
build-defining cards, configure a provider, and get a rendered loadout with its
evidence, a watchlist of grants worth rolling, a recommended Path, and a link
that shares the whole thing. 416 tests passing; clean `typecheck`, `lint` and
`build`.

The one thing that has **not** happened is a call against a live model. Every
stage is verified against a fake provider and by inspecting real generated
prompts, which is why that is the next task.

Built in order, each layer done: data extraction → retrieval → prompt and
validator → UI → sharing.

## What exists

| Path                         | What it is                                                                                                                    |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `tools/dbc/`                 | WDBC (3.3.5a) reader, field probe, verified layouts for eight tables.                                                         |
| `tools/build-catalog.ts`     | **The extractor.** `pnpm catalog:build`. Needs `client/`.                                                                     |
| `tools/build-suggestions.ts` | Player-pick enrichment. `pnpm suggestions:build`.                                                                             |
| `data/catalog.json`          | **3,092 slottable cards + the five Paths. The only data the site reads.**                                                     |
| `data/suggestions.json`      | Co-pick graph + role/stat leans. Soft prior, never a filter.                                                                  |
| `src/data/`                  | Typed loaders for both files. Owns card _contents_.                                                                           |
| `src/domain/`                | Owns the _rules_, no I/O: grant schedule, card vocabulary, themes, utility needs, form/equip prerequisites, variant families. |
| `src/retrieval/`             | BM25 + theme/utility ranking. `buildIndex()` / `retrieve()`.                                                                  |
| `src/advisor/prompt.ts`      | **The prompt.** `buildPrompt()` + description cleaning.                                                                       |
| `src/advisor/response.ts`    | **The validator.** `parseAdvice()`; drops anything off-shortlist.                                                             |
| `src/advisor/advise.ts`      | `advise()` — retrieve → prompt → provider → validate.                                                                         |
| `src/llm/`                   | Provider-agnostic chat interface + OpenAI-compatible adapter.                                                                 |
| `src/ui/app.ts`              | **The page.** All the wiring and all the state there is.                                                                      |
| `src/ui/view-model.ts`       | The UI's pure half: labels, search, evidence phrasing. Tested.                                                                |
| `src/ui/advice-view.ts`      | Renders a loadout, its rejections, and the shortlist it came from.                                                            |
| `src/ui/share-code.ts`       | Build ⇄ link. Ids only, versioned, catalog-stamped.                                                                           |
| `src/ui/share-bar.ts`        | Copy-link and paste-import controls.                                                                                          |
| `src/ui/saved-advice.ts`     | The last loadout, in `localStorage`, restored on load.                                                                        |
| `src/ui/settings-pane.ts`    | Provider / model / key, stored in this browser only.                                                                          |
| `src/ui/required-picker.ts`  | "Build-defining cards" — name search over the pool.                                                                           |

### Measured costs

- Catalog: 1.6 MB raw / ~244 kB gzipped, emitted as a hashed asset, not bundled.
- Index build at page load: ~174 ms (BM25, plus theme and utility regex passes).
- A query: 1–8 ms. Only the model call is slow.
- A prompt: 11–13k tokens at 30 candidates per family; the utility section is
  ~2.5k of that. `MAX_OUTPUT_TOKENS` is 8,000 — a truncated reply is unparseable
  JSON, the one failure `parseAdvice` cannot degrade gracefully.
- A share link: ~600–1,300 characters for a full 40-entry build.

### Smoke tests against the real catalog

"a frost mage that freezes everything" → Deep Freeze / Frost Nova / Brain
Freeze / Frostbite. "tank build with taunts" → Challenging Roar / Mocking Blow /
Vigilance. Talent cards mostly lack Ascension tags, so they rank on description
text alone and are visibly noisier than abilities — **the first place to look if
shortlist quality disappoints.**

## What does not exist yet

- **No call has been made against a live provider.** See _The next task_.
- **No DOM test environment.** There is no jsdom or happy-dom, so `src/ui/` is
  tested only through its pure halves (`view-model.ts`, `share-code.ts`).
  Deliberate: adding one to assert on text content would be paying a dependency
  for what a pure function gives away. The cost is that rendering and event
  wiring are exercised only by building and serving the page.
- **No scraper.** `tools/scrape/` is empty and is probably unnecessary — the
  client is updated daily with the live season, so it is not the stale source
  CLAUDE.md's data-sources section anticipated.
- **No deploy workflow beyond the basics.** `base` is wired to
  `/wildcard-advisor/`, overridable with `BASE_PATH`.

## The next task

**One real call against a live provider.** Everything is tested against a fake,
so the first genuine reply is where prompt adherence gets its first real test:
the JSON shape, whether it fills all 16 slots, whether it stays on the
shortlist, and — the parts a validator structurally cannot check — whether it
justifies each utility watchlist entry by a need _this_ build actually has,
whether it commits to one coherent axis, and whether it discloses when the axis
was inferred rather than stated. The UI already surfaces every way it can go
wrong.

Then, in rough order:

1. Whether the shortlist limit (30 per family) wants tuning against real
   replies. It matters more now the prompt runs 11–13k tokens.
2. Talent shortlist quality — the known weak spot, for the tagging reason above.
3. A GitHub Pages deploy workflow.

## Deferred, with the reason

**Path-locked abilities.** The player reported that the advisor mixes abilities
requiring different Paths. Exactly one card in the catalog names a Path in its
text, so whatever makes an ability path-locked is **not in the extracted data**,
and it is not established whether it is a hard lock or a scaling preference.
That question has to be answered before anything is built on it. Explicitly
deferred by the player.

## Open question for the player

- Does a season reset invalidate the card pool, or only the roll tables? This
  decides whether a share link needs to survive a season (today it refuses to,
  by design — see `share-code.ts`).

Everything previously open has been answered and folded into CLAUDE.md: cards
are not class-restricted, there is no cost budget on the four starting
abilities, the co-pick UI is main-mode only, golden is scarcity rather than
power, a level grant cannot be chosen or rerolled, and a Path can be changed
freely at any time.

## Working notes

- **`client/` is 1.1 GB and gitignored.** Regenerate with `pnpm dbc:extract`
  (wraps `smpq`; archive list in `docs/dbc-findings.md`). The catalog is
  committed, so tests and builds do **not** need it — only `pnpm catalog:build`
  does. `pnpm data:build` re-extracts and rebuilds catalog + suggestions in one
  step.
- **`pnpm lint` output is mangled** by the user's global RTK hook. Use
  `rtk proxy "npx eslint ."` for real output.
- Commands are listed in `CLAUDE.md`.
