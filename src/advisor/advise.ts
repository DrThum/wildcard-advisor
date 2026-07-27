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

import type { LlmProvider } from '../llm/provider.ts';
import type { CatalogPath } from '../data/catalog-data.ts';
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
 * Sixteen loadout picks and up to twenty-four watchlist entries, a sentence
 * each, plus a summary and caveats, is roughly 2,500 tokens. The budget is
 * three times that because a truncated reply is unparseable JSON — the one
 * failure `parseAdvice` cannot degrade gracefully — and because
 * `reasoning: 'off'` below is a request the provider may ignore. When it does,
 * the thinking is charged to this same budget and can swallow all of it before
 * the answer starts.
 */
const MAX_OUTPUT_TOKENS = 8000;

export interface AdviseOptions {
  readonly idea?: string;
  /**
   * Spell ids the player marked build-defining. Guaranteed into the shortlist by
   * retrieval and into the loadout by `parseAdvice`.
   */
  readonly required?: readonly number[];
  /** Candidates per family. Defaults to the retrieval module's own default. */
  readonly limit?: number;
  readonly suggestions?: SuggestionFile;
  /**
   * The five Paths, straight off the catalog. Passed rather than retrieved:
   * there is nothing to narrow, and the same list has to reach the prompt and
   * the validator or the validator would reject what the prompt offered.
   * Omitted, and no Path is asked for or accepted.
   */
  readonly paths?: readonly CatalogPath[];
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
  options: AdviseOptions,
): Promise<AdviceResult> {
  const retrieval = retrieve(index, {
    ...(options.idea !== undefined ? { idea: options.idea } : {}),
    required: options.required ?? [],
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    ...(options.suggestions ? { suggestions: options.suggestions } : {}),
  });

  // Spending the player's tokens on an empty list would produce a confident
  // answer about nothing, which is the one thing this app must not do.
  if (
    retrieval.startingAbilities.length === 0 &&
    retrieval.abilities.length === 0 &&
    retrieval.talents.length === 0
  ) {
    throw new NoCandidatesError(
      'Nothing in the card pool matched that. Try naming a playstyle, a school of magic, ' +
        'or a card the build is built around.',
    );
  }

  const paths = options.paths ?? [];

  const messages = buildPrompt({
    ...(options.idea !== undefined ? { idea: options.idea } : {}),
    retrieval,
    paths,
  });

  const response = await provider.chat({
    messages,
    temperature: TEMPERATURE,
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    // The work is picking from a list that retrieval already ranked, and the
    // reply is checked structurally afterwards, so long deliberation buys little
    // here and costs the player tokens they pay for.
    reasoning: 'off',
    ...(options.signal ? { signal: options.signal } : {}),
  });

  return { advice: parseAdvice(response.text, retrieval, paths), retrieval, usage: response.usage };
}
