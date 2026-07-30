/**
 * The prompt: turning a shortlist into something a model can answer safely.
 *
 * Retrieval already decided *what the model may see* (see `retrieval/retrieve.ts`),
 * so this module's job is narrower than it looks. It does not have to make a
 * model knowledgeable about Ascension; it has to make it pick from a list,
 * quote the list back verbatim, and not dress a guess up as a mechanic.
 *
 * ## What the model is asked to produce
 *
 * The loadout first: 4 abilities chosen outright and 12 slotted cards, which is
 * the entire part of a build the player decides. That is the deliverable, and
 * nothing about the random grants may be dressed up as a second one.
 *
 * ## Coherence is an axis, not a quota of on-theme cards
 *
 * The model's own instinct, left alone, is to spend all ten ability picks on
 * the axis: ten frost spells for a frost build. That reads well and plays
 * badly, because the ten guaranteed abilities are the only ones the build can
 * count on, and a character with no escape, no sustain and no interrupt does
 * not get to cast the tenth frost spell. So the ability picks carry a budget
 * (`THEME_ABILITIES_MIN`/`MAX`) and the rest are told to fill what the axis
 * leaves open, chosen off the `covers:` field the candidate lines already
 * carry. Talents get the opposite instruction and no budget at all: a talent
 * modifies abilities the character holds, so off-axis talents modify cards this
 * loadout mostly will not have.
 *
 * The gap-fillers come from the *ability* lists, not the UTILITY list, which is
 * watchlist-only in the prompt and rejected in the loadout groups by
 * `parseAdvice()`. The distinction is not cosmetic: utility candidates were
 * selected for covering a need without having to match the request at all,
 * while an ability-list card that happens to cover one was ranked for the
 * request first.
 *
 * ## ...and a watchlist, which is a different kind of claim
 *
 * 26 of a build's 30 abilities and all 25 talents arrive by dice the player
 * cannot choose, reroll or decline (confirmed with the player). So a watchlist
 * is explicitly *not* a plan: it is a reading list, telling the player which
 * rolls are worth building around when they land and which are filler. The
 * prompt has to say that plainly, because a model given a list of cards will
 * otherwise write "pick this at level 24" -- advice about something the player
 * cannot act on, which is the same failure as naming a spell that does not
 * exist, only harder to spot.
 *
 * The watchlist is also the one place a card gets recommended for a reason
 * other than the build's theme. A frost build wants frost cards, and it wants
 * mana back and enough hit to land its spells, and none of that is frost. The
 * utility candidate list carries those (see `domain/utility.ts`); the model is
 * told to include a utility card only when the build has that need, and to say
 * which need it is -- an unconditional "take mana regeneration" is noise for a
 * rage build.
 *
 * ## Grades are not a mechanical axis
 *
 * Every spell in the pool exists as both a normal and a golden card (1,490
 * DEFAULT pairs, 1,750 TALENT pairs -- see docs/dbc-findings.md), and the
 * player confirmed golden is a scarcity tier, not a stronger effect. So the
 * 3+3 split is about which copy the player happens to own, not about which
 * spell deserves the better slot. The model is asked for 6 ability cards and 6
 * talent cards in priority order and is told the split is scarcity, because
 * inventing a reason for a golden slot would be inventing a mechanic.
 *
 * ## The two ability groups are different pools, not one list used twice
 *
 * A prestige restarts the character at level 1, so the 4 abilities chosen
 * outright can only be ones available there. Retrieval already separates them
 * (see `isStartingAbility`), and the model is given the two lists separately
 * rather than one list plus a rule to apply -- a rule it can only follow by
 * reading a level it was never shown. Making the pools structural means a start
 * the game would refuse is not expressible in the reply at all.
 *
 * ## Build-defining cards are stated as a constraint, not a preference
 *
 * The player marks cards the build is *about*. Those are non-negotiable, and
 * `advise()` pins any the model drops, so asking for them here is about getting
 * a coherent build reasoned *around* them rather than about enforcement. The
 * enforcement is structural, because a prompt cannot guarantee anything.
 *
 * ## The Path is a different kind of recommendation again
 *
 * Five Paths exist (see `data/catalog-data.ts`), the character runs under
 * exactly one, and the player can swap it whenever they like, mid-run, for
 * nothing — confirmed with the player. So it is neither a slot nor a die roll:
 * it is the one recommendation here that costs nothing to get wrong, and the
 * prompt says so, because a model told to choose a specialisation will
 * otherwise write it up as a commitment and invite the player to agonise over a
 * decision they can undo in a second.
 *
 * It is asked for *after* the sixteen picks, in the schema and in the ordering,
 * because it follows from them: the Path that suits a build is a fact about the
 * cards already chosen, and a model that names it first is choosing a build to
 * fit a Path instead. The whole list of five goes in every prompt — it is five
 * lines, so there is nothing for retrieval to narrow.
 *
 * ## Ids, not names, and both
 *
 * Picks are made by spell id: names are not unique in `Spell.dbc` (up to nine
 * ids share one), so a name alone cannot identify a card. The model is also
 * asked to echo the name, purely so the validator can catch a mismatch --
 * an id and name that disagree is the signature of a model reciting from
 * memory instead of reading the list.
 */

import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import type { CatalogPath } from '../data/catalog-data.ts';
import type { ChatMessage } from '../llm/provider.ts';
import { SLOTS, STARTING_ABILITY_LEVEL, cardRarity } from '../domain/cards.ts';
import { themeLabel } from '../domain/themes.ts';
import { ALL_UTILITIES, utilityLabel } from '../domain/utility.ts';
import type { BuildTheme } from '../retrieval/theme.ts';

/** Starting abilities chosen outright at prestige, before levelling. */
export const STARTING_ABILITIES = 4;

/** Ability cards to slot: the normal and golden slots together. */
export const ABILITY_CARD_PICKS = SLOTS.abilityNormal + SLOTS.abilityGolden;

/** Talent cards to slot, likewise. */
export const TALENT_CARD_PICKS = SLOTS.talentNormal + SLOTS.talentGolden;

/**
 * Watchlist entries per family: grants worth having if the dice produce them.
 *
 * A cap rather than a target, and the only count in this module that is not a
 * game rule. Twelve is roughly a quarter of the 51 grants a run hands out —
 * enough to be worth scanning before a run and short enough that the player can
 * actually hold it in their head while levelling. A short watchlist is fine and
 * is never padded, exactly as with the slot groups.
 */
export const WATCH_ABILITIES = 12;
export const WATCH_TALENTS = 12;

/**
 * How many of the ten guaranteed abilities should be the theme's payload.
 *
 * The other six are for what the theme is not: staying alive, keeping a
 * resource up, closing or breaking distance, landing a cast. Confirmed with the
 * player 2026-07-30 — left to itself the model spends all ten picks on the axis
 * and produces a build that cannot function.
 *
 * A range rather than a number because the right count depends on the axis: a
 * caster's rotation is two or three spells and the rest is upkeep, while a
 * feral build spends a pick on the form before it casts anything.
 *
 * Abilities only. Talents have no such budget: a talent modifies abilities the
 * character already has, so an off-axis talent modifies cards this loadout will
 * mostly never hold, and the more of them sit on the axis the better.
 */
export const THEME_ABILITIES_MIN = 3;
export const THEME_ABILITIES_MAX = 5;

/**
 * Description budget per candidate, in characters.
 *
 * The median card description is 158 characters and the longest is 837. Cutting
 * at 240 leaves ~90% intact while stopping a handful of wall-of-text cards from
 * crowding out other candidates.
 */
const DESCRIPTION_LIMIT = 240;

/** Tags shown per candidate, most relevant first. */
const TAG_LIMIT = 6;

export interface AdviceRequest {
  /** The player's own words. May be empty when they only supplied cards. */
  readonly idea?: string;
  /**
   * The shortlist. Nothing outside it can be recommended, and the
   * build-defining cards are read back off it rather than passed separately --
   * one source of truth means the prompt cannot name a must-have the model was
   * never offered.
   */
  readonly retrieval: RetrievalResult;
  /**
   * The five Paths, whole. Not retrieved and not ranked — there are five, the
   * player runs one, and which one suits follows from the loadout rather than
   * from the request. Omitted, and the prompt asks for no Path at all.
   */
  readonly paths?: readonly CatalogPath[];
}

/** The build-defining cards, in the group each one has to be picked into. */
function requiredByGroup(retrieval: RetrievalResult): {
  startingAbilities: readonly Candidate[];
  abilities: readonly Candidate[];
  talents: readonly Candidate[];
} {
  const only = (cs: readonly Candidate[]) => cs.filter((c) => c.required);
  return {
    startingAbilities: only(retrieval.startingAbilities),
    abilities: only(retrieval.abilities),
    talents: only(retrieval.talents),
  };
}

/**
 * Makes a card description readable to a model.
 *
 * The client's substitution syntax (`${$m1*$<mult>}`, `$d`, `$?(s70937)[a][b]`)
 * is meaningless outside the game, and the numbers it would resolve to depend on
 * the character casting the spell -- so every variable collapses to a single
 * placeholder rather than being deleted. Deleting leaves holes that read as
 * finished sentences: "Deals $m1 to $M1 damage" becomes "Deals to damage",
 * which a model will happily quote at the player. "Deals X to X damage" is
 * visibly a template and cannot be misread as a fact.
 *
 * Conditional blocks go entirely: only one branch is ever true, and the prompt
 * has no way to know which. `@ext:...:ext@` is the extended-tooltip marker --
 * the prose inside is real and kept, the markers are not.
 *
 * `limit` defaults to the per-candidate budget. It is raised only for the five
 * Paths, where the whole text is the choice and there is no crowding to guard
 * against.
 */
export function describeForPrompt(description: string, limit = DESCRIPTION_LIMIT): string {
  const cleaned = description
    .replace(/@ext:/g, ' ')
    .replace(/:ext@/g, ' ')
    // The client's colour markup: `|cFFFFFFFFSpell Power|r` highlights a term.
    // The words are real and stay; the codes are for a renderer we are not, and
    // 568 cards carry them -- left in, they reach the player's screen literally.
    .replace(/\|c[0-9a-fA-F]{8}/g, '')
    .replace(/\|r/g, '')
    // Markers whose whole payload is a spell id -- `@s:986203:0@` embeds another
    // spell's tooltip, `@req:300036@` and `@unlockby:48525@` name a prerequisite.
    // We cannot resolve any of them into prose, and an id is not a sentence.
    // Deliberately keyed on a numeric payload, so a marker carrying real text
    // (`@wflocation:If it Troll Sweats...`) is left alone.
    .replace(/@[a-zA-Z]+:\d+(:\d+)*@/g, ' ')
    .replace(/\$\?[^[]*(\[[^\]]*\])+/g, ' ')
    .replace(/\$\{[^}]*\}/g, 'X')
    .replace(/\$<[^>]*>/g, 'X')
    // Not `.`: a variable at the end of a sentence must not eat the full stop.
    .replace(/\$[\w/;:*+-]*/g, 'X')
    .replace(/\bX(\s+X)+\b/g, 'X')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > limit ? `${cleaned.slice(0, limit).trimEnd()}…` : cleaned;
}

/**
 * One candidate line.
 *
 * Matched tags lead, because those are the reason the card is on the list at
 * all, and a model that cites them is citing Ascension's own classification
 * rather than its impression of the spell.
 */
function renderCandidate(candidate: Candidate, showTags = true): string {
  const { card } = candidate;
  const tags = showTags
    ? [
        ...candidate.matchedTags,
        ...card.tags.filter((t) => !candidate.matchedTags.includes(t)),
      ].slice(0, TAG_LIMIT)
    : [];

  const parts = [`[${card.spell}] ${card.name}`];
  if (candidate.required) parts.push('BUILD-DEFINING — must be picked');
  // Said on the line as well as in the section header, because the header is a
  // hundred lines up by the time the model reaches these and the distinction is
  // the whole reason they are on the list: a gap filler is here for what it
  // covers, not because it fits the request.
  if (candidate.gapFiller) parts.push('gap filler — offered for coverage, not for fit');
  // Prerequisites lead the rest of the line because they are the only facts here
  // that can make a pick *wrong* rather than merely suboptimal. Everything below
  // -- rarity, theme, covers, co-picks -- ranks candidates that all work.
  if (card.requiresForms.length > 0) {
    parts.push(`REQUIRES ${card.requiresForms.join(' or ')}`);
  }
  if (card.grantsForm) parts.push(`grants ${card.grantsForm}`);
  if (card.requiresEquip) {
    const { itemClass, subclasses, twoHandedOnly } = card.requiresEquip;
    const what = subclasses.length > 0 ? subclasses.join(' or ') : `any ${itemClass}`;
    parts.push(`REQUIRES ${what}${twoHandedOnly ? ' (two-handed, so no dual wielding)' : ''}`);
  }
  // Named with the parent rather than as a bare "variant", so the model can see
  // at a glance that two lines on the same list are the same spell twice.
  if (card.sharesModifiersWith) parts.push(`variant of ${card.sharesModifiersWith}`);
  const rarity = cardRarity(card);
  // Acquisition scarcity, and labelled as such. Written next to the name because
  // the model has to weigh it against every other line on the card, but written
  // as "rarity" rather than as a score so it cannot read as a quality rating.
  if (rarity) parts.push(`rarity: ${rarity}`);
  if (card.rank) parts.push(card.rank);
  // The coherence axes, named so the model can match a talent to an ability
  // without re-reading both tooltips for the word "frost". Written as "theme"
  // rather than as a match/no-match verdict because a card on two axes is
  // genuinely on both, and which one matters is the model's call.
  if (candidate.themes.length > 0) {
    parts.push(`theme: ${candidate.themes.map(themeLabel).join(' + ')}`);
  }
  // The general needs the card serves, orthogonal to its theme. On every line
  // rather than only the utility list, because a shortlisted card that is both
  // on-theme and a source of mana is the pick that costs nothing, and the model
  // cannot see that from a description it is skimming.
  if (candidate.utilities.length > 0) {
    parts.push(`covers: ${candidate.utilities.map(utilityLabel).join(', ')}`);
  }
  if (tags.length > 0) parts.push(tags.join(', '));
  const description = describeForPrompt(card.description);
  if (description) parts.push(description);
  // Stated in the players' terms, not as a synergy claim: the co-pick graph is
  // main-mode behaviour, and calling it synergy would assert an interaction the
  // server may not implement.
  if (candidate.coPick > 0) parts.push('commonly picked together by Ascension players');

  return `- ${parts.join(' | ')}`;
}

/**
 * `showTags` is off for the utility lists, and it is a real saving rather than
 * a cosmetic one: those candidates were selected by `covers:`, so their
 * `matchedTags` are empty and the fallback is whatever tags the card happens to
 * carry -- `Class: Mage, Specialization: Mage, Ability Type: Instant Cast` and
 * so on. That is a third of the section's length telling the model nothing it
 * can act on, on lists that already exist to be skimmed.
 */
function renderCandidates(candidates: readonly Candidate[], showTags = true): string {
  return candidates.length > 0
    ? candidates.map((c) => renderCandidate(c, showTags)).join('\n')
    : '(none)';
}

/**
 * The rules of the mode, plus the rules of answering.
 *
 * Written as constraints rather than encouragement: every line here exists
 * because its absence produces a specific failure -- a recommendation naming a
 * spell that does not exist on this server, gating a card on class, planning
 * around a grant the player cannot control, or upgrading "players pick these
 * together" into "these synergise".
 */
function systemPrompt(withPath: boolean): string {
  return [
    'You advise players of Ascension Wildcard Mode, a seasonal mode on the Ascension',
    'private World of Warcraft server. You recommend a prestige loadout.',
    '',
    'How the mode works:',
    '- The game is CLASSLESS. Every spell and card can be held by any character.',
    '  Class names are origin flavour only. Never say a card is unavailable to the',
    '  player, and never gate a pick on class, race, or spec.',
    '- From level 10 to the cap of 60 the character is granted a random ability at',
    '  every even level and a random talent at every odd level. These are dice. Do',
    '  not build a plan that depends on receiving a particular grant.',
    '- What the player controls is prestige: they choose ' + String(STARTING_ABILITIES),
    '  starting abilities outright, and slot ' + String(ABILITY_CARD_PICKS + TALENT_CARD_PICKS),
    '  skill cards that guarantee specific unlocks during the run —',
    `  ${String(ABILITY_CARD_PICKS)} ability cards and ${String(TALENT_CARD_PICKS)} talent cards.`,
    '- Ability slots and talent slots are separate; a talent can never fill an',
    '  ability slot or the reverse.',
    ...(withPath
      ? [
          '- The character also runs under exactly one PATH, a stat specialisation.',
          '  A Path is not a card: it is never slotted, never granted, never owned,',
          '  and it costs none of the 16 picks. The player can switch Path at any',
          '  time, including mid-run, for nothing and with no restriction.',
        ]
      : []),
    `- A prestige restarts the character at level ${String(STARTING_ABILITY_LEVEL)}, so an ability can only be`,
    '  chosen outright if it is available there. The candidate lists below are',
    '  already split accordingly: starting abilities come from the STARTING list and',
    '  nowhere else, and the ABILITY CARD list holds abilities that can only be',
    '  reached by a slotted card or a level grant. Never move a card between them.',
    '- Each of those slot groups is split into normal and golden copies. Golden is a',
    '  scarcity tier only — the same spell, the same guarantee, a rarer card. So',
    '  order your picks by importance and do not claim a golden slot is stronger.',
    '- Cards are collected by opening packs, so each one carries a rarity: COMMON,',
    '  UNCOMMON, RARE, EPIC, LEGENDARY. Rarity is how hard the card is to OBTAIN. It',
    '  is not power, and a LEGENDARY card is not a better spell than a COMMON one.',
    '  Use it only to break ties: where two candidates fit the request about equally',
    '  well, prefer the rarer one, because a guaranteed slot is worth more spent on a',
    '  card that is hard to come by than on one the player will run into anyway.',
    '  Never pick a card that fits the request worse because it is rarer, and never',
    '  justify a pick by rarity alone. Do not compare rarity across the normal and',
    '  golden slots — those are separate collections and the comparison is meaningless.',
    '',
    'Prerequisites, which are hard rules and not preferences:',
    '- A card marked REQUIRES <form> cannot be used at all outside that form. If you',
    '  pick one, the loadout must ALSO contain a card that grants the form — look for',
    '  "grants <form>" on the candidate lists — or the pick will be rejected. Picking',
    '  Aethershred without Cat Form gives the player a card they can never cast.',
    '- A card marked REQUIRES <weapon> needs that weapon equipped. Do not mix cards',
    '  that demand weapons the player cannot wield at once, and if the request names a',
    '  weapon style, respect it: a card marked two-handed cannot be used by a build',
    '  that dual wields, however well it otherwise fits.',
    '- A card marked "variant of X" is the same spell as X, reskinned to a different',
    '  damage school or renamed. Pick AT MOST ONE card from such a family — including',
    '  X itself. A second one adds no scaling the first did not already provide, and',
    '  spends a slot for nothing. Choose the member whose damage school matches the',
    '  build; if none does, choose the one that fits the request best.',
    '',
    'How you must answer:',
    '- Pick ONLY from the candidate lists below. Every pick must copy a spell id and',
    '  its name exactly as listed. Never name a spell that is not on the list, even',
    '  if you are confident it exists in World of Warcraft — this is a private',
    '  server with custom and renamed spells, and an unlisted name will be rejected.',
    '- If the lists cannot fill a group, return fewer picks and say why. A short',
    '  honest loadout beats a padded one.',
    '- Cards marked BUILD-DEFINING are the player’s own decision, not a',
    '  suggestion. Every one must appear in your picks, in the group it is listed',
    '  under. Build the rest of the loadout around them and explain how the other',
    '  picks support them. Do not argue that a better card exists — if one does,',
    '  say so in the caveats and pick the build-defining card anyway.',
    '- Justify picks from the text you were given: the card descriptions and',
    "  Ascension's own tags. Do not assert an interaction between two spells unless",
    '  both descriptions state it. If cards are marked "commonly picked together by',
    '  Ascension players", you may say exactly that — it is player behaviour data,',
    '  not evidence that the server implements a synergy.',
    '- Be concrete and brief. One or two sentences per pick.',
    '',
    'Build for coherence, not for sixteen individually good cards:',
    '- Commit to ONE axis and let the whole loadout serve it. For casters that',
    '  means keeping to a school of magic; for melee a damage style such as',
    '  physical or bleeds; for a tank ONE mitigation stat — armor, or dodge, or',
    '  block — never a spread across all of them. A loadout that hedges across',
    '  three axes is worse than a narrower one, because only 16 cards are chosen',
    '  and everything else the character gets is random.',
    '- Coherence is about the axis, NOT about spending every pick on it. The ten',
    `  abilities you choose (${String(STARTING_ABILITIES)} starting + ${String(ABILITY_CARD_PICKS)} slotted) are the only ones the`,
    '  build is guaranteed, and a character that casts nothing but its axis dies,',
    '  runs dry, or never reaches the target. So:',
    `  * ${String(THEME_ABILITIES_MIN)} to ${String(THEME_ABILITIES_MAX)} of the ten are the axis itself — the damage or healing the`,
    '    build is for, plus any form or weapon those cards require.',
    '  * The rest fill the gaps that axis leaves: survival, resource sustain,',
    '    mobility, an interrupt or a way to break out of control, enough hit to',
    '    land. Take them from the STARTING and ABILITY CARD lists, where the',
    '    "covers:" field names what each card supplies. Do NOT take them from the',
    '    UTILITY list — those are watchlist-only.',
    '  * Choose each gap-filler for what THIS loadout lacks, and say which gap it',
    '    fills. If the axis cards already supply it, spend the pick elsewhere: a',
    '    build whose damage cards already heal does not need another heal.',
    '  A seventh on-axis ability is worth much less than the first way to survive',
    '  a pull, because the random grants from level 10 to 60 hand out on-axis',
    '  cards for free and hand out nothing reliably.',
    '- TALENTS are the opposite, and are where coherence is won or lost. A talent',
    '  modifies abilities the character already has, so an off-axis talent mostly',
    `  does nothing here. Put as many of the ${String(TALENT_CARD_PICKS)} on the axis as the list allows —`,
    '  the closer the fit, the better the pick — and say which ability each one is',
    '  there to support. Only reach off-axis when the talent list genuinely has',
    '  nothing left that fits, and say so when you do.',
    '- Candidate lines carry a "theme:" field naming the axes that card sits on.',
    '  Use it. Some cards sit on two — Ascension has hybrid melee schools such as',
    '  Froststrike and Shadowstrike — and those are the ones that bridge a weapon',
    '  build and a school build. A card with no theme listed is NOT off-theme; it',
    '  is one nothing in the data labelled, so judge it on its description.',
    '- Name the axis you chose in the summary, in the first sentence.',
    '- Sharing a theme is not an interaction. Two cards are both Frost because',
    '  Ascension classifies them that way, which is a reason to pick them together',
    '  and not evidence that one buffs the other. Only claim an interaction when',
    '  both descriptions state it, exactly as with the co-pick note above.',
    '',
    ...(withPath
      ? [
          'Also choose ONE PATH, from the five listed below and nowhere else.',
          '- Choose it from the loadout you just picked, not from the request, and name',
          '  the picks that drive it — "the loadout is all Strength-scaling melee" is a',
          '  reason, "you asked for a warrior" is not.',
          '- Read what each Path actually grants. They are stat specialisations: which',
          '  one suits depends on the stats your picks scale with, and on whether the',
          '  build deals damage or heals.',
          '- Path of Duality is for a build that genuinely does both physical and magic',
          '  damage, which its own text says. Do not choose it as a hedge because a',
          '  loadout is hard to classify — a build that mostly does one of the two is',
          '  better served by the Path for that one.',
          '- Say plainly that switching costs nothing and can be done at any time, so',
          '  this is a starting point to try rather than a decision to agonise over.',
          '  Never write it as locked in, expensive, permanent, or chosen at prestige.',
          '',
        ]
      : []),
    'Also produce a WATCHLIST: which random grants are worth having.',
    '- The player cannot choose, reroll or decline a level grant. Every one is a',
    '  die roll. So the watchlist is NOT a plan and must never be written as one:',
    '  no "take this at level 24", no "pick this over that". It tells the player',
    '  which rolls are worth building around when they land, and which are filler.',
    '- Draw watchlist entries from ANY of the candidate lists below, including the',
    '  UTILITY list. Never from memory — the same rule as the loadout: an unlisted',
    '  spell will be rejected.',
    '- Do NOT repeat anything you put in the loadout. Those cards are already',
    '  guaranteed by a slot, so listing them as a lucky roll is wrong.',
    '- Most of the watchlist should be cards on the same axis as the loadout: they',
    '  are the rolls that make the build stronger at what it already does.',
    '- The rest is general utility, and this is the one place a card is worth',
    '  naming for a reason other than the axis. A build needs things that are not',
    '  its theme — mana or energy back, enough hit that its attacks land, a way to',
    '  close distance, an interrupt. Include a utility card ONLY if this loadout',
    '  actually has that need, and say which need it fills and why this build has',
    '  it. Do not recommend mana regeneration to a build that spends rage.',
    '- Order both lists most valuable first, and keep to one sentence each.',
    '',
    'Reply with a single JSON object in a ```json fenced block and nothing else:',
    '{',
    '  "summary": "2-3 sentences on what this loadout does and how it plays",',
    '  "startingAbilities": [{"spell": 123, "name": "Exact Name", "why": "..."}],',
    '  "abilityCards": [{"spell": 123, "name": "Exact Name", "why": "..."}],',
    '  "talentCards": [{"spell": 123, "name": "Exact Name", "why": "..."}],',
    ...(withPath ? ['  "path": {"spell": 123, "name": "Exact Name", "why": "..."},'] : []),
    '  "watchAbilities": [{"spell": 123, "name": "Exact Name", "why": "..."}],',
    '  "watchTalents": [{"spell": 123, "name": "Exact Name", "why": "..."}],',
    '  "caveats": "anything the player should know, or an empty string"',
    '}',
    `startingAbilities holds ${String(STARTING_ABILITIES)} picks, abilityCards ${String(ABILITY_CARD_PICKS)},`,
    `talentCards ${String(TALENT_CARD_PICKS)}. The three lists are drawn from three separate`,
    'candidate lists and share no spell, so never repeat a pick across groups.',
    ...(withPath ? ['path is a single object, not a list: one Path, chosen from the five.'] : []),
    `watchAbilities holds up to ${String(WATCH_ABILITIES)} and watchTalents up to`,
    `${String(WATCH_TALENTS)} — a cap, not a target. Fewer is fine; do not pad either list.`,
  ].join('\n');
}

/**
 * States the axis the loadout is being built along, in the terms it was
 * actually established by.
 *
 * The four cases are genuinely different claims and must not be collapsed into
 * one sentence. An axis the player named is a fact about the request; one taken
 * from their build-defining cards is an inference from a decision they made;
 * one inferred from the shortlist is the tool's own guess, and the model is told
 * to say so rather than present it as the player's intent. Retrieval has already
 * ranked on-theme cards up in every case, so this section is about the model
 * *committing* to the axis, not about finding it.
 */
function themeSection(theme: BuildTheme): string {
  const names = theme.themes.map(themeLabel).join(' and ');

  switch (theme.source) {
    case 'idea':
      return (
        `The player's own words name this axis: ${names}. Build along it. Where they` +
        ' named more than one, they asked for a hybrid — serve both rather than' +
        ' quietly dropping one.'
      );
    case 'required':
      return (
        `Their build-defining cards sit on: ${names}. That is the axis the rest of the` +
        ' loadout has to support, because those cards are already decided.'
      );
    case 'inferred':
      return (
        `The player named no axis. The candidates lean ${names}, so that is the axis` +
        ' the shortlist was ranked for. Commit to it unless the lists plainly argue' +
        ' otherwise, and tell the player in your summary that you chose it for them.'
      );
    case 'none':
      return (
        'No single axis is evident from the request or the candidates. Choose one' +
        ' yourself from what the lists actually offer, build the whole loadout along' +
        ' it, and say in your summary which you chose and why.'
      );
  }
}

/**
 * The utility candidates, plus what each need actually means.
 *
 * The needs are spelled out rather than left implicit because the model has to
 * make a judgement the label alone cannot support: whether *this* loadout has
 * the need. "Resource sustain" says nothing about when to recommend it;
 * "the build runs out of mana, energy or rage before the fight ends" is
 * checkable against the cards it just picked. The sentences come from the
 * vocabulary itself (`domain/utility.ts`), so there is one place to change them.
 *
 * Marked watchlist-only, deliberately. These cards were selected for covering a
 * need rather than for fitting the request, so letting them into the twelve
 * slots would spend the loadout's whole coherence budget on hedging — the exact
 * failure the theme axis exists to prevent. A utility card that *is* on the
 * build's axis was already ranked into the shortlist above and can be slotted
 * from there.
 */
function utilitySection(retrieval: RetrievalResult): string {
  const shown = new Set(
    [...retrieval.utilityAbilities, ...retrieval.utilityTalents].flatMap((c) => c.utilities),
  );

  return [
    `Candidate UTILITY cards (${String(retrieval.utilityAbilities.length)} abilities,` +
      ` ${String(retrieval.utilityTalents.length)} talents). These cover general needs rather than` +
      ' the build’s axis, and they did not have to match the request to be here. They are for the' +
      ' WATCHLIST only — do not slot them or choose them as starting abilities.',
    'What each need means, so you can tell whether this loadout has it:',
    ...ALL_UTILITIES.filter((u) => shown.has(u.id)).map((u) => `- ${u.label}: ${u.when}`),
    `UTILITY abilities:\n${renderCandidates(retrieval.utilityAbilities, false)}`,
    `UTILITY talents:\n${renderCandidates(retrieval.utilityTalents, false)}`,
  ].join('\n\n');
}

/**
 * The five Paths, in full.
 *
 * No truncation and no `DESCRIPTION_LIMIT`: there are five of them, they are
 * the entire choice, and the stat grants that decide which one suits are in the
 * back half of the text where a 240-character cut would land. `describeForPrompt`
 * still runs, because these carry the same `@ext:` markers and `$` templates as
 * every other spell.
 */
function pathSection(paths: readonly CatalogPath[]): string {
  return (
    `The five PATHS. The character runs under exactly one, it costs none of the 16 picks,` +
    ` and it can be changed at any time for nothing. Choose one:\n` +
    paths
      .map((p) => `- [${p.spell}] ${p.name} | ${describeForPrompt(p.description, Infinity)}`)
      .join('\n')
  );
}

/**
 * Builds the messages for one recommendation.
 *
 * Deterministic and side-effect free: no network, no storage, no key. The
 * caller hands the result to whichever provider the user configured.
 */
export function buildPrompt(request: AdviceRequest): ChatMessage[] {
  const { retrieval } = request;
  const idea = request.idea?.trim() ?? '';
  const required = requiredByGroup(retrieval);
  const allRequired = [...required.startingAbilities, ...required.abilities, ...required.talents];

  const sections: string[] = [];

  sections.push(idea ? `What the player asked for:\n${idea}` : 'The player gave no description.');

  sections.push(themeSection(retrieval.theme));

  if (allRequired.length > 0) {
    // Listed up front as well as flagged inline, because the constraint has to
    // be legible before the model starts reading a hundred candidate lines.
    sections.push(
      'BUILD-DEFINING cards. The player has decided the build is about these, and every one' +
        ' must appear in your picks, in the group named:\n' +
        [
          ...required.startingAbilities.map(
            (c) => `- [${c.card.spell}] ${c.card.name} → startingAbilities`,
          ),
          ...required.abilities.map((c) => `- [${c.card.spell}] ${c.card.name} → abilityCards`),
          ...required.talents.map((c) => `- [${c.card.spell}] ${c.card.name} → talentCards`),
        ].join('\n'),
    );
  }

  if (!idea && allRequired.length > 0) {
    // Retrieval says so through `score === 0`, and the player deserves to know
    // the ranking is other players' picks rather than a reading of their idea.
    sections.push(
      'There is no description to match on, so the remaining candidates below are ranked purely' +
        ' by what Ascension players commonly pick alongside those cards. Say so in your caveats.',
    );
  }

  // Explained once, above the first list that can contain them, because both
  // ability lists carry them and the meaning is the same in each.
  const gapFillers = [...retrieval.startingAbilities, ...retrieval.abilities].some(
    (c) => c.gapFiller,
  )
    ? '\nLines marked "gap filler" did not match the request. They are on the list because of what' +
      ' they cover, and they are what the picks beyond the axis are for — pick the ones filling a' +
      ' gap this loadout actually has, and ignore the rest.'
    : '';

  sections.push(
    `Candidate STARTING abilities (${String(retrieval.startingAbilities.length)}), available at` +
      ` level ${String(STARTING_ABILITY_LEVEL)}, best match first. Only these may be chosen` +
      ` outright:${gapFillers}\n${renderCandidates(retrieval.startingAbilities)}`,
  );
  sections.push(
    `Candidate ABILITY cards (${String(retrieval.abilities.length)}), best match first. These are` +
      ` not available at level ${String(STARTING_ABILITY_LEVEL)} and can only be slotted:\n` +
      renderCandidates(retrieval.abilities),
  );
  sections.push(
    `Candidate TALENT cards (${String(retrieval.talents.length)}), best match first:\n` +
      renderCandidates(retrieval.talents),
  );

  if (retrieval.utilityAbilities.length > 0 || retrieval.utilityTalents.length > 0) {
    sections.push(utilitySection(retrieval));
  }

  // Last, after every card list: the Path follows from the loadout, so the
  // model should read it having already seen everything it will pick from.
  const paths = request.paths ?? [];
  if (paths.length > 0) sections.push(pathSection(paths));

  return [
    { role: 'system', content: systemPrompt(paths.length > 0) },
    { role: 'user', content: sections.join('\n\n') },
  ];
}
