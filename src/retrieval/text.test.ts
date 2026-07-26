import { describe, expect, it } from 'vitest';
import { stem, stripTemplates, tokenize } from './text.ts';

describe('stripTemplates', () => {
  it('removes the client substitution wrappers', () => {
    // A real description, verbatim from spell 10 (Blizzard).
    const terms = tokenize(
      'Ice shards pelt the target area doing ${$42208m1*8*$<mult>} Frost damage over $10d.',
    );
    expect(terms).toEqual([
      'ice',
      'shard',
      'pelt',
      'target',
      'area',
      'doing',
      'frost',
      'damage',
      'over', // kept: "damage over time" is a real phrase in this corpus
    ]);
  });

  it('leaves ordinary prose alone', () => {
    expect(stripTemplates('Frost damage over time').trim()).toBe('Frost damage over time');
  });
});

describe('tokenize', () => {
  it('shreds the loose $-variables the wrappers do not cover', () => {
    // `$s1` and `$S2` carry no signal; whatever survives must not be a term.
    expect(tokenize('Increases damage done by $s1% and Expertise by $S2.')).toEqual([
      'increase',
      'damage',
      'done',
      'expertise',
    ]);
  });

  it('keeps a term frequency rather than a set, since BM25 weights repetition', () => {
    expect(tokenize('Frost frost FROST')).toEqual(['frost', 'frost', 'frost']);
  });

  it('reaches a tag label from a player phrasing', () => {
    // "healing build" has to find `Role: Healer`.
    const query = tokenize('healing build');
    expect(tokenize('Role: Healer')).toContain('heal');
    expect(query).toContain('heal');
  });

  it('drops filler that would match most of the catalog', () => {
    expect(tokenize('I want a build with something around frost')).toEqual(['frost']);
  });
});

describe('stem', () => {
  it('joins the forms a player actually varies', () => {
    expect(stem('healing')).toBe('heal');
    expect(stem('healer')).toBe('heal');
    expect(stem('heals')).toBe('heal');
    expect(stem('spells')).toBe('spell');
  });

  it('does not dissolve short words', () => {
    // `power` -> `pow` would collide with nothing useful and break `Power Type`.
    expect(stem('power')).toBe('power');
    expect(stem('frost')).toBe('frost');
    expect(stem('ice')).toBe('ice');
  });

  it('leaves -ss and -us words intact', () => {
    expect(stem('bless')).toBe('bless');
    expect(stem('focus')).toBe('focus');
  });
});
