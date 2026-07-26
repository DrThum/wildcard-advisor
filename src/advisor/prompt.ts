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
 * The loadout, never a finished build. Levelling grants are random -- 26 of a
 * build's 30 abilities and all 25 talents arrive by dice -- so advice about
 * them would be advice about something the player cannot act on. What the
 * player controls at prestige is 4 abilities chosen outright and 12 slotted
 * cards, and that is the whole deliverable.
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
 * ## Ids, not names, and both
 *
 * Picks are made by spell id: names are not unique in `Spell.dbc` (up to nine
 * ids share one), so a name alone cannot identify a card. The model is also
 * asked to echo the name, purely so the validator can catch a mismatch --
 * an id and name that disagree is the signature of a model reciting from
 * memory instead of reading the list.
 */

import type { CatalogCard } from '../data/catalog-data.ts';
import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import type { ChatMessage } from '../llm/provider.ts';
import { SLOTS } from '../domain/cards.ts';

/** Starting abilities chosen outright at prestige, before levelling. */
export const STARTING_ABILITIES = 4;

/** Ability cards to slot: the normal and golden slots together. */
export const ABILITY_CARD_PICKS = SLOTS.abilityNormal + SLOTS.abilityGolden;

/** Talent cards to slot, likewise. */
export const TALENT_CARD_PICKS = SLOTS.talentNormal + SLOTS.talentGolden;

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
  /** Cards the player already holds, resolved so the prompt can name them. */
  readonly held?: readonly CatalogCard[];
  /** The shortlist. Nothing outside it can be recommended. */
  readonly retrieval: RetrievalResult;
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
 */
export function describeForPrompt(description: string): string {
  const cleaned = description
    .replace(/@ext:/g, ' ')
    .replace(/:ext@/g, ' ')
    .replace(/\$\?[^[]*(\[[^\]]*\])+/g, ' ')
    .replace(/\$\{[^}]*\}/g, 'X')
    .replace(/\$<[^>]*>/g, 'X')
    // Not `.`: a variable at the end of a sentence must not eat the full stop.
    .replace(/\$[\w/;:*+-]*/g, 'X')
    .replace(/\bX(\s+X)+\b/g, 'X')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length > DESCRIPTION_LIMIT
    ? `${cleaned.slice(0, DESCRIPTION_LIMIT).trimEnd()}…`
    : cleaned;
}

/**
 * One candidate line.
 *
 * Matched tags lead, because those are the reason the card is on the list at
 * all, and a model that cites them is citing Ascension's own classification
 * rather than its impression of the spell.
 */
function renderCandidate(candidate: Candidate): string {
  const { card } = candidate;
  const tags = [
    ...candidate.matchedTags,
    ...card.tags.filter((t) => !candidate.matchedTags.includes(t)),
  ].slice(0, TAG_LIMIT);

  const parts = [`[${card.spell}] ${card.name}`];
  if (card.rank) parts.push(card.rank);
  if (tags.length > 0) parts.push(tags.join(', '));
  const description = describeForPrompt(card.description);
  if (description) parts.push(description);
  // Stated in the players' terms, not as a synergy claim: the co-pick graph is
  // main-mode behaviour, and calling it synergy would assert an interaction the
  // server may not implement.
  if (candidate.coPick > 0) parts.push('commonly picked together by Ascension players');

  return `- ${parts.join(' | ')}`;
}

function renderCandidates(candidates: readonly Candidate[]): string {
  return candidates.length > 0 ? candidates.map(renderCandidate).join('\n') : '(none)';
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
function systemPrompt(): string {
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
    '- Each of those slot groups is split into normal and golden copies. Golden is a',
    '  scarcity tier only — the same spell, the same guarantee, a rarer card. So',
    '  order your picks by importance and do not claim a golden slot is stronger.',
    '',
    'How you must answer:',
    '- Pick ONLY from the candidate lists below. Every pick must copy a spell id and',
    '  its name exactly as listed. Never name a spell that is not on the list, even',
    '  if you are confident it exists in World of Warcraft — this is a private',
    '  server with custom and renamed spells, and an unlisted name will be rejected.',
    '- If the lists cannot fill a group, return fewer picks and say why. A short',
    '  honest loadout beats a padded one.',
    '- Justify picks from the text you were given: the card descriptions and',
    "  Ascension's own tags. Do not assert an interaction between two spells unless",
    '  both descriptions state it. If cards are marked "commonly picked together by',
    '  Ascension players", you may say exactly that — it is player behaviour data,',
    '  not evidence that the server implements a synergy.',
    '- Be concrete and brief. One or two sentences per pick.',
    '',
    'Reply with a single JSON object in a ```json fenced block and nothing else:',
    '{',
    '  "summary": "2-3 sentences on what this loadout does and how it plays",',
    '  "startingAbilities": [{"spell": 123, "name": "Exact Name", "why": "..."}],',
    '  "abilityCards": [{"spell": 123, "name": "Exact Name", "why": "..."}],',
    '  "talentCards": [{"spell": 123, "name": "Exact Name", "why": "..."}],',
    '  "caveats": "anything the player should know, or an empty string"',
    '}',
    `startingAbilities holds ${String(STARTING_ABILITIES)} picks, abilityCards ${String(ABILITY_CARD_PICKS)},`,
    `talentCards ${String(TALENT_CARD_PICKS)}. A spell chosen as a starting ability must not`,
    'also be slotted as a card — the card would guarantee something already held.',
  ].join('\n');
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
  const held = request.held ?? [];

  const sections: string[] = [];

  sections.push(idea ? `What the player asked for:\n${idea}` : 'The player gave no description.');

  if (held.length > 0) {
    sections.push(
      'Cards the player already holds (do not recommend these again; build around them):\n' +
        held.map((c) => `- [${c.spell}] ${c.name}`).join('\n'),
    );
  }

  if (!idea && held.length > 0) {
    // Retrieval says so through `score === 0`, and the player deserves to know
    // the ranking is other players' picks rather than a reading of their idea.
    sections.push(
      'There is no description to match on, so the candidates below are ranked purely by' +
        ' what Ascension players commonly pick alongside the cards above. Say so in your caveats.',
    );
  }

  sections.push(
    `Candidate ABILITY cards (${String(retrieval.abilities.length)}), best match first:\n` +
      renderCandidates(retrieval.abilities),
  );
  sections.push(
    `Candidate TALENT cards (${String(retrieval.talents.length)}), best match first:\n` +
      renderCandidates(retrieval.talents),
  );

  return [
    { role: 'system', content: systemPrompt() },
    { role: 'user', content: sections.join('\n\n') },
  ];
}
