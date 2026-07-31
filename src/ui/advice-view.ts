/**
 * Rendering a validated loadout, and showing its working.
 *
 * Three things are non-negotiable here, and all three are about not overstating
 * what the app knows:
 *
 * - **`advice.problems` is always shown.** Rejected picks are how a bad reply
 *   becomes visible instead of silent, so they get a labelled block rather than
 *   a console line.
 * - **Groups are never padded.** A group with five of six picks renders as five
 *   and says so; the validator already refused to invent a sixth.
 * - **Every pick carries its evidence.** The shortlist and each candidate's
 *   matched tags come back alongside the advice precisely so the player can see
 *   why a card was on the table, rather than taking the model's word for it.
 */

import {
  ABILITY_CARD_PICKS,
  STARTING_ABILITIES,
  TALENT_CARD_PICKS,
  WATCH_ABILITIES,
  WATCH_TALENTS,
} from '../advisor/prompt.ts';
import { describeForPrompt } from '../advisor/prompt.ts';
import type { AdviceResult } from '../advisor/advise.ts';
import type { AdviceGroup, AdvicePick } from '../advisor/response.ts';
import type { Candidate } from '../retrieval/retrieve.ts';
import type { CardGrade } from '../domain/cards.ts';
import type { OwnedCollection } from '../domain/ownership.ts';
import type { SharedBuild } from './share-code.ts';
import { h } from './dom.ts';
import {
  GROUP_LABELS,
  cardTitle,
  candidatesById,
  evidenceNotes,
  originLabel,
  partitionSlots,
  problemHeadline,
  rarityLabel,
  shortlistLine,
  slotCount,
  slotOwnership,
  usageLine,
  watchOwnership,
  type OwnershipBadge,
} from './view-model.ts';

/**
 * The description shown to the player is the same one shown to the model.
 *
 * `describeForPrompt` collapses the client's `${...}` template syntax to a
 * literal `X` instead of deleting it, so "Deals X to X damage" is visibly a
 * template rather than reading as a finished claim about a number. That is
 * exactly as important on screen as it is in a prompt -- the player is the one
 * who would otherwise believe it.
 */
const describe = describeForPrompt;

const SLOTS: Readonly<Record<AdviceGroup, number>> = {
  startingAbilities: STARTING_ABILITIES,
  abilityCards: ABILITY_CARD_PICKS,
  talentCards: TALENT_CARD_PICKS,
  watchAbilities: WATCH_ABILITIES,
  watchTalents: WATCH_TALENTS,
};

/**
 * Groups where the count is a game rule, so `3 / 6` means something is missing.
 *
 * The watchlist caps are this app's own number and a shorter list is the model
 * exercising judgement, so showing `8 / 12` there would invent a shortfall the
 * player should not go looking for.
 */
const COUNTED: readonly AdviceGroup[] = ['startingAbilities', 'abilityCards', 'talentCards'];

/**
 * Groups shown as a golden/normal split once a collection is imported.
 *
 * Starting abilities are excluded although they are slotted too: every player
 * owns them in both grades, so a split and its badges would be noise. The
 * watchlist is excluded because a grant is a die roll with no slot to fill.
 */
const SPLIT_GROUPS: readonly AdviceGroup[] = ['abilityCards', 'talentCards'];

const GROUP_NOTES: Readonly<Record<AdviceGroup, string>> = {
  startingAbilities:
    'Chosen outright at prestige, before the run starts. Only abilities available at level 1 ' +
    'can go here — a prestige restarts the character there.',
  abilityCards:
    'Slotted cards that guarantee these abilities during the run, in priority order. ' +
    'Three normal and three golden slots hold the same spells — golden is only rarer to own, ' +
    'so which copy you have decides the split.',
  talentCards:
    'Slotted talent cards, in priority order. Same three-and-three split, and the same reason.',
  // The wording here is load-bearing. Grants are dice: there is no choice, no
  // reroll, no decline. Anything that reads as "take this one" would promise a
  // decision the game never offers.
  watchAbilities:
    'Not picks — the ability granted at every even level from 10 to 60 is random and cannot be ' +
    'chosen or rerolled. These are the rolls worth building around if they land, most useful first.',
  watchTalents:
    'The same, for the talent granted at every odd level. Some of these are here for a general ' +
    'need rather than the build’s theme — the reason is in each line.',
};

export function renderAdvice(
  result: AdviceResult,
  owned: OwnedCollection | null = null,
): HTMLElement {
  const { advice, retrieval, usage } = result;
  const usageText = usageLine(usage);

  return renderBuild(advice, candidatesById(retrieval), owned, [
    renderShortlist(result),
    h('p', {
      class: 'note',
      text: usageText
        ? `The level grants between 10 and 60 stay random; these picks are the part you control. ${usageText}.`
        : 'The level grants between 10 and 60 stay random; these picks are the part you control.',
    }),
  ]);
}

/**
 * A loadout that arrived as a link rather than from a model call.
 *
 * Rendered by the same code as the app's own results, because it is the same
 * build — but with two things it genuinely does not have. There is no shortlist,
 * so no pick carries its evidence notes; and there are no rejected picks,
 * because nothing was asked of a model here. An empty candidate map is what
 * produces the first, and the note below is what stops the absence reading as
 * "these picks had no evidence" rather than "the evidence did not travel".
 */
export function renderSharedBuild(
  build: SharedBuild,
  owned: OwnedCollection | null = null,
): HTMLElement {
  const stamp = build.catalogStamp.slice(0, 10);
  // Both kinds are checked against the card pool identically; they differ only
  // in whether the reasoning travelled, and the note says which one this is so
  // the absence of "why" text reads as "it was not shared" rather than "there
  // was none".
  const note = build.reasoningIncluded
    ? 'This build was shared as a link. Every card was checked against this site’s card pool ' +
      `(${stamp}) when the link was opened, so nothing here is a card the server does not have. ` +
      'What did not travel is the shortlist it was chosen from, so the per-card evidence is ' +
      'missing — run your own query to see that.'
    : 'This build was shared as a build-only link — the cards and Path, without the written ' +
      `reasoning behind them. Every card was checked against this site’s card pool (${stamp}) ` +
      'when the link was opened, so nothing here is a card the server does not have. Run your ' +
      'own query to see why each card fits.';

  return renderBuild(build.advice, new Map(), owned, [h('p', { class: 'note', text: note })]);
}

function renderBuild(
  advice: AdviceResult['advice'],
  candidates: ReadonlyMap<number, Candidate>,
  owned: OwnedCollection | null,
  footer: readonly (HTMLElement | null)[],
): HTMLElement {
  const headline = problemHeadline(advice.problems);

  return h('section', { class: 'advice' }, [
    advice.summary ? h('p', { class: 'summary', text: advice.summary }) : null,
    headline ? renderProblems(headline, advice) : null,
    renderGroup('startingAbilities', advice.startingAbilities, candidates, owned),
    renderGroup('abilityCards', advice.abilityCards, candidates, owned),
    renderGroup('talentCards', advice.talentCards, candidates, owned),
    // After the loadout, because it is advice about the loadout. Before the
    // watchlist, because it is something the player does now.
    advice.path ? renderPath(advice.path) : null,
    // After the loadout, always: the loadout is what the player acts on, and
    // the watchlist is what they read while levelling.
    advice.watchAbilities.length > 0
      ? renderGroup('watchAbilities', advice.watchAbilities, candidates, owned)
      : null,
    advice.watchTalents.length > 0
      ? renderGroup('watchTalents', advice.watchTalents, candidates, owned)
      : null,
    advice.caveats
      ? h('section', { class: 'caveats' }, [
          h('h3', { text: 'Caveats' }),
          h('p', { text: advice.caveats }),
        ])
      : null,
    ...footer,
  ]);
}

/**
 * The recommended Path.
 *
 * Its own section, and not a group: there are no slots to count, nothing was
 * shortlisted, and the choice is not one the player has to live with. The note
 * says so outright — a Path can be swapped at any time, mid-run, for nothing —
 * because this is the one recommendation on the page that carries no cost if it
 * turns out to be wrong, and a player who reads it as another irreversible
 * prestige decision is being misinformed about the game.
 */
function renderPath(pick: NonNullable<AdviceResult['advice']['path']>): HTMLElement {
  return h('section', { class: 'group path' }, [
    h('h3', {}, [h('span', { text: 'Path' })]),
    h('p', {
      class: 'note',
      text:
        'The stat specialisation to run this build under. It costs none of your 16 picks, and ' +
        'you can change it at any time, mid-run, for nothing — so this is where to start, not ' +
        'something to get right.',
    }),
    h('div', { class: 'pick', 'data-spell': String(pick.path.spell) }, [
      h('div', { class: 'pick-head' }, [h('span', { class: 'pick-name', text: pick.path.name })]),
      pick.why ? h('p', { class: 'pick-why', text: pick.why }) : null,
      h('p', { class: 'pick-desc', text: describe(pick.path.description, Infinity) }),
    ]),
  ]);
}

function renderProblems(headline: string, advice: AdviceResult['advice']): HTMLElement {
  return h('section', { class: 'problems' }, [
    h('h3', { text: 'What was rejected' }),
    h('p', { text: headline }),
    h(
      'ul',
      {},
      advice.problems.map((p) =>
        h('li', {}, [
          h('span', { class: 'problem-group', text: GROUP_LABELS[p.group] }),
          h('span', { text: p.message }),
        ]),
      ),
    ),
  ]);
}

function renderGroup(
  group: AdviceGroup,
  picks: readonly AdvicePick[],
  candidates: ReadonlyMap<number, Candidate>,
  owned: OwnedCollection | null,
): HTMLElement {
  const counted = COUNTED.includes(group);
  // Only the ability/talent card groups split, and only once a collection is
  // imported; everything else keeps today's single-list rendering.
  const split = SPLIT_GROUPS.includes(group) ? partitionSlots(picks, owned) : null;

  return h('section', { class: counted ? 'group' : 'group watchlist' }, [
    h('h3', {}, [
      h('span', { text: GROUP_LABELS[group] }),
      counted
        ? h('span', { class: 'slot-count', text: slotCount(picks.length, SLOTS[group]) })
        : h('span', { class: 'slot-count', text: String(picks.length) }),
    ]),
    h('p', { class: 'note', text: GROUP_NOTES[group] }),
    picks.length === 0
      ? h('p', { class: 'empty', text: 'Nothing valid came back for this group.' })
      : split
        ? renderSplit(split, candidates, owned)
        : h(
            'ol',
            { class: 'picks' },
            picks.map((pick) =>
              renderPick(pick, candidates.get(pick.card.spell), watchBadge(group, pick, owned)),
            ),
          ),
  ]);
}

/**
 * A watchlist entry's ownership badge, or null.
 *
 * Only the watchlist groups get one from here: a starting ability is owned by
 * everyone (exempt), and the slotted groups are badged grade-by-grade inside
 * `renderSplit`. Slotted-group calls reach this with a grade-less signal and
 * fall through to null, which is why this is keyed on the group.
 */
function watchBadge(
  group: AdviceGroup,
  pick: AdvicePick,
  owned: OwnedCollection | null,
): OwnershipBadge | null {
  if (group !== 'watchAbilities' && group !== 'watchTalents') return null;
  return watchOwnership(pick.card, owned);
}

/**
 * The golden and normal slots as two labelled lists.
 *
 * The subheadings are the whole point of an import: which three cards to slot
 * golden and which three normal, chosen so the player has to acquire as little
 * as possible. Each card is badged against the grade of the slot it sits in, so
 * "Owned (golden)" means the golden slot is already filled and "Still to acquire
 * (golden)" is a golden copy still to find.
 */
function renderSplit(
  split: { golden: readonly AdvicePick[]; normal: readonly AdvicePick[] },
  candidates: ReadonlyMap<number, Candidate>,
  owned: OwnedCollection | null,
): HTMLElement {
  const side = (label: string, picks: readonly AdvicePick[], grade: CardGrade): HTMLElement | null =>
    picks.length === 0
      ? null
      : h('div', { class: 'slot-side' }, [
          h('h4', { text: label }),
          h(
            'ol',
            { class: 'picks' },
            picks.map((pick) =>
              renderPick(
                pick,
                candidates.get(pick.card.spell),
                slotOwnership(pick.card, grade, owned),
              ),
            ),
          ),
        ]);

  return h('div', { class: 'slot-split' }, [
    side('Golden slots', split.golden, 'GOLDEN'),
    side('Normal slots', split.normal, 'NORMAL'),
  ]);
}

function renderPick(
  pick: AdvicePick,
  candidate: Candidate | undefined,
  badge: OwnershipBadge | null,
): HTMLElement {
  const origin = originLabel(pick.card);
  const rarity = rarityLabel(pick.card);
  const notes = candidate ? evidenceNotes(candidate) : [];

  return h('li', { class: 'pick', 'data-spell': String(pick.card.spell) }, [
    h('div', { class: 'pick-head' }, [
      h('span', { class: 'pick-name', text: cardTitle(pick.card) }),
      // How hard the card is to pull from a pack, not how good it is. Rarer
      // cards win ties for a slot because the guarantee is worth more on a card
      // the player cannot easily get again.
      rarity
        ? h('span', {
            class: `pick-rarity rarity-${rarity.toLowerCase()}`,
            text: rarity,
            title: 'How hard this card is to obtain, not how strong it is',
          })
        : null,
      // What the player already holds, once a collection is imported. Says
      // nothing about power -- only whether this slot is filled or still to buy.
      badge
        ? h('span', {
            class: `pick-owned ${badge.owned ? (badge.golden ? 'owned golden' : 'owned') : 'to-acquire'}`,
            text: badge.text,
          })
        : null,
      // Labelled, because a pinned card is the player's decision rather than
      // advice, and it carries no reasoning the model actually wrote.
      pick.pinned ? h('span', { class: 'pick-pinned', text: 'build-defining' }) : null,
      // Origin flavour, never a restriction: any character can slot any card.
      origin ? h('span', { class: 'pick-origin', text: origin }) : null,
    ]),
    pick.why ? h('p', { class: 'pick-why', text: pick.why }) : null,
    pick.pinned
      ? h('p', {
          class: 'pick-why',
          text: 'You marked this build-defining, and the model left it out, so it was placed here.',
        })
      : null,
    h('p', { class: 'pick-desc', text: describe(pick.card.description) }),
    notes.length > 0 ? h('p', { class: 'pick-evidence', text: notes.join(' · ') }) : null,
  ]);
}

function renderShortlist(result: AdviceResult): HTMLElement {
  const { retrieval } = result;

  return h('details', { class: 'shortlist' }, [
    h('summary', { text: 'The shortlist the model chose from' }),
    h('p', { class: 'note', text: shortlistLine(retrieval) }),
    h('p', {
      class: 'note',
      text:
        'Only these cards could be recommended. Anything the model named that is not here was ' +
        'dropped rather than shown. Where two cards fit your idea about equally well, the rarer ' +
        'one is ranked first — it is harder to pull from a pack, so a guaranteed slot is worth ' +
        'more spent on it. Rarity never means the spell is stronger.',
    }),
    h('div', { class: 'shortlist-columns' }, [
      renderCandidateList('Starting abilities', retrieval.startingAbilities),
      renderCandidateList('Ability cards', retrieval.abilities),
      renderCandidateList('Talents', retrieval.talents),
    ]),
    // Shown apart from the three shortlists because they were chosen on a
    // different question: not "what is this build made of" but "what else is
    // worth having". They never had to match the request to be here, so listing
    // them alongside cards that did would misrepresent both.
    retrieval.utilityAbilities.length > 0 || retrieval.utilityTalents.length > 0
      ? h('div', {}, [
          h('p', {
            class: 'note',
            text:
              'Watchlist candidates were picked for covering a general need — accuracy, mana, ' +
              'mobility — rather than for matching your idea, and could only be suggested as ' +
              'rolls to watch for, never slotted.',
          }),
          h('div', { class: 'shortlist-columns' }, [
            renderCandidateList('Utility abilities', retrieval.utilityAbilities),
            renderCandidateList('Utility talents', retrieval.utilityTalents),
          ]),
        ])
      : null,
  ]);
}

function renderCandidateList(label: string, candidates: readonly Candidate[]): HTMLElement {
  return h('div', { class: 'shortlist-column' }, [
    h('h4', { text: `${label} (${String(candidates.length)})` }),
    h(
      'ul',
      {},
      candidates.map((candidate) => {
        const notes = evidenceNotes(candidate);
        return h('li', {}, [
          h('span', { class: 'cand-name', text: cardTitle(candidate.card) }),
          notes.length > 0 ? h('span', { class: 'cand-notes', text: notes.join(' · ') }) : null,
        ]);
      }),
    ),
  ]);
}
