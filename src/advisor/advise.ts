/**
 * One recommendation, end to end: idea in, validated loadout out.
 *
 * The pipeline is retrieve → prompt → provider → validate, and each step is
 * independently testable; this module only wires them and owns the two
 * decisions that belong to the round trip rather than to either side.
 *
 * The call goes straight from the player's browser to the provider they
 * configured, with the key they supplied (see CLAUDE.md). Nothing here may log,
 * report, or forward the prompt or the key anywhere else.
 */

import type { CatalogCard, CatalogFile } from '../data/catalog-data.ts';
import type { LlmProvider } from '../llm/provider.ts';
import type { SuggestionFile } from '../data/suggestion-data.ts';
import { retrieve, type CardIndex, type RetrievalResult } from '../retrieval/retrieve.ts';
import { buildPrompt } from './prompt.ts';
import { parseAdvice, type Advice } from './response.ts';

/**
 * Low but not zero.
 *
 * The picks should be driven by the shortlist rather than by sampling, and a
 * near-deterministic answer is easier to debug against a prompt change. Not
 * zero, because a player who re-rolls the same idea expecting a different angle
 * should get one.
 */
const TEMPERATURE = 0.3;

/**
 * Enough for 16 picks with a sentence each, a summary and caveats, with room to
 * spare. A truncated reply is unparseable JSON, so the budget errs high.
 */
const MAX_OUTPUT_TOKENS = 2000;

export interface AdviseOptions {
  readonly idea?: string;
  /** Spell ids the player already holds. */
  readonly held?: readonly number[];
  /** Candidates per family. Defaults to the retrieval module's own default. */
  readonly limit?: number;
  readonly suggestions?: SuggestionFile;
  readonly signal?: AbortSignal;
}

export interface AdviceResult {
  readonly advice: Advice;
  /** The shortlist the advice was drawn from, for the UI to show its working. */
  readonly retrieval: RetrievalResult;
  readonly usage: { inputTokens: number; outputTokens: number } | null;
}

/** Nothing to recommend from: the query matched no candidates at all. */
export class NoCandidatesError extends Error {}

export async function advise(
  provider: LlmProvider,
  index: CardIndex,
  catalog: CatalogFile,
  options: AdviseOptions,
): Promise<AdviceResult> {
  const held = options.held ?? [];

  const retrieval = retrieve(index, {
    ...(options.idea !== undefined ? { idea: options.idea } : {}),
    held,
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    ...(options.suggestions ? { suggestions: options.suggestions } : {}),
  });

  // Spending the player's tokens on an empty list would produce a confident
  // answer about nothing, which is the one thing this app must not do.
  if (retrieval.abilities.length === 0 && retrieval.talents.length === 0) {
    throw new NoCandidatesError(
      'Nothing in the card pool matched that. Try naming a playstyle, a school of magic, ' +
        'or a card you already hold.',
    );
  }

  const messages = buildPrompt({
    ...(options.idea !== undefined ? { idea: options.idea } : {}),
    held: resolveHeld(catalog, held),
    retrieval,
  });

  const response = await provider.chat({
    messages,
    temperature: TEMPERATURE,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    ...(options.signal ? { signal: options.signal } : {}),
  });

  return { advice: parseAdvice(response.text, retrieval), retrieval, usage: response.usage };
}

/**
 * Held ids to cards, dropping ids the catalog does not know.
 *
 * A silent drop is right here: the ids come from the player's own selection, so
 * an unknown one means stale state (a previous season, a hand-typed id), and
 * naming a card we cannot describe would put an unverifiable name in the prompt.
 */
function resolveHeld(catalog: CatalogFile, held: readonly number[]): CatalogCard[] {
  if (held.length === 0) return [];
  const wanted = new Set(held);
  return catalog.cards.filter((c) => wanted.has(c.spell));
}
