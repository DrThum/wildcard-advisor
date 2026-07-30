/**
 * Turning a loadout into a link, and a link back into a loadout.
 *
 * ## What travels, and what deliberately does not
 *
 * A share code carries **spell ids, not cards**. Both ends already have the
 * catalog — it is baked into the deployed artifact (see CLAUDE.md) — so a code
 * only needs to say *which* cards, and the importer rehydrates every name,
 * description, rarity and tag from the catalog it already loaded. That keeps a
 * code at a few hundred characters instead of tens of kilobytes, but the real
 * reason is validity: a code that carried card text could display a spell this
 * server no longer ships, which is the one failure this project exists to
 * prevent. Resolving through the catalog means an unknown id is a *refused
 * import*, not a build with a made-up card in it.
 *
 * What travels: the four starting abilities, the twelve slotted cards, the two
 * watchlists, the Path, the summary and the caveats — the build, plus the prose
 * that explains it. Prose is the only thing that cannot be a pointer, and it is
 * most of the payload.
 *
 * ## Two link kinds, because the prose is ~90% of the payload
 *
 * Measured on a full build, the model's reasoning — the summary, the caveats and
 * every pick's `why` — is about nine tenths of the compressed code; the card ids
 * are ~10%. So `encodeShare` takes `includeReasoning`. The default carries the
 * whole thing. `includeReasoning: false` blanks every prose field and keeps only
 * the ids and Path — a ~10× shorter link that survives a chat client's line
 * wrapping. It is not a lossy version of the build: the card loadout *is* the
 * advisor's real output (see CLAUDE.md), and a build-only link carries all of it
 * exactly, just without the explanation. The wire format is unchanged — a
 * blanked field is a valid empty string — so the same decoder reads both, and
 * `SharedBuild.reasoningIncluded` tells the UI which kind arrived.
 *
 * What does not travel, and why:
 *
 * - **The shortlist.** It is evidence about a *query*, not part of a build, and
 *   it is far bigger than everything else combined. An imported build therefore
 *   shows no per-pick evidence notes, and the UI says so rather than implying
 *   the recipient is seeing the same working the author saw.
 * - **`problems`.** Rejected picks describe what one model reply got wrong. They
 *   are diagnostics about a round trip that already happened, and re-showing
 *   them to a recipient would describe a failure they cannot act on.
 * - **Token usage.** Meaningless to anyone but the person who paid for it.
 *
 * ## Versioning is not optional here
 *
 * Wildcard is a seasonal server and the catalog is re-extracted per season. If a
 * re-scrape ever renumbers cards, an old code would silently resolve to
 * *different spells* — a build that reads as valid and is not. So the payload
 * carries a format version and the catalog's `sourceModifiedAt`, and a code
 * built against a different card pool is refused with a message saying so. Loud
 * and useless beats quiet and wrong; this is the same trade `decodeAdvice` makes
 * in `saved-advice.ts`.
 *
 * ## The wire format
 *
 * `<tag><base64url>`, where the tag names the envelope: `A` is deflate-raw, `B`
 * is uncompressed JSON for runtimes without `CompressionStream`. The tag is
 * outside the payload because you cannot read the payload without it.
 *
 * base64url rather than base64 so the code can live in a URL fragment. A
 * fragment never leaves the browser — it is not sent to the host serving the
 * page — which is what lets a static site with no backend support link sharing
 * at all.
 *
 * A code is untrusted input: it can be hand-edited, truncated by a chat client,
 * or built by a different version of this app. So `decodeShare` validates the
 * shape *and* re-checks every pick against the game's slot rules, and rejects
 * the whole code rather than dropping entries. A code is authored as one build;
 * a partially valid one is corrupt, not partly useful.
 */

import {
  ABILITY_CARD_PICKS,
  STARTING_ABILITIES,
  TALENT_CARD_PICKS,
  WATCH_ABILITIES,
  WATCH_TALENTS,
} from '../advisor/prompt.ts';
import type { Advice, AdviceGroup, AdvicePick, PathPick } from '../advisor/response.ts';
import type { CatalogCard, CatalogFile, CatalogPath } from '../data/catalog-data.ts';
import { isStartingAbility } from '../domain/cards.ts';

/** Bumped only when the payload shape changes incompatibly. */
const FORMAT_VERSION = 1;

const DEFLATED = 'A';
const PLAIN = 'B';

/** The fragment key a shared link uses: `…/#b=<code>`. */
export const SHARE_FRAGMENT_KEY = 'b';

/** An import that cannot be trusted. The message is written to be shown as-is. */
export class ShareCodeError extends Error {}

type PickTuple = readonly [spell: number, why: string, pinned?: 1];

interface SharePayload {
  readonly v: number;
  /** The catalog this build was chosen from, as `sourceModifiedAt`. */
  readonly c: string;
  readonly s: string;
  readonly k: string;
  readonly p: readonly [spell: number, why: string] | null;
  readonly a: readonly PickTuple[];
  readonly b: readonly PickTuple[];
  readonly t: readonly PickTuple[];
  readonly wa: readonly PickTuple[];
  readonly wt: readonly PickTuple[];
}

/**
 * Group → payload key, and the slot cap each group may not exceed.
 *
 * The caps are the same numbers the validator enforces on a model reply. A code
 * claiming ten starting abilities describes a build the game cannot produce, and
 * that is true whoever wrote the code.
 */
const GROUPS: Readonly<
  Record<AdviceGroup, { readonly key: 'a' | 'b' | 't' | 'wa' | 'wt'; readonly cap: number }>
> = {
  startingAbilities: { key: 'a', cap: STARTING_ABILITIES },
  abilityCards: { key: 'b', cap: ABILITY_CARD_PICKS },
  talentCards: { key: 't', cap: TALENT_CARD_PICKS },
  watchAbilities: { key: 'wa', cap: WATCH_ABILITIES },
  watchTalents: { key: 'wt', cap: WATCH_TALENTS },
};

export interface ShareOptions {
  /**
   * Whether the model's prose travels. Defaults to true. False makes a
   * "build-only" link: the same cards and Path, without the summary, caveats or
   * per-pick reasoning — roughly a tenth the length. See the module note.
   */
  readonly includeReasoning?: boolean;
}

export async function encodeShare(
  advice: Advice,
  catalog: CatalogFile,
  options: ShareOptions = {},
): Promise<string> {
  const withReasoning = options.includeReasoning ?? true;

  const payload: SharePayload = {
    v: FORMAT_VERSION,
    c: catalog.sourceModifiedAt,
    s: withReasoning ? advice.summary : '',
    k: withReasoning ? advice.caveats : '',
    p: advice.path ? [advice.path.path.spell, withReasoning ? advice.path.why : ''] : null,
    a: advice.startingAbilities.map((pick) => toTuple(pick, withReasoning)),
    b: advice.abilityCards.map((pick) => toTuple(pick, withReasoning)),
    t: advice.talentCards.map((pick) => toTuple(pick, withReasoning)),
    wa: advice.watchAbilities.map((pick) => toTuple(pick, withReasoning)),
    wt: advice.watchTalents.map((pick) => toTuple(pick, withReasoning)),
  };

  const bytes = new TextEncoder().encode(JSON.stringify(payload));

  if (typeof CompressionStream === 'function') {
    return DEFLATED + toBase64Url(await deflate(bytes));
  }
  return PLAIN + toBase64Url(bytes);
}

/**
 * A shared build, ready to render.
 *
 * It is an `Advice` because it renders through the same code the app's own
 * results do — the picks are the same shape and carry the same reasoning. Its
 * `problems` are always empty: nothing was rejected here, because nothing was
 * asked of a model. See the module note on why they do not travel.
 */
export interface SharedBuild {
  readonly advice: Advice;
  /** The catalog stamp the code was built against; equal to the loaded one. */
  readonly catalogStamp: string;
  /**
   * False when the link carried only the cards and Path — a "build-only" link
   * whose summary, caveats and per-pick reasoning were blanked before encoding.
   * The UI uses it to explain the missing prose rather than let it read as a
   * build the author gave no reasons for.
   */
  readonly reasoningIncluded: boolean;
}

export async function decodeShare(code: string, catalog: CatalogFile): Promise<SharedBuild> {
  const payload = parsePayload(await inflateCode(code));

  if (payload.v !== FORMAT_VERSION) {
    throw new ShareCodeError(
      `That link was made by a different version of this app (format ${String(payload.v)}, ` +
        `this build reads ${String(FORMAT_VERSION)}).`,
    );
  }

  // Refused rather than best-effort: ids are only meaningful against the pool
  // they were chosen from, and a renumbered pool resolves them to real cards
  // that are the wrong cards.
  if (payload.c !== catalog.sourceModifiedAt) {
    throw new ShareCodeError(
      `That link was made against a different card pool (${payload.c}); this build has ` +
        `${catalog.sourceModifiedAt}. Card ids are only meaningful within one pool, so it ` +
        `cannot be read safely.`,
    );
  }

  const cards = new Map<number, CatalogCard>(catalog.cards.map((card) => [card.spell, card]));
  const paths = new Map<number, CatalogPath>(catalog.paths.map((path) => [path.spell, path]));

  const seen = new Set<number>();

  return {
    catalogStamp: payload.c,
    // A build-only link blanks both of these, so their presence is what a
    // reasoning-carrying link is. Inferred rather than flagged on the wire: the
    // payload shape is identical either way, which is what lets one decoder read
    // both kinds.
    reasoningIncluded: payload.s.length > 0 || payload.k.length > 0,
    advice: {
      summary: payload.s,
      caveats: payload.k,
      startingAbilities: resolveGroup('startingAbilities', payload, cards, seen),
      abilityCards: resolveGroup('abilityCards', payload, cards, seen),
      talentCards: resolveGroup('talentCards', payload, cards, seen),
      // The watchlists are checked against their own group only. A card can be
      // in the loadout *or* on the watchlist but not both -- `parseAdvice`
      // enforces that when the advice is made, and re-enforcing it here would
      // reject a legitimate code for a rule its author already satisfied.
      watchAbilities: resolveGroup('watchAbilities', payload, cards, new Set()),
      watchTalents: resolveGroup('watchTalents', payload, cards, new Set()),
      path: resolvePath(payload.p, paths),
      problems: [],
    },
  };
}

/**
 * The link to hand someone, given the page it should open.
 *
 * Search and existing fragment are dropped: a build is the whole state the link
 * carries, and inheriting whatever was in the address bar would share more than
 * the player asked to.
 */
export function shareUrl(pageUrl: string, code: string): string {
  const url = new URL(pageUrl);
  url.search = '';
  url.hash = `${SHARE_FRAGMENT_KEY}=${code}`;
  return url.toString();
}

/**
 * The code in a location fragment, or null.
 *
 * Accepts a whole pasted link as readily as a bare fragment, because that is
 * what a player copying out of a chat window actually has.
 */
export function readShareFragment(hashOrUrl: string): string | null {
  const hashAt = hashOrUrl.indexOf('#');
  const hash = hashAt === -1 ? hashOrUrl : hashOrUrl.slice(hashAt + 1);
  const params = new URLSearchParams(hash);
  const code = params.get(SHARE_FRAGMENT_KEY);
  return code && code.length > 0 ? code : null;
}

/**
 * What the player pasted, reduced to a code.
 *
 * A link and a bare code are both accepted: the import box exists because chat
 * clients mangle long URLs, so the thing rescued from one is as likely to be a
 * fragment as a code.
 */
export function readPastedCode(text: string): string | null {
  const trimmed = text.trim();
  if (trimmed.length === 0) return null;
  return readShareFragment(trimmed) ?? trimmed.replace(/\s+/g, '');
}

function toTuple(pick: AdvicePick, includeReasoning: boolean): PickTuple {
  // Pinned travels even in a build-only link. It is the difference between "the
  // player insisted on this card" and "the model chose it", and dropping the
  // flag would present one as the other -- an overstatement of what the
  // recommendation actually is. Its `why` is dropped with the rest of the prose.
  const why = includeReasoning ? pick.why : '';
  return pick.pinned ? [pick.card.spell, why, 1] : [pick.card.spell, why];
}

function resolveGroup(
  group: AdviceGroup,
  payload: SharePayload,
  cards: ReadonlyMap<number, CatalogCard>,
  seen: Set<number>,
): AdvicePick[] {
  const { key, cap } = GROUPS[group];
  const tuples = payload[key];

  if (tuples.length > cap) {
    throw new ShareCodeError(
      `That link claims ${String(tuples.length)} ${group === 'startingAbilities' ? 'starting abilities' : 'entries'} ` +
        `where the game allows ${String(cap)}.`,
    );
  }

  return tuples.map((tuple) => {
    const [spell, why, pinned] = tuple;
    const card = cards.get(spell);
    if (!card) {
      throw new ShareCodeError(
        `That link names a card that is not in this card pool (spell ${String(spell)}).`,
      );
    }
    if (seen.has(spell)) {
      throw new ShareCodeError(`That link uses ${card.name} in two slots at once.`);
    }
    if (!fitsGroup(card, group)) {
      throw new ShareCodeError(`That link puts ${card.name} in a slot it cannot occupy.`);
    }
    seen.add(spell);
    return { card, why, pinned: pinned === 1 };
  });
}

/**
 * Whether a card can legally sit in this group.
 *
 * The three loadout groups are disjoint pools, and the split between a starting
 * ability and an ability card is a game rule rather than a preference: a
 * prestige restarts the character at level 1, so only a level-1 ability can be
 * chosen outright. The watchlists are looser by one axis only -- a random grant
 * is not constrained to level 1 -- but family still holds.
 */
function fitsGroup(card: CatalogCard, group: AdviceGroup): boolean {
  switch (group) {
    case 'startingAbilities':
      return card.families.includes('DEFAULT') && isStartingAbility(card);
    case 'abilityCards':
      return card.families.includes('DEFAULT') && !isStartingAbility(card);
    case 'watchAbilities':
      return card.families.includes('DEFAULT');
    case 'talentCards':
    case 'watchTalents':
      return card.families.includes('TALENT');
  }
}

function resolvePath(
  encoded: SharePayload['p'],
  paths: ReadonlyMap<number, CatalogPath>,
): PathPick | null {
  if (encoded === null) return null;
  const path = paths.get(encoded[0]);
  // The five are a closed set, so an id outside it is not a Path. Never
  // defaulted to one -- see `parseAdvice`, which refuses for the same reason.
  if (!path) {
    throw new ShareCodeError(`That link names a Path that does not exist (${String(encoded[0])}).`);
  }
  return { path, why: encoded[1] };
}

function parsePayload(json: string): SharePayload {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    throw new ShareCodeError('That link is not a build code — its contents are not readable.');
  }

  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new ShareCodeError('That link is not a build code.');
  }

  const record = value as Record<string, unknown>;
  const strings = ['c', 's', 'k'] as const;

  if (typeof record.v !== 'number') throw new ShareCodeError('That build code has no version.');
  for (const key of strings) {
    if (typeof record[key] !== 'string') {
      throw new ShareCodeError('That build code is missing part of its contents.');
    }
  }
  for (const { key } of Object.values(GROUPS)) {
    if (!Array.isArray(record[key]) || !record[key].every(isTuple)) {
      throw new ShareCodeError('That build code is missing part of its contents.');
    }
  }
  if (record.p !== null && !isTuple(record.p)) {
    throw new ShareCodeError('That build code has an unreadable Path.');
  }

  return record as unknown as SharePayload;
}

function isTuple(value: unknown): boolean {
  return (
    Array.isArray(value) &&
    value.length >= 2 &&
    value.length <= 3 &&
    typeof value[0] === 'number' &&
    typeof value[1] === 'string'
  );
}

async function inflateCode(code: string): Promise<string> {
  const trimmed = code.trim();
  const tag = trimmed.slice(0, 1);
  const body = trimmed.slice(1);

  if (tag !== DEFLATED && tag !== PLAIN) {
    throw new ShareCodeError('That does not look like a build code.');
  }

  const bytes = fromBase64Url(body);

  if (tag === PLAIN) return new TextDecoder().decode(bytes);

  if (typeof DecompressionStream !== 'function') {
    throw new ShareCodeError('This browser cannot read compressed build codes.');
  }
  try {
    return new TextDecoder().decode(await inflate(bytes));
  } catch {
    // Overwhelmingly a truncated paste: chat clients wrap and cut long links.
    throw new ShareCodeError('That build code is incomplete or damaged — check it copied in full.');
  }
}

async function deflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function inflate(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array<ArrayBuffer>> {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  // Chunked because `String.fromCharCode(...bytes)` blows the argument limit on
  // a long build code, which is exactly the case that must not fail.
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array<ArrayBuffer> {
  const padded = text.replace(/-/g, '+').replace(/_/g, '/');
  let binary: string;
  try {
    binary = atob(padded);
  } catch {
    throw new ShareCodeError('That build code contains characters that are not part of a code.');
  }
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
