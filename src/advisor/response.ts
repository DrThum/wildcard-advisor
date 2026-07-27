/**
 * Validating what the model sent back.
 *
 * This is the second half of the anti-confabulation contract. Retrieval decides
 * what the model may see; this decides what the player may be shown. A pick
 * that does not resolve to a card from the shortlist is **dropped**, not
 * rendered with a caveat -- a recommendation naming a spell that does not exist
 * on this server is the exact failure this project exists to prevent, and a
 * caveat next to it does not make it less wrong.
 *
 * Everything a model can get wrong is reported rather than thrown, because the
 * useful outcome is "here are 5 of the 6 picks, and here is what was rejected",
 * not an error page. The one hard failure is a reply with no JSON in it at all.
 *
 * Checks, and the failure each one catches:
 *
 * - **Unknown spell id** — the model invented a card, or reached outside the
 *   shortlist for one it remembers from retail WoW.
 * - **Name disagrees with the id** — the model is reciting from memory rather
 *   than reading the list. Both are in the reply precisely so this is checkable;
 *   spell names are not unique in `Spell.dbc`, so an id with the wrong name is
 *   very likely the wrong card.
 * - **Wrong family** — a talent offered for an ability slot. They are different
 *   slots and never interchangeable.
 * - **Wrong availability** — an ability offered as a starting pick when it is
 *   not available at level 1, or the reverse. The two ability pools are
 *   disjoint, so this is a real slot error and not a matter of taste.
 * - **Duplicate** — the same spell twice, or slotted as a card after being
 *   chosen as a starting ability, which spends a slot to guarantee something the
 *   character already has.
 * - **Wrong count** — reported, never padded. Inventing a filler pick to reach
 *   six would be the model's failure mode, not a fix for it.
 *
 * ## Build-defining cards are the one thing this module *adds* to a reply
 *
 * Everywhere else, a bad reply loses picks and never gains them, because the
 * only thing that could fill the gap is invention. A build-defining card is the
 * exception and not an inconsistency: the card is one the player chose, from the
 * shortlist retrieval already vouched for, so pinning it in asserts nothing the
 * app did not already know. What it costs is the model's lowest-priority pick in
 * that group, which is dropped to make room and reported as such -- so the
 * player sees the trade rather than a loadout that quietly rearranged itself.
 *
 * ## The watchlist validates the same way, with two differences
 *
 * It draws from a wider pool -- any of the five candidate lists, since a random
 * grant is not constrained to level 1 the way a prestige pick is -- and a short
 * watchlist is not a problem. The slot counts are game rules, so a group short
 * of them is worth saying; the watchlist cap is this module's own number, so
 * eight entries where twelve were allowed is the model exercising judgement,
 * not a defect to report.
 *
 * It is resolved *after* the loadout, and after pinning, because a card
 * guaranteed by a slot is not a lucky roll. Anything already in the loadout --
 * including a build-defining card the validator pinned there -- is dropped from
 * the watchlist as a duplicate.
 *
 * ## And the Path, which needs no shortlist
 *
 * Five exist and all five are always offered, so the closed set *is* the check.
 * A Path that does not resolve to one of them is dropped exactly like an
 * invented card, and never replaced by a default -- picking a Path from a
 * loadout is the judgement the model was asked for, and the app has no second
 * opinion to fall back on.
 */

import type { CatalogCard, CatalogPath } from '../data/catalog-data.ts';
import { formsGranted, variantFamily } from '../domain/requirements.ts';
import type { Candidate, RetrievalResult } from '../retrieval/retrieve.ts';
import {
  ABILITY_CARD_PICKS,
  STARTING_ABILITIES,
  TALENT_CARD_PICKS,
  WATCH_ABILITIES,
  WATCH_TALENTS,
} from './prompt.ts';

export interface AdvicePick {
  readonly card: CatalogCard;
  /** The model's reasoning for this pick, as written. Empty when pinned. */
  readonly why: string;
  /**
   * Placed by the player, not chosen by the model: a build-defining card the
   * reply omitted. The UI must say so rather than presenting it as advice.
   */
  readonly pinned: boolean;
}

export type AdviceProblemKind =
  | 'unknown-spell'
  | 'name-mismatch'
  | 'wrong-family'
  | 'wrong-availability'
  | 'duplicate'
  | 'wrong-count'
  | 'malformed-pick'
  | 'pinned-required'
  | 'over-subscribed'
  | 'redundant-variant'
  | 'unmet-form';

export interface AdviceProblem {
  readonly kind: AdviceProblemKind;
  /** Where the problem was found, for the UI to place it. */
  readonly group: ProblemGroup;
  readonly message: string;
}

export type AdviceGroup =
  'startingAbilities' | 'abilityCards' | 'talentCards' | 'watchAbilities' | 'watchTalents';

/**
 * The Path is not one of the pick groups — it has no slots, no shortlist and no
 * ordering — but it can still be got wrong, and a rejection has to say where it
 * came from. So problems are keyed one wider than picks are.
 */
export type ProblemGroup = AdviceGroup | 'path';

/**
 * The stat specialisation recommended for this loadout.
 *
 * Null when the model named none, or named one that is not among the five. It
 * is never filled in from a default: guessing a Path from a loadout is exactly
 * the judgement the model was asked for, and the app has no second opinion —
 * the theme vocabulary distinguishes physical from Frost but has nothing that
 * separates Strength from Agility, which is where the choice is actually made.
 */
export interface PathPick {
  readonly path: CatalogPath;
  readonly why: string;
}

export interface Advice {
  readonly summary: string;
  readonly startingAbilities: readonly AdvicePick[];
  readonly abilityCards: readonly AdvicePick[];
  readonly talentCards: readonly AdvicePick[];
  /**
   * Grants worth having if the dice produce them. Not a plan: the player cannot
   * choose, reroll or decline a level grant, so this is a reading list and the
   * UI must not present it as a sequence of decisions.
   */
  readonly watchAbilities: readonly AdvicePick[];
  readonly watchTalents: readonly AdvicePick[];
  /**
   * The Path to run, or null. Free to change at any time, so the UI must
   * present it as somewhere to start rather than as a decision to get right.
   */
  readonly path: PathPick | null;
  readonly caveats: string;
  /** Everything rejected or short. Empty means the reply was clean. */
  readonly problems: readonly AdviceProblem[];
}

/** Thrown only when the reply contains no JSON object at all. */
export class AdviceFormatError extends Error {}

/**
 * Pulls the JSON object out of a reply.
 *
 * Models fence it, prefix it with prose, or emit it bare, and some reason aloud
 * first -- so this scans for the first balanced `{...}` rather than trusting the
 * fence, and ignores braces inside strings so a `why` containing one does not
 * end the object early.
 */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  if (start === -1) throw new AdviceFormatError('the model replied with no JSON object');

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const slice = text.slice(start, i + 1);
        try {
          return JSON.parse(slice);
        } catch {
          throw new AdviceFormatError('the model replied with malformed JSON');
        }
      }
    }
  }

  throw new AdviceFormatError('the model replied with an unterminated JSON object');
}

interface RawPick {
  spell?: unknown;
  name?: unknown;
  why?: unknown;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function rawPicks(value: unknown): RawPick[] {
  return Array.isArray(value) ? (value as RawPick[]) : [];
}

/**
 * Names match loosely on purpose: case and surrounding whitespace differ
 * harmlessly, while a genuinely different card has a genuinely different name.
 */
function sameName(a: string, b: string): boolean {
  return a.trim().toLowerCase() === b.trim().toLowerCase();
}

/**
 * A pool this group does *not* draw from, with the sentence explaining why.
 *
 * Named rather than lumped into "unknown spell" because the three failures are
 * different mistakes with different fixes: a talent in an ability slot is a
 * category error, while a level-12 ability offered as a starting pick is the
 * model reaching across a rule it was given. Telling them apart is what makes
 * the rejection list diagnostic instead of a list of dropped ids.
 */
interface Alternate {
  readonly cards: ReadonlyMap<number, CatalogCard>;
  readonly kind: AdviceProblemKind;
  /** Completes `"<name> (<id>) ..."`. */
  readonly reason: string;
}

/**
 * What a card already claimed by another group *is*, for the rejection notice.
 *
 * A watchlist entry that duplicates a slotted card is the interesting case: the
 * slot already guarantees it, so calling it a lucky roll is wrong rather than
 * merely redundant, and the message has to say which side won.
 */
const CLAIM_NOUN: Readonly<Record<AdviceGroup, string>> = {
  startingAbilities: 'starting ability',
  abilityCards: 'slotted card',
  talentCards: 'slotted card',
  watchAbilities: 'watchlist entry',
  watchTalents: 'watchlist entry',
};

interface ResolveContext {
  readonly allowed: ReadonlyMap<number, CatalogCard>;
  /** Cards allowed elsewhere, so a wrong-slot pick is named as such. */
  readonly alternates: readonly Alternate[];
  readonly group: AdviceGroup;
  readonly limit: number;
}

function findAlternate(
  alternates: readonly Alternate[],
  spell: number,
): { alternate: Alternate; card: CatalogCard } | null {
  for (const alternate of alternates) {
    const card = alternate.cards.get(spell);
    if (card) return { alternate, card };
  }
  return null;
}

function resolveGroup(
  raw: readonly RawPick[],
  context: ResolveContext,
  claimed: Map<number, AdviceGroup>,
  problems: AdviceProblem[],
): AdvicePick[] {
  const picks: AdvicePick[] = [];

  for (const entry of raw) {
    const { group } = context;
    const spell = typeof entry.spell === 'number' ? entry.spell : Number(entry.spell);
    const name = asString(entry.name);

    if (!Number.isInteger(spell)) {
      problems.push({
        kind: 'malformed-pick',
        group,
        message: `a pick had no usable spell id${name ? ` (named "${name}")` : ''}`,
      });
      continue;
    }

    const card = context.allowed.get(spell);
    if (!card) {
      const elsewhere = findAlternate(context.alternates, spell);
      problems.push(
        elsewhere
          ? {
              kind: elsewhere.alternate.kind,
              group,
              message: `${elsewhere.card.name} (${String(spell)}) ${elsewhere.alternate.reason}`,
            }
          : {
              kind: 'unknown-spell',
              group,
              message: `spell ${String(spell)}${name ? ` ("${name}")` : ''} was not among the candidates and was dropped`,
            },
      );
      continue;
    }

    if (name && !sameName(name, card.name)) {
      problems.push({
        kind: 'name-mismatch',
        group,
        message: `spell ${String(spell)} is "${card.name}", but the model called it "${name}"; dropped`,
      });
      continue;
    }

    const claimedBy = claimed.get(spell);
    if (claimedBy) {
      problems.push({
        kind: 'duplicate',
        group,
        message:
          claimedBy === group
            ? `${card.name} was picked twice in the same group`
            : `${card.name} is already a ${CLAIM_NOUN[claimedBy]}; the later pick was dropped`,
      });
      continue;
    }

    claimed.set(spell, group);
    picks.push({ card, why: asString(entry.why), pinned: false });
  }

  // Over-long is reported here, because after the trim below the evidence is
  // gone. Short is reported after pinning instead: a group missing one pick that
  // a build-defining card then fills was never short.
  if (picks.length > context.limit) {
    problems.push({
      kind: 'wrong-count',
      group: context.group,
      message: `${String(picks.length)} valid pick(s) for ${String(context.limit)} slot(s); the extra were dropped`,
    });
  }

  return picks.slice(0, context.limit);
}

function byId(cards: readonly { card: CatalogCard }[]): Map<number, CatalogCard> {
  return new Map(cards.map((c) => [c.card.spell, c.card]));
}

/**
 * Forces the build-defining cards of one group into its picks.
 *
 * They go to the front: the player decided the build is about them, so they lead
 * the priority order the model was asked to produce. Room is made from the tail,
 * which is the model's own lowest-priority pick -- the least-cost displacement
 * available, and the only one that does not require judging picks the app has no
 * basis to judge.
 *
 * Over-subscription is reported and truncated rather than silently overflowing.
 * A player who marks seven talents build-defining has asked for more than the
 * six slots exist for, and needs to be told which one did not fit.
 */
function pinRequired(
  picks: readonly AdvicePick[],
  required: readonly Candidate[],
  group: AdviceGroup,
  limit: number,
  problems: AdviceProblem[],
): AdvicePick[] {
  if (required.length === 0) return [...picks];

  const fitting = required.slice(0, limit);
  if (required.length > limit) {
    problems.push({
      kind: 'over-subscribed',
      group,
      message:
        `${String(required.length)} build-defining cards for ${String(limit)} slot(s); ` +
        `${required
          .slice(limit)
          .map((c) => c.card.name)
          .join(', ')} could not be placed`,
    });
  }

  const present = new Set(picks.map((p) => p.card.spell));
  const missing = fitting.filter((c) => !present.has(c.card.spell));
  if (missing.length === 0) return [...picks];

  const kept = picks.slice(0, Math.max(0, limit - missing.length));
  const displaced = picks.slice(kept.length);

  for (const candidate of missing) {
    problems.push({
      kind: 'pinned-required',
      group,
      message: `${candidate.card.name} was marked build-defining but the model left it out; it was placed anyway`,
    });
  }
  for (const pick of displaced) {
    problems.push({
      kind: 'pinned-required',
      group,
      message: `${pick.card.name} was dropped to make room for a build-defining card`,
    });
  }

  return [...missing.map((c) => ({ card: c.card, why: '', pinned: true })), ...kept];
}

/**
 * Drops picks the client's own data says cannot work, across the whole loadout.
 *
 * Runs after pinning and across all three groups at once, because both rules are
 * properties of the loadout rather than of a slot: Aethershred is satisfied by a
 * Cat Form sitting in any group, and Storm Maul is made redundant by a Maul
 * wherever it landed. Priority order is starting abilities, then ability cards,
 * then talents -- the same order the player reads them in, so the survivor of a
 * redundant pair is the one presented first.
 *
 * A pinned card is never the one dropped. It came from the player, who is
 * entitled to build around a card the model would have deprioritised; the
 * model's pick yields to it. That does mean a form requirement can go unmet when
 * the player pins a gated card and nothing grants the form, which is reported
 * rather than repaired -- inventing the missing form card is exactly the
 * invention this module exists to prevent.
 */
function enforceConstraints(
  groups: readonly AdvicePick[][],
  labels: readonly AdviceGroup[],
  problems: AdviceProblem[],
): AdvicePick[][] {
  const groupOf = new Map<AdvicePick, AdviceGroup>();
  groups.forEach((picks, i) => {
    for (const pick of picks) groupOf.set(pick, labels[i]!);
  });
  const all = groups.flat();
  const dropped = new Set<AdvicePick>();

  // Redundancy first: a card superseded by another is gone before it can be
  // credited with granting a form nothing else provides.
  const seen = new Map<string, AdvicePick>();
  for (const pick of all) {
    const family = variantFamily(pick.card);
    const existing = seen.get(family);
    if (!existing) {
      seen.set(family, pick);
      continue;
    }
    // The later pick loses unless it is pinned, in which case the earlier
    // unpinned one does. Two pinned cards in one family are both the player's,
    // so neither is dropped and the clash is only reported.
    const loser = pick.pinned ? (existing.pinned ? null : existing) : pick;
    const winner = loser === existing ? pick : existing;
    if (loser === null) {
      problems.push({
        kind: 'redundant-variant',
        group: groupOf.get(pick)!,
        message:
          `${pick.card.name} and ${existing.card.name} share modifiers, so one of them adds ` +
          `nothing; both were marked build-defining, so both were kept`,
      });
      continue;
    }
    dropped.add(loser);
    if (loser === existing) seen.set(family, pick);
    problems.push({
      kind: 'redundant-variant',
      group: groupOf.get(loser)!,
      message:
        `${loser.card.name} shares ${winner.card.name}'s modifiers, so it adds no scaling the ` +
        `loadout does not already have; dropped in favour of ${winner.card.name}`,
    });
  }

  const available = formsGranted(all.filter((p) => !dropped.has(p)).map((p) => p.card));
  for (const pick of all) {
    if (dropped.has(pick) || pick.pinned) continue;
    const required = pick.card.requiresForms;
    if (required.length === 0 || required.some((f) => available.has(f))) continue;
    dropped.add(pick);
    problems.push({
      kind: 'unmet-form',
      group: groupOf.get(pick)!,
      message:
        `${pick.card.name} cannot be used outside ${required.join(' or ')}, and nothing in ` +
        `this loadout grants it; dropped`,
    });
  }

  return groups.map((picks) => picks.filter((p) => !dropped.has(p)));
}

/**
 * Resolves the recommended Path against the five that exist.
 *
 * The same closed-set rule as everywhere else, and it needs no shortlist: all
 * five are always offered, so anything else is invention. A Path that does not
 * resolve is dropped rather than corrected — there is no nearest match worth
 * guessing at when the whole list was five lines long.
 *
 * Silence is reported too. Unlike a short watchlist, which is judgement, the
 * player runs a Path whether or not the model named one, so a missing Path is a
 * question left unanswered rather than a restrained answer.
 */
function resolvePath(
  raw: unknown,
  paths: readonly CatalogPath[],
  problems: AdviceProblem[],
): PathPick | null {
  if (paths.length === 0) return null;

  if (!isRecord(raw)) {
    problems.push({
      kind: Array.isArray(raw) ? 'malformed-pick' : 'wrong-count',
      group: 'path',
      message: Array.isArray(raw)
        ? 'the model returned a list of Paths; exactly one was asked for, so none was used'
        : 'the model recommended no Path',
    });
    return null;
  }

  const spell = typeof raw.spell === 'number' ? raw.spell : Number(raw.spell);
  const name = asString(raw.name);

  const path = Number.isInteger(spell)
    ? paths.find((p) => p.spell === spell)
    : // An id-less reply is still usable when the name is exact: there are five
      // Paths and their names do not collide, so a name identifies one on its
      // own. That is not true of cards, which is why only this group allows it.
      paths.find((p) => sameName(p.name, name));

  if (!path) {
    problems.push({
      kind: 'unknown-spell',
      group: 'path',
      message: `${name ? `"${name}"` : `spell ${String(spell)}`} is not one of the five Paths; dropped`,
    });
    return null;
  }

  if (name && !sameName(name, path.name)) {
    problems.push({
      kind: 'name-mismatch',
      group: 'path',
      message: `spell ${String(spell)} is "${path.name}", but the model called it "${name}"; dropped`,
    });
    return null;
  }

  return { path, why: asString(raw.why) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parses and validates a reply against the shortlist it was generated from.
 *
 * The shortlist is passed in rather than the catalog: the model was told to pick
 * from these candidates, so a card that exists in the game but was never offered
 * is still a rejected pick. Widening the check to the whole catalog would let a
 * model that ignored the list get away with it.
 */
export function parseAdvice(
  text: string,
  retrieval: RetrievalResult,
  paths: readonly CatalogPath[] = [],
): Advice {
  const payload = extractJson(text);
  if (typeof payload !== 'object' || payload === null) {
    throw new AdviceFormatError('the model replied with JSON that is not an object');
  }
  const body = payload as Record<string, unknown>;

  const starting = byId(retrieval.startingAbilities);
  const abilities = byId(retrieval.abilities);
  const talents = byId(retrieval.talents);
  const problems: AdviceProblem[] = [];
  const claimed = new Map<number, AdviceGroup>();

  const notStartable: Alternate = {
    cards: abilities,
    kind: 'wrong-availability',
    reason: 'is not available at level 1, so it can only be slotted as an ability card',
  };
  const startable: Alternate = {
    cards: starting,
    kind: 'wrong-availability',
    reason: 'is available at level 1, so it is a starting ability rather than a slotted card',
  };
  const isTalent: Alternate = {
    cards: talents,
    kind: 'wrong-family',
    reason: 'is a talent card and cannot fill an ability slot',
  };

  const startingAbilities = resolveGroup(
    rawPicks(body['startingAbilities']),
    {
      allowed: starting,
      alternates: [notStartable, isTalent],
      group: 'startingAbilities',
      limit: STARTING_ABILITIES,
    },
    claimed,
    problems,
  );

  const abilityCards = resolveGroup(
    rawPicks(body['abilityCards']),
    {
      allowed: abilities,
      alternates: [startable, isTalent],
      group: 'abilityCards',
      limit: ABILITY_CARD_PICKS,
    },
    claimed,
    problems,
  );

  const talentCards = resolveGroup(
    rawPicks(body['talentCards']),
    {
      allowed: talents,
      alternates: [
        {
          cards: starting,
          kind: 'wrong-family',
          reason: 'is an ability and cannot fill a talent slot',
        },
        {
          cards: abilities,
          kind: 'wrong-family',
          reason: 'is an ability card and cannot fill a talent slot',
        },
      ],
      group: 'talentCards',
      limit: TALENT_CARD_PICKS,
    },
    claimed,
    problems,
  );

  const groups = [
    {
      group: 'startingAbilities',
      picks: startingAbilities,
      pool: retrieval.startingAbilities,
      limit: STARTING_ABILITIES,
    },
    {
      group: 'abilityCards',
      picks: abilityCards,
      pool: retrieval.abilities,
      limit: ABILITY_CARD_PICKS,
    },
    { group: 'talentCards', picks: talentCards, pool: retrieval.talents, limit: TALENT_CARD_PICKS },
  ] as const;

  // Pin, then enforce the loadout-wide constraints, then count. The order is
  // load-bearing in both places: pinning can add a card that supersedes one the
  // model picked, and the constraint pass can drop picks, so a count taken any
  // earlier would report a group as full that is about to lose a card.
  const final = enforceConstraints(
    groups.map(({ group, picks, pool, limit }) =>
      pinRequired(
        picks,
        pool.filter((c) => c.required),
        group,
        limit,
        problems,
      ),
    ),
    groups.map((g) => g.group),
    problems,
  );

  final.forEach((picks, i) => {
    const { group, limit } = groups[i]!;
    if (picks.length < limit) {
      problems.push({
        kind: 'wrong-count',
        group,
        message: `${String(picks.length)} valid pick(s) for ${String(limit)} slot(s)`,
      });
    }
  });

  // Pinning can add a card the model never picked, so the watchlist has to be
  // resolved against the loadout as it finally stands. Otherwise a pinned
  // build-defining card could also be presented as a lucky roll -- while being
  // the one card in the run that is guaranteed.
  // Rebuilt from the final loadout rather than amended, so that a card pinning
  // *displaced* stops counting as taken: it is no longer guaranteed by a slot,
  // so it is a legitimate thing to hope the dice hand over.
  // After the loadout, because the Path is advice *about* the loadout and the
  // model was asked for it in that order; before the watchlist only so the
  // problem list reads in the same order as the page.
  const path = resolvePath(body['path'], paths, problems);

  claimed.clear();
  final.forEach((picks, i) => {
    for (const pick of picks) claimed.set(pick.card.spell, groups[i]!.group);
  });

  const utilityAbilities = byId(retrieval.utilityAbilities);
  const utilityTalents = byId(retrieval.utilityTalents);

  // A level grant is not a prestige pick, so the level-1 rule does not apply and
  // both ability pools are legal here. Family still is: a talent can never
  // arrive as an ability grant.
  const watchAbilities = resolveGroup(
    rawPicks(body['watchAbilities']),
    {
      allowed: new Map([...starting, ...abilities, ...utilityAbilities]),
      alternates: [
        {
          cards: new Map([...talents, ...utilityTalents]),
          kind: 'wrong-family',
          reason: 'is a talent and cannot be granted as an ability',
        },
      ],
      group: 'watchAbilities',
      limit: WATCH_ABILITIES,
    },
    claimed,
    problems,
  );

  const watchTalents = resolveGroup(
    rawPicks(body['watchTalents']),
    {
      allowed: new Map([...talents, ...utilityTalents]),
      alternates: [
        {
          cards: new Map([...starting, ...abilities, ...utilityAbilities]),
          kind: 'wrong-family',
          reason: 'is an ability and cannot be granted as a talent',
        },
      ],
      group: 'watchTalents',
      limit: WATCH_TALENTS,
    },
    claimed,
    problems,
  );

  return {
    summary: asString(body['summary']),
    startingAbilities: final[0]!,
    abilityCards: final[1]!,
    talentCards: final[2]!,
    // No short-count check: the watchlist cap is this module's number, not a
    // game rule, so a shorter list is judgement rather than a failure.
    watchAbilities,
    watchTalents,
    path,
    caveats: asString(body['caveats']),
    problems,
  };
}
