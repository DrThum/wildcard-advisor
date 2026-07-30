# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
pnpm dev                      # Vite dev server
pnpm build                    # typecheck + production build to dist/
pnpm test                     # vitest, single run
pnpm test -- catalog          # single file / name filter
pnpm test:watch
pnpm typecheck                # tsc --noEmit
pnpm lint                     # eslint
pnpm format                   # prettier --write

pnpm catalog:build            # regenerate data/catalog.json (needs client/)
pnpm suggestions:build        # regenerate data/suggestions.json (needs Data/Content)
pnpm dbc:probe <file.dbc>     # classify every field of an unknown DBC table
pnpm dbc:dump <file.dbc> [n]  # print the first n records as raw uint32s
```

`pnpm lint` output is currently mangled by the user's global RTK hook; run `rtk proxy "npx eslint ."` to see real ESLint output.

pnpm 11 reads settings from `pnpm-workspace.yaml`, not `package.json`'s `pnpm` field — esbuild's build script is allowlisted there.

## What this project is

A build advisor for **Ascension** (https://ascension.gg/), a private World of Warcraft server, specifically its seasonal **Wildcard Mode**.

Wildcard Mode rules, confirmed with the player:

- **The game is classless.** Every spell and every card is class-agnostic and can be held by any character. The `class` field on a catalog entry is _origin flavour_ — fine for labelling, never a filter, and a null class is not missing data. Ascension's 44 "classes" name thematic origins, not restrictions.
- Starting at level 10, the character receives **a random ability every even level** and **a random talent every odd level**. Level cap is **60**.
- On **prestige** (restarting from level 1 to chase a better build) the player **chooses 4 starting abilities outright**, and **slots skill cards** that guarantee specific unlocks during the run: **3 normal + 3 golden abilities, and 3 normal + 3 golden talents** — 12 cards. **Golden is a scarcity tier, not a stronger card** — same spell, same guarantee — so the split is about which copy the player owns, and advice must never claim a golden slot is better.
- A finished build therefore holds **30 abilities** (4 chosen + 26 level grants) and **25 talents**. Use `buildTotals()`, not `grantsByLevel()` — the latter counts only level grants and undercounts abilities by 4.
- **Only abilities available at level 1 can be among the 4 chosen outright**, because a prestige restarts the character there. Everything else can only arrive by a level grant or a slotted card. So the ability pool is **two disjoint pools, not one** — `isStartingAbility()` in `src/domain/cards.ts` is the rule, and retrieval, the prompt and the validator all enforce it structurally. Only **82 of 1,311** ability cards qualify, so the starting group must be shortlisted separately or it comes back empty.
- **A null `requiredLevel` is not level 1.** It means the card has no `CharacterAdvancementData.json` entry — 692 of the 1,311 ability cards — so it is _unknown_, and unknown is treated as not startable. Reading null as unrestricted would offer starts the game refuses, which is the same class of failure as naming a spell that does not exist.

- **The character also runs one of five Paths** — Path of Strength, Agility, Intelligence, Healing, or Duality. A Path is a stat specialisation, **not a card**: never slotted, never granted, never owned, and it costs none of the 16 picks. Confirmed with the player 2026-07-27: it can be **changed at any time, mid-run, at no cost and with no constraint**, which makes it the only recommendation this app produces that is free to get wrong. No prompt or UI string may present it as locked in, permanent, expensive, or chosen at prestige. The five live in `catalog.paths` (`data/catalog.json`), extracted from `CharacterAdvancement.dbc` by advancement type rather than by name; the model chooses one and `parseAdvice()` rejects anything outside the five, with no default filled in — the theme vocabulary cannot tell Strength from Agility, so the app has no second opinion to fall back on.

**The advisor's real output is a card loadout**, not a finished build: the level grants are random, so the actionable advice is which 4 abilities to start with and which 12 cards to slot before prestiging.

**Plus a watchlist, which is a different kind of claim.** Confirmed with the player 2026-07-26: a level grant cannot be chosen, rerolled or declined — it is a die roll, full stop. So the watchlist (up to 12 abilities and 12 talents) says which rolls are worth building around when they land, and no prompt or UI string may phrase it as a decision ("take this at level 24"). It is the one place a card is recommended for a reason other than the build's axis: a frost build also wants mana back and enough hit to land its spells, and none of that is frost. `src/domain/utility.ts` owns that second vocabulary — nine needs, orthogonal to themes, each carrying a `when` sentence that goes into the prompt so the model can check whether _this_ loadout has the need. An unconditional "take mana regeneration" is noise for a rage build.

The product goal: the player supplies an _idea_ (a playstyle, a theme, a goal) and/or a set of **build-defining cards** — spells and talents they have already decided the build is about — and the app suggests **valid, working builds** that fit. "Valid" is load-bearing — a suggestion that references a spell that does not exist on this server, or that assumes an interaction the server does not implement, is a failure, not a rough edge.

**Build-defining cards are a guarantee, not a hint.** Retrieval forces them into the shortlist whatever they score and never lets `limit` cut them; `parseAdvice()` pins any the model omits into the right group, displacing the model's lowest-priority pick there and reporting the trade. They are also the co-pick source for the player-pick prior. This is the one place the validator _adds_ to a reply rather than only dropping from it — legitimate because the card came from the player, out of a shortlist retrieval already vouched for, so nothing is being invented.

## Architecture decisions

**Fully static site, hosted on GitHub Pages.** There is no backend and no server-side compute. Every constraint below follows from this:

- All game data must be baked into the deployed artifact (or fetched from a static asset the build produces). No runtime database.
- Data collection (scraping, DBC extraction) is an **offline build-time or dev-time step**, not something the shipped site does. Keep it in a separate entry point from the site itself, and commit its output as versioned data files so the site build never depends on network access to Ascension.
- The LLM-powered build recommendation calls the model API **directly from the user's browser** using an API key the user supplies and that is stored locally in their browser. The key never transits a server we control, because there is no such server. Do not add telemetry, logging, or any code path that would send the key or the user's prompts anywhere other than the model provider.

**The LLM layer is provider-agnostic.** DeepSeek is the likely default but nothing is committed to it. `src/llm/provider.ts` defines the interface; adapters implement it. `src/llm/openai-compatible.ts` covers every provider speaking OpenAI's `/chat/completions` shape (DeepSeek, OpenAI, OpenRouter, local runtimes) — providers with a genuinely different API shape get their own adapter rather than distorting that one. Keep provider-specific concepts out of `provider.ts`.

CORS is a real constraint here, not a footnote: a static site can only use providers that permit browser-origin requests. A provider that rejects them cannot be supported without a proxy, which would defeat the no-backend design.

**Stack:** TypeScript, Vite, vitest, pnpm. Vanilla TS UI for now — the first milestone is data, and the UI shell is deliberately a placeholder. Introducing a framework is a live option once the UI carries real weight.

## Layout

- `src/domain/` — the model: spells, talents, catalog, the Wildcard grant schedule, and the prerequisite/redundancy rules. No I/O.
- `src/retrieval/` — BM25 over name/tags/description; narrows 3,092 cards to a shortlist.
- `src/advisor/` — the prompt, the reply validator, and the round trip that joins them.
- `src/llm/` — provider interface, adapters, registry, and localStorage-backed settings.
- `src/ui/`, `src/main.ts` — the site shell (placeholder).
- `tools/dbc/` — offline DBC reading. Never imported by the site.
- `tools/scrape/` — offline scraping of ascension.gg. Never imported by the site.
- `data/` — committed catalog output; the only data the site reads.

## Data sources

Two, and they are complementary rather than alternatives:

1. **Scraping ascension.gg / its database site.** Authoritative for what this server actually ships, including Ascension's own custom spells and any seasonal changes. Ascension exposes no structured API that we know of, so this is HTML scraping — fragile, and the scraper must fail loudly rather than silently produce a thin catalog.
2. **In-game client DBC extraction.** The client is **3.3.5a (WotLK)**, so the tables are the old `WDBC` format — not the `WDB2`/`WDB5`/`DB2` formats of later expansions. `tools/dbc/reader.ts` implements `WDBC` only and rejects anything else by magic.

Where the two disagree, the server's own data site is the tiebreaker for _availability_; the client files are the tiebreaker for _mechanics_. Record which source a given field came from — a build recommendation's credibility rests on it.

### Do not hardcode DBC field layouts from public documentation

The `WDBC` container is self-describing (record count, field count, record size, string block size), and that much is safe to rely on. What each field _means_ is not in the file. Published 3.3.5a `Spell.dbc` layouts describe a _stock_ client; Ascension ships custom spells and may have altered the tables, and it is not yet established whether Wildcard's content is in the client at all or is server-side only.

So: derive layouts empirically with `pnpm dbc:probe` against the real client and record what you find, rather than importing a field map from a wiki. `tools/dbc/probe.ts` classifies each field as string/float/int/flags by looking at the actual values — string columns are unmistakable because every record resolves to a valid, printable string-block offset.

## Current milestone

**The UI.** The data layer, retrieval and the prompt layer are done: `advise()` in `src/advisor/advise.ts` takes an idea and returns a validated loadout. Nothing renders it yet, and no call has been made against a live provider. See `HANDOFF.md` for exact state and next steps, and `docs/dbc-findings.md` for everything derived from the client so far.

**Recommendation validity is enforced structurally, in two places.** Retrieval decides what the model may see; `parseAdvice()` drops any pick that does not resolve to a card from **that group's** shortlist — the three loadout groups (starting abilities, ability cards, talent cards) are disjoint pools, so a wrong-slot pick is rejected rather than moved. The two watchlist groups draw from a wider pool — either ability pool, plus the utility lists — because a random grant is not constrained to level 1 the way a prestige pick is; family still is. They are resolved _after_ pinning, so a card guaranteed by a slot can never also be presented as a lucky roll. Neither guard may be relaxed into a warning — a recommendation naming a spell that does not exist on this server is the failure mode this project exists to avoid.

**Build the catalog from the card pool outward.** `SkillCard.dbc` yields 3,092 slottable spells against `Spell.dbc`'s 208,727 rows. Filtering `Spell.dbc` down is the wrong direction — most of it is internal, NPC, and test entries the player can never hold.

**Spell names are not unique.** Up to nine ids share a name in `Spell.dbc`, but exactly one is ever in the card pool. Resolve a card name _through_ `SkillCard.dbc`; resolving it against `Spell.dbc` directly picks the wrong row most of the time.

**Ascension's player-pick data is a soft prior, never a filter.** `data/suggestions.json` carries a co-pick graph and role/stat leans derived from real player behaviour — but from the **main mode, not Wildcard** (confirmed with the player), covering only 38% of the card pool, from a source file months staler than the DBCs. It may promote a candidate, never demote one, and a recommendation may say "commonly picked together by Ascension players" but never "these synergise". The graph is directed; do not symmetrise it. See `src/data/suggestion-data.ts`.

**Rarity is acquisition difficulty, and it is only ever a tie-break.** Cards are discovered by opening packs, so a `LEGENDARY` card is harder to _own_ than a `COMMON` one — it is **not a stronger spell**, and no prompt, ranking, or UI string may imply it is. Confirmed with the player: a guaranteed slot is worth more spent on a card that is hard to come by, so where two candidates fit the idea about equally, the rarer one goes first. `RARITY_WEIGHT` in `src/retrieval/retrieve.ts` is 0.05 against a 0..1 normalised text score — half the co-pick weight, because unlike co-picks every card has a rarity, so this term applies to the whole shortlist at once. It must never promote a card that fits the request worse. Rarity is also **not comparable across grades**: golden cards are harder to find than normal ones, so a normal Legendary and a golden Common are not on one scale and the question of which is rarer is not a real one. Every comparison the code makes is within one slot group, which is what keeps it like-for-like.

**Rarity comes from slottable copies only.** `SkillCard.dbc` assigns a rarity per record, and the `LUCKY` copy of a spell may carry a different one — aggregating all three families gave nine spells two tiers each (Cyclone as both `EPIC` and `LEGENDARY`). `LUCKY` is not slottable, so its tier describes a card the player cannot slot. `tools/build-catalog.ts` reads rarity from `DEFAULT`/`TALENT` records only, which makes every slottable card single-valued; the 31 LUCKY-only cards carry no rarity at all, and that absence must not be read as `COMMON`.

**`card.quality` is not rarity.** It comes from `CharacterAdvancementData.json`'s `Quality_Random`, is null for 1,761 of 3,092 cards, and disagrees with `rarities` where both exist (396 `RARE` cards are quality `Normal`). It is a different axis — the advancement roll table, not pack scarcity. Rank and display on `rarities`.

**Prerequisites are the only hard constraints in the catalog, and they come from the client.** Everything else the advisor weighs is a prior that can at worst produce a mediocre build; these produce a build the game refuses. `src/domain/requirements.ts` owns both, with no I/O and no policy — it says what is true of a set of cards and the advisor layer decides what to do about it.

- **157 cards are gated on a shapeshift form** (`requiresForms`), and 21 grant one (`grantsForm`). The requirement is an **any-of** — Maul lists Bear Form and Dire Bear Form, and no card in the pool grants Dire Bear Form, so an all-of reading makes 40 bear abilities permanently unusable. Retrieval force-includes the granting card whenever a gated card is shortlisted, because "Cat Form" matches none of the words a player types for a feral build and a shortlist that cannot express a valid answer is worse than a short one. `parseAdvice()` drops a gated pick nothing in the loadout unlocks. **The watchlist never satisfies a gate** — a level grant is a die roll, so satisfying Aethershred with a hoped-for Cat Form recommends a loadout that is uncastable most of the time.
- **The stance mask is ambiguous on its own and must be read with `AttributesEx2` bit 19.** Shred lists Cat Form because it is unusable outside it; Fireball lists Metamorphosis and Holy Light lists Spirit of Redemption, which are forms they are _also_ allowed in. Taking every non-zero mask as a requirement invents a prerequisite for 84 caster spells. See docs/dbc-findings.md — this one is not re-derivable by eye.
- **373 cards are gated on an equipped item** (`requiresEquip`). `subclasses: []` means "any item of the class", **not** the absence of a requirement. `twoHandedOnly` is derived from `ItemSubClass.dbc`'s handedness column, not from the subclass names, and it is what answers "a dual wielding melee hero" — ranged gates deliberately do not count against it, because a bow occupies the ranged slot and never competes with a second one-hander.

**Two cards that share modifiers are one spell, and a loadout wants one of them.** Ascension's own `@ext:This uses X modifiers.:ext@` marker (390 cards) is the only structured evidence in the client that Arcane Bullet is an Aimed Shot substitute or that Storm Maul and Dusk Maul are school reskins of Maul — 145 families with more than one member, covering 545 cards. `variantFamily()` keys a card under its parent, or under itself when it has none, so the two collide without a second pass. Retrieval collapses a family to its highest-ranked member **after** the theme sort, so the on-theme variant is the survivor and the shortlist does not spend nine lines on Lava Lash; `parseAdvice()` drops a second member if one still gets through. A build-defining card is never the one collapsed or dropped — the player named it, and retrieval is not the layer that argues with them.

**Coherence is a first-class ranking axis, and it is a prior plus a quota — never a filter.** Confirmed with the player 2026-07-26: a loadout should hang together (frost with frost, one damage style for melee, and for a tank _one_ mitigation stat rather than a spread). `src/domain/themes.ts` owns the vocabulary — the seven schools, `bleed`, `poison`, and `armor`/`dodge`/`parry`/`block`/`absorb` deliberately kept apart; `src/retrieval/theme.ts` decides which axes a request is on. Three rules in descending authority: the player's words (all named axes stand — a hybrid is a real build), then the axes their build-defining cards agree on, then inference from what was retrieved. Only inference is a guess, so it is the strictest and the prompt makes the model disclose it. `THEME_WEIGHT` (0.25) orders the shortlist and `THEME_QUOTA` (0.5) reserves half of each group for on-theme cards by promotion — both are needed, because a prior small enough to preserve relevance cannot beat an incidental exact-name match ("bleed-**focused**"), and one large enough would be a filter in disguise. **Nothing is ever dropped for being off-theme, and an unlabelled card is not an off-theme card** — 29% of abilities and 62% of talents carry no theme at all.

**Coherence is not the same instruction for abilities and for talents.** Confirmed with the player 2026-07-30: left to itself the model spends all ten ability picks on the axis, which reads well and plays badly — the ten guaranteed abilities are the only ones the build can count on, and the level grants hand out on-axis cards for free while handing out nothing reliably. So the prompt budgets `THEME_ABILITIES_MIN`..`MAX` (3–5) of the ten for the axis itself and tells the model to spend the rest on what the axis leaves open — survival, sustain, mobility, interrupt, hit — chosen off the `covers:` field on the ability candidate lines, **not** from the UTILITY list, which stays watchlist-only and is rejected in the loadout groups by `parseAdvice()`. Talents carry no such budget and get the opposite instruction: a talent modifies abilities the character already holds, so an off-axis talent modifies cards this loadout mostly will not have — the closer the fit, the better the pick.

**A budget the model cannot spend is worth nothing, so retrieval supplies the fillers.** Shortlist membership is decided by the text score, so a frost query retrieves frost and the ability list argues for exactly the loadout the budget exists to prevent. `addGapFillers()` appends up to `GAP_FILLERS` (6) need-covering abilities per ability group, from the same query-independent pool the watchlist uses, seeded with the needs the shortlist already covers so it fills what is missing rather than what is already there. Form-gated cards are excluded — a filler costing a second pick to unlock opens a gap rather than filling one — and talents get none, for the reason above. They are flagged `gapFiller` and labelled as such in the prompt, because "here for what it covers" and "here because it fits the request" are different claims and the model must not defend one as the other. Same class of mechanism as the form granters: retrieval bypasses `limit` where the shortlist would otherwise be unable to express a valid answer.

**Choosing what to add is the one place the wrong school differs from no school.** `themeFit()` scores an unlabelled card and a wrong-school card identically at zero, which is right for ranking the shortlist — nothing is dropped for being off-theme, and 29% of abilities carry no theme at all. But a frost caster will never fire Auto shot (labelled Physical) and can always use Blink (labelled nothing), so `themeConflict()` in `src/retrieval/theme.ts` separates the two and gap-filler selection sorts conflicts last. **A demotion, never a filter**: the pool for a given need can be thin, and dropping a card the theme data merely disagrees with could leave a need uncovered on the strength of a label. Schools only, and both sides must have one — a bleed build is physical anyway, and an armor card conflicts with nothing.

**Utility needs are a second vocabulary, and polarity is worse there than for themes.** Every need has a mirror-image effect naming it with the same words from the other side: "increases your chance to hit" is accuracy but "reducing the target's chance to hit" is a debuff; "spellcasting will not be interrupted" (Power Word: Shield) matches `interrupt` while being a defence against one; a snare names movement speed from the wrong end. So most rules carry `unless` patterns, and `utilityEvidence()` returns the matched span so the next false positive is found against the real catalog rather than by reasoning about regexes. Ascension also writes stats both ways round — Precision says "hit chance", Accuracy says "chance to hit" — so one phrasing alone silently loses half a need's pool. 1,170 of 3,092 cards carry at least one need; **an unlabelled card is not a useless one.** The list the model sees is a _spread over needs_, not a ranking: `UTILITY_PER_NEED` (2) is what stops `cooldown` (209 talents) crowding out `accuracy` (31).

**Themes come from Ascension's tags first, its tooltips second.** `Ability School:` covers 614 of 1,311 abilities but **11 of 1,750 talents**, and matching talents to abilities is the whole point — so prose patterns fill in behind the tags, taking talent school coverage to ~640. Two traps the patterns exist to avoid: **mitigation needs polarity** ("increases your armor _penetration_" and "can no longer be dodged" satisfy the naive keyword while meaning the opposite build), and **schools do not** (a spell reducing Fire resistance is still a Fire card). Use `themeEvidence()` to audit a label against the real catalog rather than reasoning about the regexes. Ascension's hybrid melee schools (`Firestrike`, `Froststrike`, `Shadowstrike`, `Holystrike`, `Spellstrike` → Arcane, `Stormstrike` → Nature) are tagged **both** Physical and their element, which is why a card's themes are a set and not one label.

**The domain module owns rules, the data module owns contents.** `src/domain/` holds the Wildcard rules (grant schedule, `buildTotals()`, card vocabulary) with no I/O; `src/data/` holds the shape of what the extractors actually emit. `src/domain/catalog.ts` once also declared `Spell` / `Talent` / `Catalog` types describing fields nothing populated — they were deleted. Do not reintroduce a type for data the extractor does not produce.

## Working notes

- Ascension's Wildcard Mode is a _seasonal_ server. Data has a shelf life; design schemas and file layouts so a re-scrape for a new season is a routine operation, not a migration.
- The user plays on this server and knows the game. Domain claims about WoW or Ascension mechanics should be verified against extracted data or asked about — not asserted from general WoW knowledge, which is frequently wrong for private servers.
