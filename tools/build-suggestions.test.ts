import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import type { SuggestionFile } from './build-suggestions.ts';
import type { CatalogFile } from './build-catalog.ts';

/**
 * Runs against the committed artifact, not the client, so it works in CI where
 * the extracted client is absent. These are regression guards on the shape and
 * the caveats -- a re-extraction for a new season that quietly drops coverage,
 * symmetrises the graph, or loses the provenance note should fail here.
 */
describe('the committed suggestion data', () => {
  const suggestions: SuggestionFile = JSON.parse(readFileSync('data/suggestions.json', 'utf8'));
  const catalog: CatalogFile = JSON.parse(readFileSync('data/catalog.json', 'utf8'));
  const pool = new Set(catalog.cards.map((c) => c.spell));

  it('keeps the provenance caveat with the data', () => {
    expect(suggestions.provenance.mode).toBe('main');
    expect(suggestions.provenance.appliesToWildcard).toBe(false);
    expect(suggestions.provenance.note).toMatch(/soft prior/i);
  });

  it('joins to the card pool on both ends of every edge', () => {
    for (const [spell, edges] of Object.entries(suggestions.coPicks)) {
      expect(pool.has(Number(spell))).toBe(true);
      for (const [other] of edges) expect(pool.has(other)).toBe(true);
    }
  });

  it('scores only pooled spells', () => {
    for (const spell of [...Object.keys(suggestions.roles), ...Object.keys(suggestions.stats)]) {
      expect(pool.has(Number(spell))).toBe(true);
    }
  });

  /**
   * Coverage is partial and that is fine -- but a *collapse* in coverage means
   * the join key moved. Asserted as a floor rather than an exact figure so a
   * season update that adds cards does not fail the suite spuriously.
   */
  it('covers a meaningful slice of the pool', () => {
    expect(Object.keys(suggestions.coPicks).length).toBeGreaterThan(1000);
    expect(Object.keys(suggestions.roles).length).toBeGreaterThan(1000);
    expect(suggestions.counts.coPickEdgesKept).toBeGreaterThan(40_000);
  });

  it('sorts each adjacency list by descending relevancy', () => {
    for (const edges of Object.values(suggestions.coPicks)) {
      const scores = edges.map(([, score]) => score);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    }
  });

  /**
   * The graph is directed and must stay that way: "people who pick A also pick
   * B" is a real asymmetry in the source, and symmetrising it would invent
   * evidence. If this ever passes as fully reciprocal, someone normalised the
   * data and the asymmetry was lost.
   */
  it('stays directed rather than symmetrised', () => {
    let reciprocal = 0;
    let total = 0;
    for (const [spell, edges] of Object.entries(suggestions.coPicks)) {
      for (const [other] of edges) {
        total++;
        if (suggestions.coPicks[String(other)]?.some(([back]) => back === Number(spell))) {
          reciprocal++;
        }
      }
    }
    expect(total).toBeGreaterThan(0);
    expect(reciprocal).toBeLessThan(total);
  });

  it('carries no negative scores', () => {
    for (const edges of Object.values(suggestions.coPicks)) {
      for (const [, score] of edges) expect(score).toBeGreaterThan(0);
    }
    for (const scores of [
      ...Object.values(suggestions.roles),
      ...Object.values(suggestions.stats),
    ]) {
      for (const s of scores) expect(s).toBeGreaterThanOrEqual(0);
    }
  });
});
