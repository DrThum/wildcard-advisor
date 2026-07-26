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
 * - **Duplicate** — the same spell twice, or slotted as a card after being
 *   chosen as a starting ability, which spends a slot to guarantee something the
 *   character already has.
 * - **Wrong count** — reported, never padded. Inventing a filler pick to reach
 *   six would be the model's failure mode, not a fix for it.
 */

import type { CatalogCard } from '../data/catalog-data.ts';
import type { RetrievalResult } from '../retrieval/retrieve.ts';
import { ABILITY_CARD_PICKS, STARTING_ABILITIES, TALENT_CARD_PICKS } from './prompt.ts';

export interface AdvicePick {
  readonly card: CatalogCard;
  /** The model's reasoning for this pick, as written. */
  readonly why: string;
}

export type AdviceProblemKind =
  | 'unknown-spell'
  | 'name-mismatch'
  | 'wrong-family'
  | 'duplicate'
  | 'wrong-count'
  | 'malformed-pick';

export interface AdviceProblem {
  readonly kind: AdviceProblemKind;
  /** Which group the problem was found in, for the UI to place it. */
  readonly group: AdviceGroup;
  readonly message: string;
}

export type AdviceGroup = 'startingAbilities' | 'abilityCards' | 'talentCards';

export interface Advice {
  readonly summary: string;
  readonly startingAbilities: readonly AdvicePick[];
  readonly abilityCards: readonly AdvicePick[];
  readonly talentCards: readonly AdvicePick[];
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

interface ResolveContext {
  readonly allowed: ReadonlyMap<number, CatalogCard>;
  /** Cards allowed elsewhere, so a wrong-slot pick is named as such. */
  readonly otherFamily: ReadonlyMap<number, CatalogCard>;
  readonly otherFamilyLabel: string;
  readonly group: AdviceGroup;
  readonly limit: number;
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
      const elsewhere = context.otherFamily.get(spell);
      problems.push(
        elsewhere
          ? {
              kind: 'wrong-family',
              group,
              message: `${elsewhere.name} (${String(spell)}) is a ${context.otherFamilyLabel} card and cannot fill this slot`,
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
            : `${card.name} is already a ${claimedBy === 'startingAbilities' ? 'starting ability' : 'slotted card'}; the second pick was dropped`,
      });
      continue;
    }

    claimed.set(spell, group);
    picks.push({ card, why: asString(entry.why) });
  }

  if (picks.length !== context.limit) {
    problems.push({
      kind: 'wrong-count',
      group: context.group,
      message: `${String(picks.length)} valid pick(s) for ${String(context.limit)} slot(s)`,
    });
  }

  return picks.slice(0, context.limit);
}

function byId(cards: readonly { card: CatalogCard }[]): Map<number, CatalogCard> {
  return new Map(cards.map((c) => [c.card.spell, c.card]));
}

/**
 * Parses and validates a reply against the shortlist it was generated from.
 *
 * The shortlist is passed in rather than the catalog: the model was told to pick
 * from these candidates, so a card that exists in the game but was never offered
 * is still a rejected pick. Widening the check to the whole catalog would let a
 * model that ignored the list get away with it.
 */
export function parseAdvice(text: string, retrieval: RetrievalResult): Advice {
  const payload = extractJson(text);
  if (typeof payload !== 'object' || payload === null) {
    throw new AdviceFormatError('the model replied with JSON that is not an object');
  }
  const body = payload as Record<string, unknown>;

  const abilities = byId(retrieval.abilities);
  const talents = byId(retrieval.talents);
  const problems: AdviceProblem[] = [];
  const claimed = new Map<number, AdviceGroup>();

  const startingAbilities = resolveGroup(
    rawPicks(body['startingAbilities']),
    {
      allowed: abilities,
      otherFamily: talents,
      otherFamilyLabel: 'talent',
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
      otherFamily: talents,
      otherFamilyLabel: 'talent',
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
      otherFamily: abilities,
      otherFamilyLabel: 'ability',
      group: 'talentCards',
      limit: TALENT_CARD_PICKS,
    },
    claimed,
    problems,
  );

  return {
    summary: asString(body['summary']),
    startingAbilities,
    abilityCards,
    talentCards,
    caveats: asString(body['caveats']),
    problems,
  };
}
