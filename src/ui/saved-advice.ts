/**
 * The last loadout, kept so a reload does not cost another model call.
 *
 * Only one is stored, and a new query erases it: the app answers one question
 * at a time and a history would need a way to tell two answers apart, which is
 * a feature nobody has asked for yet.
 *
 * An `AdviceResult` is plain JSON — cards, candidates, strings and numbers, no
 * class instances — so it round-trips through `JSON.stringify` unchanged. What
 * does not round-trip is a *deploy*: a shape written by an older build could be
 * missing fields the renderer reads and would crash the page it was meant to
 * restore. Hence `STORAGE_KEY` carries a version and `decodeAdvice` checks the
 * shape rather than trusting it. A restore that cannot be trusted is dropped,
 * because the failure it prevents (a blank page) is worse than the one it
 * causes (asking again).
 *
 * Nothing here leaves the browser. The stored value is the advice and its
 * shortlist — never the API key, which `llm/settings.ts` owns separately.
 */

import type { AdviceResult } from '../advisor/advise.ts';

const STORAGE_KEY = 'wildcard-advisor.advice.v1';

export function saveAdvice(result: AdviceResult): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(result));
  } catch {
    // Storage disabled, or the shortlist pushed us past the quota. Neither is
    // worth interrupting a player who already has their answer on screen.
  }
}

export function loadAdvice(): AdviceResult | null {
  let raw: string | null;
  try {
    raw = localStorage.getItem(STORAGE_KEY);
  } catch {
    return null; // storage disabled (private mode, blocked cookies)
  }
  if (!raw) return null;

  try {
    return decodeAdvice(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function clearAdvice(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to do: if we cannot clear it we also could not have written it.
  }
}

const PICK_GROUPS = [
  'startingAbilities',
  'abilityCards',
  'talentCards',
  'watchAbilities',
  'watchTalents',
] as const;

const CANDIDATE_LISTS = [
  'startingAbilities',
  'abilities',
  'talents',
  'utilityAbilities',
  'utilityTalents',
] as const;

/**
 * Structural check on a restored value, deep enough to guarantee the renderer
 * can walk it.
 *
 * It checks the fields the UI actually reads — every pick has a card with a
 * name, every candidate list is a list of candidates — and not the ones only
 * the model produced. This is not validating a recommendation: the picks were
 * already checked against a shortlist by `parseAdvice` when they were written,
 * and nothing can be added to the stored copy except by this app.
 */
export function decodeAdvice(value: unknown): AdviceResult | null {
  if (!isRecord(value)) return null;

  const { advice, retrieval, usage } = value;
  if (!isRecord(advice) || !isRecord(retrieval)) return null;
  if (typeof advice.summary !== 'string' || typeof advice.caveats !== 'string') return null;
  if (!Array.isArray(advice.problems)) return null;

  for (const group of PICK_GROUPS) {
    const picks: unknown = advice[group];
    if (!Array.isArray(picks)) return null;
    if (!picks.every(isPick)) return null;
  }

  for (const list of CANDIDATE_LISTS) {
    const candidates: unknown = retrieval[list];
    if (!Array.isArray(candidates)) return null;
    if (!candidates.every(isCandidate)) return null;
  }

  // Absent is accepted, not rejected: a copy stored before Paths existed is
  // still a perfectly good loadout, and the renderer already treats a missing
  // Path as "none was recommended". Present-but-broken is a different matter.
  if (advice.path != null && !isPathPick(advice.path)) return null;

  if (!Array.isArray(retrieval.terms)) return null;
  if (!isRecord(retrieval.theme) || !Array.isArray(retrieval.theme.themes)) return null;
  if (usage !== null && !isRecord(usage)) return null;

  return value as unknown as AdviceResult;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isCard(value: unknown): boolean {
  return (
    isRecord(value) &&
    typeof value.spell === 'number' &&
    typeof value.name === 'string' &&
    typeof value.description === 'string' &&
    Array.isArray(value.families) &&
    Array.isArray(value.tags)
  );
}

function isPathPick(value: unknown): boolean {
  return (
    isRecord(value) &&
    isRecord(value.path) &&
    typeof value.path.spell === 'number' &&
    typeof value.path.name === 'string' &&
    typeof value.path.description === 'string' &&
    typeof value.why === 'string'
  );
}

function isPick(value: unknown): boolean {
  return isRecord(value) && isCard(value.card) && typeof value.why === 'string';
}

function isCandidate(value: unknown): boolean {
  return (
    isRecord(value) &&
    isCard(value.card) &&
    typeof value.score === 'number' &&
    Array.isArray(value.matchedTerms) &&
    Array.isArray(value.matchedTags) &&
    Array.isArray(value.themes) &&
    Array.isArray(value.utilities)
  );
}
