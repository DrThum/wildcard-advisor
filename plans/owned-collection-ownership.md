# Plan: Ingest owned-card collection and use it for ownership marks + golden-slot optimization

## Context

Wildcard slotting requires ownership: the 4 starting abilities and 12 slotted cards can only
be filled with cards the player has collected (opened from packs). Today the advisor is purely
aspirational — it recommends the best build regardless of what the player owns — which is correct
and stays that way. But the player has no way to see *which* of a recommendation they already own,
nor to exploit the one place ownership creates a real optimization: the **golden slots**.

The 12 slots are structured **3 golden + 3 normal** for abilities and the same for talents. A
golden slot takes only a golden copy; a normal slot only a normal copy (strict separation —
confirmed with the player). Golden copies are strictly harder to acquire. So if a recommended card
is already owned in golden, it should be placed in a golden slot — satisfying a scarce slot "for
free" and sparing the player from hunting a golden copy of some *other* pick. This is pure
acquisition-cost minimization, **not** "golden is a better card" — fully consistent with the
existing rarity-is-acquisition-difficulty rule.

Crucial framing: **today the golden/normal split is a distinction without a difference** — the
loadout collapses them (`abilityCards` = 3 golden + 3 normal = 6) and `prompt.ts:365–376`
deliberately forbids the model from distinguishing them. **Ownership is the only thing that gives
the split meaning.** Without an import, nothing changes; with one, the split becomes a real,
deterministic, acquisition-cost decision.

The player already wrote and re-pointed the in-game addon (`SkillCardsCollector`). Its "Export
Collection" button now emits, to the clipboard, four disjoint lists:

```json
{ "abilityNormal": [ { "cardId": N, "spellId": S, "rank": R }, ... ],
  "abilityGolden": [...], "talentNormal": [...], "talentGolden": [...] }
```

**Verified against the client and catalog:** `spellId` equals the catalog `spell` key exactly
(e.g. `1079` → Rip, `51514` → Hex). `cardId` `24614` and `24615` both carry `spellId 1079` — the
normal and golden copies of one card — so **grade comes from which list an entry sits in**, and
`cardId`/`rank` are irrelevant to us. Ownership is therefore a `Set<"spellId:grade">` membership
test with **no DBC bridge and no change to `build-catalog.ts`**.

## Design principles (decided during grilling)

1. **Ownership is a post-hoc overlay, invisible to retrieval, ranking, the prompt, the model
   contract, and `parseAdvice()`.** It never promotes, demotes, or filters a card. Retrieval and
   the model behave identically whether or not a collection is imported. This preserves the
   aspirational value (a fresh and a stacked account get the same build advice for the same idea).
2. **The golden/normal assignment is deterministic app code, never the model's job.** Given the 6
   fixed picks per group + the owned-set, choosing which 3 go golden is a brute-force optimization
   over the 20 ways to split 6 into 3+3. Lives in a pure domain module.
3. **The split is computed at render time** from `(Advice, OwnedCollection)`. The stored `Advice`
   and the share link keep their current shape — ownership never enters them (share links stay
   portable between players; ownership is per-account and must not travel).
4. **Level-1 abilities are auto-owned in both grades for every player.** The owned-set is seeded
   with all `isStartingAbility()` cards (both grades) *before* unioning the import. No talent
   baseline — there are no level-1 talents (talents start at level 10).
5. **Starting abilities are annotation-exempt** — everyone always owns them, so a badge is noise.
6. **Ownership marks appear everywhere else a card is shown** — the 12 slotted cards (grade-specific:
   "own the golden copy" vs "still to acquire (golden)"), the watchlist, and the required-picker
   search. The player uses watchlist marks to decide to slot a watched card instead; the advisor
   still only ever *phrases* the watchlist as die-roll grants.
7. **Account-wide, single collection.** Paste replaces it; timestamped; one-click clear reverts to
   aspirational-only mode. Malformed paste fails loudly (thin ownership set would wrongly report
   "you own nothing").

## Implementation

### 1. Domain: `src/domain/ownership.ts` (new, pure, no I/O)

- Types: `Grade = 'NORMAL' | 'GOLDEN'`; `OwnedCollection` wrapping a `Set<string>` of
  `` `${spellId}:${grade}` `` keys, with `owns(spell, grade): boolean`.
- `buildOwnedCollection(parsed, catalog)`: unions the four parsed lists with the **level-1
  baseline** — every `isStartingAbility()` card (`src/domain/cards.ts:157`) added as both grades.
  Ability lists → ability spellIds; talent lists → talent spellIds (kept separate only to validate
  the shape; the resulting set is keyed by spellId+grade regardless).
- `assignSlots(picks: readonly CatalogCard[], owned): { golden: CatalogCard[]; normal: CatalogCard[] }`
  — brute-force all `C(6,3)=20` splits, minimize `Σ cost`, where `cost(card→golden)=owns(golden)?0:2`
  and `cost(card→normal)=owns(normal)?0:1` (golden acquisition weighted heaviest). Deterministic
  tiebreak: lowest total, then preserve the model's pick order. Returns picks partitioned into the
  3 golden and 3 normal slots. Called independently for `abilityCards` and `talentCards`.
- `ownershipState(card, owned): { golden: boolean; normal: boolean }` for badge rendering.

Unit-tested like `requirements.ts`/`themes.ts`: own-0, own-1, own-3, own-4-golden overflow, a
level-1 card free-in-golden, empty collection.

### 2. Ingestion + persistence: `src/ui/owned-collection.ts` (new)

Mirror `src/ui/saved-advice.ts`: versioned key `wildcard-advisor.collection.v1`, functions
`saveCollection` / `loadCollection` / `clearCollection`, and a `parseCollection(text): ParsedCollection`
validator that rejects malformed JSON / missing lists / non-numeric spellIds (throws, like
`decodeAdvice` guards). Store the parsed lists + an `importedAt` timestamp.

### 3. Ingestion UI

A paste control modeled on `src/ui/share-bar.ts` (textarea + button, `<details>` disclosure): "Import
your collection". On import → `parseCollection` → `saveCollection` → re-render. Show "collection
imported <relative time> ago" and a "Clear collection" button. Wire into `src/ui/app.ts` alongside
the existing share bar.

### 4. Rendering the marks

- `src/ui/view-model.ts` (pure, tested): add helpers that, given `(Advice, OwnedCollection|null)`,
  compute (a) the golden/normal partition for `abilityCards`/`talentCards` via `assignSlots`, and
  (b) per-card badge state via `ownershipState`. When collection is `null`, return today's collapsed
  view (no split, no badges) — behavior is unchanged.
- `src/ui/advice-view.ts`: render the slotted cards under **Golden slots / Normal slots** subheadings
  when a collection exists; render badges ("Owned" / "Owned (golden)" / "Still to acquire (golden)")
  on slotted cards and watchlist entries. Starting abilities: no badge.
- `src/ui/required-picker.ts`: annotate search results with an owned indicator.

### 5. Untouched by design

`src/retrieval/*`, `src/advisor/prompt.ts`, `src/advisor/response.ts` (`parseAdvice`),
`src/advisor/advise.ts`, `src/ui/share-code.ts`, `tools/build-catalog.ts`, `data/catalog.json`.
The model still returns 6 collapsed ability cards + 6 talent cards; the split is a render-time
overlay.

## Verification

- **Unit:** `pnpm test` — new `ownership.test.ts` (assignment + baseline cases), `owned-collection`
  parse/validator tests, `view-model` badge/partition tests. Existing 416 tests stay green (nothing
  in retrieval/prompt/validator changes).
- **Typecheck/lint/build:** `pnpm typecheck`, `rtk proxy "npx eslint ."`, `pnpm build`.
- **Manual E2E:** `pnpm dev` → generate a loadout → paste the real sample collection export →
  confirm: (a) badges appear on slotted/watchlist/picker cards but not starting abilities; (b) the
  12 cards render as Golden/Normal slots with owned-golden picks placed in golden slots; (c) a
  level-1 ability slotted as golden shows as owned; (d) "Clear collection" reverts to the collapsed,
  badge-free view identical to today; (e) malformed paste shows a loud error.
- **Sanity:** the sample export (`spellId` 1079/51514/6770/1850/5782/280005) resolves to
  Rip/Hex/Sap/Dash/Fear/Halt — already confirmed against `data/catalog.json`.

## Open follow-ups (not blocking)

- Displaying the collected **rank** ("owned at rank 3") is deliberately out of scope; `rank` is
  stored but unused. Revisit only if the player decides they want it.
