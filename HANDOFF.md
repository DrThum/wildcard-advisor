# HANDOFF

State of Wildcard Advisor as of **2026-07-27**, written to start a fresh
conversation. Read `CLAUDE.md` first for the project's rules and constraints,
then `docs/dbc-findings.md` for how the game data was derived.

## Where things stand

**Milestone 1 (the data layer) is done.** The catalog exists, is committed, and
the site loads it. Ascension's player-pick data is extracted alongside it, and
the two competing catalog models are reconciled.

**Retrieval, the prompt layer and the UI are done too.** A player can type an
idea, name cards they hold, configure a provider, and get a rendered loadout with
its evidence, a watchlist of grants worth rolling, and a recommended Path. 388
tests passing, clean `typecheck`, `lint` and `build`. What has _not_ happened is
a call against a live model.

`data/catalog.json` holds **all 3,092 slottable cards** — every one with a name,
a full description, family/grade/rarity, and Ascension's own semantic tags. 1.6 MB
raw, 230 kB gzipped, emitted as a hashed build asset rather than bundled into JS.

It also holds the **five Paths** (added 2026-07-27, after a player reported the
advisor ignored them), in `catalog.paths` and deliberately not in `cards`. A Path
is a stat specialisation, not a card, and it is the one choice in the mode that
can be changed at any time for nothing — the model picks one from the five and
`parseAdvice()` rejects anything else. See CLAUDE.md and docs/dbc-findings.md.

**Card prerequisites and variant families landed 2026-07-27**, after the player
reported four related failures: abilities recommended without their requirements
(Aethershred with no Cat Form), a Polearm ability offered to a dual-wield build,
two equivalent spells picked together (Aimed Shot and Arcane Bullet), and two
school reskins of one spell (Storm Maul and Dusk Maul). All four were **missing
catalog data, not a weak selector** — the requirements were sitting unextracted in
`Spell.dbc` and the redundancy in Ascension's own `@ext` tooltip marker. Cards now
carry `requiresForms`, `grantsForm`, `requiresEquip` and `sharesModifiersWith`;
`src/domain/requirements.ts` owns the rules; retrieval, the prompt and
`parseAdvice()` all enforce them. See CLAUDE.md for the rules and
docs/dbc-findings.md for the derivation.

A fifth report — that the advisor mixes abilities requiring different Paths — is
**not addressed and was explicitly deferred by the player**. Exactly one card in
the catalog names a Path in its text, so whatever makes an ability path-locked is
not in the extracted data, and it is not yet established whether it is a hard
lock or a scaling preference. That question has to be answered before anything is
built on it.

### What exists

| Path                          | What it is                                                            |
| ----------------------------- | --------------------------------------------------------------------- |
| `tools/dbc/reader.ts`         | WDBC (3.3.5a) reader. Tested, including failure modes.                |
| `tools/dbc/probe.ts`          | Infers field types from data. `pnpm dbc:probe <file.dbc>`.            |
| `tools/dbc/layout.ts`         | Verified field offsets for all eight tables the catalog joins.          |
| `tools/build-catalog.ts`      | **The extractor.** `pnpm catalog:build`.                              |
| `data/catalog.json`           | **The committed catalog. The only data the site reads.**              |
| `src/data/catalog-data.ts`    | Typed loader + `abilityCards` / `talentCards`.                        |
| `tools/build-suggestions.ts`  | Player-pick enrichment. `pnpm suggestions:build`.                     |
| `data/suggestions.json`       | Co-pick graph + role/stat leans. 594 kB, 183 kB gzipped.              |
| `src/data/suggestion-data.ts` | Loader + `coPickBoost()` / `roleLean()`.                              |
| `src/retrieval/text.ts`       | Tokeniser: strips the client's `$`-template syntax, crude stemmer.    |
| `src/retrieval/retrieve.ts`   | **The retrieval step.** `buildIndex()` / `retrieve()`.                |
| `src/advisor/prompt.ts`       | **The prompt.** `buildPrompt()` + description cleaning.               |
| `src/advisor/response.ts`     | **The validator.** `parseAdvice()`; drops anything off-shortlist.     |
| `src/advisor/advise.ts`       | `advise()` — retrieve → prompt → provider → validate.                 |
| `src/domain/catalog.ts`       | 44 class labels, grant schedule, `buildTotals()`.                     |
| `src/domain/utility.ts`       | The utility-need vocabulary. `cardUtilities()` / `utilityEvidence()`. |
| `src/domain/cards.ts`         | Skill card families/grades/rarities, slot limits, loadout checks.     |
| `src/domain/requirements.ts`  | Form/equipment prerequisites and variant families. The hard rules.    |
| `src/llm/`                    | Provider-agnostic chat interface + OpenAI-compatible adapter.         |
| `src/ui/app.ts`               | **The page.** Loads data, builds the index, runs a query.             |
| `src/ui/view-model.ts`        | The UI's pure half: labels, search, evidence phrasing. Tested.        |
| `src/ui/advice-view.ts`       | Renders the loadout, the rejections and the shortlist.                |
| `src/ui/settings-pane.ts`     | Provider / model / key, stored in this browser only.                  |
| `src/ui/required-picker.ts`   | "Build-defining cards" — name search over the pool.                   |
| `docs/dbc-findings.md`        | **All derived game-data knowledge. Read this.**                       |

### What does not exist yet

- **No call has been made against a live provider.** The pipeline is verified
  against a fake provider, by inspecting the generated prompt, and by building
  and serving the page — not against a real model. This is the next thing worth
  doing, and the first place prompt adherence (JSON shape, whether all 16 slots
  get filled, whether the model stays on the shortlist) gets a real test.
- The UI is unexercised in a browser beyond the build: there is no DOM test
  environment in the project (no jsdom/happy-dom), so `src/ui/` is tested only
  through its pure view-model layer.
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
`rarities[]`, `class`, `tab`, `classSource`, `requiredLevel`, `quality`, `tags[]`,
`requiresForms[]`, `grantsForm`, `requiresEquip`, `sharesModifiersWith`.

Joined from eight sources:

| Source                                   | Contributes                 |
| ---------------------------------------- | --------------------------- |
| `SkillCard.dbc`                          | the pool, family, rarity    |
| `Spell.dbc`                              | name, rank, description, prerequisites |
| `CharacterAdvancementData.json`          | class, tab, level, quality  |
| `SkillLineAbility.dbc` + `SkillLine.dbc` | fallback class              |
| `SpellTags.dbc` + `SpellTagTypes.dbc`    | tags                        |
| `SpellShapeshiftForm.dbc`                | form names                  |
| `ItemSubClass.dbc`                       | weapon names, handedness    |

157 cards are form-gated, 21 grant a form, 373 are equipment-gated, and 386 sit
in a variant family (145 families have more than one member).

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
description (×1)**, and computes each card's coherence themes once (see _Build
coherence_ below) — 83 ms for 3,092 cards (54 ms before theme detection was added), so it
is page-load work, not build work. `retrieve(index, { idea, held, limit, suggestions })` returns ranked
`abilities` and `talents` separately (they fill different slots), each candidate
carrying `score`, `matchedTerms` and `matchedTags` so a recommendation can cite
its evidence.

Decisions worth not relitigating:

- **BM25, not embeddings.** No backend, so semantic search would mean shipping a
  model to the browser or burning an API round-trip before the real one. Live
  option later, once the prompt layer shows what lexical retrieval misses.
- **Robertson idf, floored at zero** — not Lucene's `log(1 + …)` variant, which
  never reaches zero. `Instant Cast` is on 76% of the pool; it must contribute
  _nothing_, not a little to every card that has it.
- **Letters-only tokenisation.** Descriptions are templates
  (`${$42208m1*8*$<mult>}`), so numbers are junk here; splitting on letters
  disintegrates every `$`-variable into fragments too short to survive.
- **Two query modes.** With an idea, text decides membership and `coPickBoost()`
  only reorders (weight 0.1) — a card the query never matched cannot ride in on
  the prior. With held cards and no idea ("I have these, what else?"), the prior
  _is_ the ranking, and says so via `score === 0`. With neither, it returns
  nothing rather than an arbitrary slice.
- **Family is the only narrowing.** Never class. A query mentioning "mage" ranks
  mage-flavoured cards up — that is the player's theme, not a restriction.
- **Rarity as a tie-break, weight 0.05** (`RARITY_WEIGHT`). Cards come from
  packs, so a Legendary is harder to _own_ and a guaranteed slot is worth more
  spent on it — it is not a stronger spell, and nothing may say it is. Half the
  co-pick weight on purpose: every card has a rarity, so this term touches the
  whole shortlist rather than the fraction the co-pick graph covers. Measured on
  the real catalog, it reorders the top 12 but almost never changes membership
  (typically one card). The exception is a query the text cannot separate —
  "healing support build for dungeons" returns 20 abilities inside a 0.07 score
  band, and there the tie-break decides 6 of the top 12, which is what a
  tie-break is supposed to do when everything genuinely ties.

Smoke-tested against the real catalog: "a frost mage that freezes everything"
returns Deep Freeze / Frost Nova / Brain Freeze / Frostbite; "tank build with
taunts" returns Challenging Roar / Mocking Blow / Vigilance. Queries run in
1–8 ms. Talent cards mostly lack tags, so they rank on description text alone
and are visibly noisier than abilities — the first place to look if shortlist
quality disappoints.

## The prompt layer — done

`src/advisor/` turns a shortlist into a validated loadout. Three modules, and
the split is the point: `prompt.ts` is deterministic and has no I/O,
`response.ts` never calls anything, and only `advise.ts` touches a provider.

**The anti-confabulation contract has two halves.** Retrieval decides what the
model may _see_; `parseAdvice()` decides what the player may be _shown_. A pick
that does not resolve to a card from the shortlist it was generated from is
**dropped**, not captioned — a caveat next to a spell that does not exist on
this server does not make it less wrong. Every rejection is reported in
`advice.problems` so the UI can say what happened.

The model answers with a spell id **and** the name, and both must agree with the
catalog. That redundancy is the confabulation detector: names are not unique in
`Spell.dbc`, so an id whose name does not match is a model reciting from memory
instead of reading the list. Other checks: wrong family (a talent for an ability
slot), duplicates (including a card that would guarantee a chosen starting
ability), and short or over-long groups — reported, never padded.

`buildPrompt()` states the mode's rules as constraints, each earning its place
by the failure it prevents: classless (no class gating), random grants (no plan
that depends on one), pick only from the list, and cite the given tags and
descriptions. Cards ranked up by the player-pick prior are labelled "commonly
picked together by Ascension players" — the exact phrasing that data licenses,
never "these synergise".

`describeForPrompt()` collapses the client's `${...}` / `$d` / `$?(x)[a][b]`
syntax to a literal `X` rather than deleting it. Deleting leaves "Deals $m1 to
$M1 damage" reading as the finished sentence "Deals to damage", which a model
will quote at the player as fact; "Deals X to X damage" is visibly a template.

A prompt runs 8.6–10.6k tokens at the default 30 candidates per family, and
11–13k once the utility lists are added (measured on the real catalog, three
representative ideas). The utility section costs ~2.5k of that; it was ~3.3k
before its candidate lines dropped their tag lists, which for those cards are
`Class: Mage, Specialization: Mage, Ability Type: Instant Cast` noise — they were
selected by `covers:`, so their `matchedTags` are empty by construction.
The candidate limit is now the obvious thing to tune against real replies.

**Golden is scarcity, not power** (confirmed by the player). Every pool spell
exists as both a normal and a golden card, so the 3+3 split is about which copy
the player owns, not which spell deserves the better slot. The prompt asks for
6 ability and 6 talent picks in priority order and says so, because inventing a
reason to prefer a golden slot would be inventing a mechanic.

**Card rarity is in the prompt as a tie-break.** Each candidate line carries
`rarity: EPIC`, and the system prompt defines rarity as how hard the card is to
_obtain_ — packs, not power — and permits it to decide only between candidates
that fit the request about equally. It explicitly forbids picking a worse fit
because it is rarer, justifying a pick by rarity alone, and comparing rarity
across the normal and golden slots (separate collections, so the comparison is
meaningless). Retrieval applies the same preference structurally at weight 0.05.

**The prompt asks for one coherent axis.** Each candidate line carries
`theme: Frost` (or `theme: Physical + Shadow` for a hybrid strike), and a
dedicated section states the axis and how it was established — the player's
words, their build-defining cards, or the tool's own inference, which the model
is told to disclose as such. The system prompt asks it to commit to a single
axis, to pick talents that serve the abilities, to name the axis in its summary,
and — the tank case the player raised — to choose _one_ mitigation stat rather
than spreading across armor, dodge and block. It gets the same warning the
co-pick data gets: sharing a theme is Ascension's classification, not evidence
that one card buffs another.

## Build coherence — the theme axis

Added 2026-07-26 at the player's request: the advisor should prioritise synergy
between abilities and talents rather than returning sixteen individually good
cards.

`src/domain/themes.ts` holds the vocabulary — the seven `Ability School:` values,
`bleed` (bleeds and DoTs), `poison` (poison and disease), and the mitigation
stats **kept as separate axes** (`armor`, `dodge`, `parry`, `block`, `absorb`)
because "choose one and build around it" is the advice and a merged `mitigation`
theme could not express it. Weapon-style axes were considered and deliberately
left out. `src/retrieval/theme.ts` decides which axes _this request_ is on.

**Prose patterns exist because the tags do not cover talents.** Ascension tags
`Ability School:` on 614 of 1,311 ability cards but on **11 of 1,750 talents** —
and matching talents to abilities is the entire point. Tags win where they exist;
name+description patterns fill in behind them. That takes talent school coverage
from 11 cards to ~640. Overall: 71% of abilities and 38% of talents carry at
least one theme, and **an unlabelled card is never treated as off-theme.**

**Mitigation needs polarity, schools do not.** "Increases your dodge chance" and
"can no longer be dodged" share a word and mean opposite things, as do
"increases armor" and "increases your armor _penetration_". Only the mitigation
and poison themes carry `unless` patterns; a spell that reduces Fire resistance
is still a Fire card. `themeEvidence()` returns the matched span so the
vocabulary stays auditable against the real catalog — it is how the
armor-penetration and cleanse-vs-build false positives were found.

**Ascension's hybrid melee schools are the interesting case.** `Firestrike`,
`Froststrike`, `Shadowstrike`, `Holystrike`, `Spellstrike` and `Stormstrike` are
tagged with **both** `Physical` and their element (verified against the catalog:
Spellstrike → Arcane, Stormstrike → Nature). Those cards bridge a weapon build
and a school build, so themes are a set per card, never one label.

**Three ways an axis is established, in descending authority:** the player's own
words (all of them — "fire and frost" is a hybrid, honoured as one); the axes
their build-defining cards agree on (quorum: at least half); or inference from
what the query retrieved. Inference is the only guess, so it is strictest — one
axis, needing ≥3 cards, ≥15% of tallied weight, and a 1.2× lead. "A tanky
character that can survive anything" inferred `parry` from a _single_ card before
the card-count floor was added; it now correctly reports no theme.

**Ranking uses a prior _and_ a quota, and the split is the important part.**
`THEME_WEIGHT` is 0.25 (five times the co-pick prior) and orders the shortlist.
But a prior alone cannot deliver coherence: for "bleed-focused melee dps" the
incidental word "focused" is an exact name match for a dozen unrelated talents
scoring 1.0, while real bleed talents sit near 0.3 — no weight small enough to
preserve relevance closes that gap, and one large enough would be a filter in
disguise. So `THEME_QUOTA` (0.5) reserves half of each group's shortlist for
on-theme cards by _promotion_: the best on-theme cards that missed the cut move
up, each displacing the weakest off-theme card that made it. Build-defining cards
are never displaced. That query went from 1/10 to 5/10 on-theme talents, pulling
in Deep Wounds, Trauma and Rend and Tear.

**Nothing is excluded for being off-theme.** The theme is a reading of the player
at best and a guess at worst. It reorders and it fills; it never filters, and a
card the shortlist had room for is still there.

## The watchlist — grants worth rolling

Added 2026-07-26 at the player's request: alongside the loadout, list the
abilities and talents worth having if they come up as random grants — both
on-theme and general utilities like hit rating or mana regeneration.

**A grant cannot be chosen, rerolled or declined.** Confirmed with the player.
So the watchlist is explicitly _not_ a plan, and the prompt and the UI both say
so: it tells the player which rolls are worth building around when they land.
The UI headings are "Abilities worth rolling" / "Talents worth rolling" and a
test guards them against the words take/pick/choose, because a heading like
"Abilities to take" promises a decision the game never offers.

**Utility is a second vocabulary, orthogonal to themes.** `src/domain/utility.ts`
holds nine needs — `accuracy`, `crit`, `haste`, `resource`, `cooldown`,
`sustain`, `defensive`, `mobility`, `control` — each with Ascension tags where
they exist (`Power Type: Mana Regeneration`, `Ability Type: Mobility`, the whole
`Crowd Control:` index) and prose patterns behind them, exactly as `themes.ts`
does. 1,170 of 3,092 cards carry at least one. A card may carry themes,
utilities, both or neither, and the three cases mean different things.

Each need also carries a **`when` sentence** that goes into the prompt verbatim
("the build runs out of mana, energy or rage before the fight ends"). The label
alone cannot support the judgement the model has to make — whether _this_
loadout has the need — and an unconditional "take mana regeneration" is noise
for a rage build.

**Polarity is worse here than for themes.** Every need has a mirror-image effect
naming it with the same words from the other side, and each `unless` rule exists
because it was caught mislabelling a real card:

- "Reducing the target's chance to hit" is an avoidance debuff, not accuracy.
- "You have a X% chance to hit your target with a Lightning Shield orb charge"
  (Static Shock) is a proc rate, not hit rating.
- "Spellcasting will not be interrupted by damage" (Power Word: Shield) matches
  `interrupt` while being a defence against one.
- "Lowers the target's movement speed" is a snare — `control`, not `mobility`.

Ascension also writes stats **both ways round**: Precision says "hit chance",
Accuracy says "chance to hit". One phrasing alone silently loses half the pool
of a need that only has ~30 cards, and the real generated prompt is where that
was caught.

**Retrieval gives the utility lists their own pass** (`rankUtility`), and it is
deliberately _not_ gated on the query — nothing in "a frost mage that freezes
everything" will ever retrieve a mana talent, and the build still wants one.
Ranked by the same priors as the shortlist, so a card that is both on-theme and
a source of mana leads. Then `UTILITY_PER_NEED` (2) caps each need, which is the
part doing the real work: `cooldown` matches 209 talents and `accuracy` 31, so a
pure ranking returns a page of cooldown talents and never mentions hit rating.
Capped at `UTILITY_LIMIT` (18) per family, and cards already on a shortlist are
excluded — they are in the prompt once already.

Two guards worth not losing: the utility pool never votes on theme inference (it
is off-axis by construction and a third of the catalog, so it would drown the
signal), and an empty shortlist yields an empty watchlist — no build, no
watchlist.

**Utility candidates are watchlist-only**, stated in the prompt. They were
selected for covering a need rather than for fitting the request, so letting them
into the twelve slots would spend the loadout's whole coherence budget on
hedging. A utility card that _is_ on the build's axis was already ranked into the
shortlist and can be slotted from there.

**Validation mirrors the loadout's, with two differences.** Watch groups draw
from either ability pool plus the utility lists (a grant is not a prestige pick,
so the level-1 rule does not apply; family still does), and a short watchlist is
never reported — the cap is this app's number, not a game rule. They resolve
_after_ pinning, and `claimed` is rebuilt from the final loadout rather than
amended, so a pinned build-defining card cannot also appear as a lucky roll while
a card pinning _displaced_ legitimately can.

**Costs:** index build went 83 ms → ~174 ms (utility detection is regex over
every tooltip, same as themes). The prompt grew ~2.5k tokens and
`MAX_OUTPUT_TOKENS` went 4,000 → 8,000, since a truncated reply is unparseable
JSON — the one failure `parseAdvice` cannot degrade gracefully.

## The UI — done

`src/ui/` is vanilla TS, one module per concern, mounted by `src/main.ts`. Still
no framework; the page is a form and a report, and nothing in it yet argues for
one.

- **`app.ts`** owns the wiring and all the state there is: catalog, index,
  suggestions, held cards, one in-flight request. The catalog and the BM25 index
  are built once at load (the index is ~54 ms) and kept, so a query is
  milliseconds and only the model call is slow. Catalog failure disables the
  form and says why; **suggestions failure does not** — the prior is enrichment,
  so the page falls back to text-only ranking and says so in the status line.
- **`view-model.ts`** is the UI's pure half — labels, name search, evidence
  phrasing — extracted so it can be tested in plain Node. There is no jsdom in
  this project, and adding one to assert on text content would be paying a
  dependency for what a pure function gives away. 20 tests, including one that
  guards the co-pick wording against the word "synergise".
- **`advice-view.ts`** renders three groups with a `4 / 4`-style slot count (shown
  even when full, so a short group reads as short rather than as a bug), every
  pick with its `why`, its description and its matched tags, then the two
  watchlist groups — set back, tooltips dropped, and showing a bare count rather
  than `8 / 12`, because the cap is not a game rule and a shortfall there is not
  real — then
  `advice.problems` under a "What was rejected" heading, then the whole shortlist
  in a `<details>`. Descriptions go through `describeForPrompt()` — the player
  sees the same collapsed `X` templates the model did, because they are the one
  who would otherwise read "Deals X to X damage" as a number.
- **`settings-pane.ts`** explains why a static site is asking for an API key,
  renders the stored key masked, and treats an empty key field as "leave it
  alone" rather than "clear it" (there is an explicit _Forget key_).
- **`required-picker.ts`** searches the pool by name substring, not through the
  BM25 index: the index answers "what fits this idea", this control answers "find
  the card I am thinking of". What it collects are _build-defining_ cards — ones
  the player has already decided on, guaranteed into the loadout — not cards they
  happen to own. It labels each result with the slot it would fill, since that is
  fixed by the card (level-1 abilities are starting picks) rather than chosen.
- **`dom.ts`** is a five-line `h()` helper. Everything sets `textContent`;
  nothing builds markup from strings, because card text and model prose both come
  from outside this codebase.

## The next task

**One real call against a live provider.** Everything so far is tested against a
fake, so the first genuine reply is where prompt adherence gets its first real
test — the JSON shape, whether it fills all 16 slots, whether it stays on the
list, and now whether it obeys the watchlist rules that a validator cannot
enforce: not repeating a loadout pick, and justifying each utility entry by a
need this build actually has. The UI already surfaces every way it can go wrong.

Then, in rough order: whether the shortlist limit (30 per family) wants tuning
against real replies, which matters more now the prompt runs 11–13k tokens; talent shortlist quality, which is the known
weak spot since talent cards mostly lack tags; and a deploy workflow for GitHub
Pages (`base` is already wired to `/wildcard-advisor/`, overridable with
`BASE_PATH`).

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
- **`card.quality` is not `card.rarities`.** `quality` is `Quality_Random` from
  `CharacterAdvancementData.json` — null for 1,761 of 3,092 cards and often
  disagreeing with the card's rarity. Rank and display on `rarities`.
- **A card's `LUCKY` copy can carry a different rarity from its slottable one**
  (nine spells do). Rarity is read from `DEFAULT`/`TALENT` records only, so the
  31 LUCKY-only cards have no rarity — an absence, never `COMMON`.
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
- **What does a GOLDEN card do differently?** Nothing mechanical — same spell,
  same guarantee, a rarer card to own. So the 3+3 normal/golden split is not a
  ranking axis, and advice must not claim a golden slot is stronger. Confirmed
  by the player 2026-07-26.

## Commands

```bash
pnpm dev / build / test / typecheck / format
pnpm catalog:build             # regenerate data/catalog.json (needs client/)
pnpm suggestions:build         # regenerate data/suggestions.json (needs Data/Content)
pnpm dbc:probe <file.dbc>      # classify fields of an unknown table
pnpm dbc:dump <file.dbc> [n]   # raw uint32 records
rtk proxy "npx eslint ."       # lint, bypassing the RTK hook
```
