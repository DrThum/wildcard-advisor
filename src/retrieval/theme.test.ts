import { describe, expect, it } from 'vitest';
import type { ThemeId } from '../domain/themes.ts';
import { deriveBuildTheme, themeConflict, themeFit, themesFromTerms } from './theme.ts';
import { tokenize } from './text.ts';

const noGroups: readonly (readonly { themes: readonly ThemeId[]; score: number }[])[] = [];

/** Themes for an idea, through the same tokeniser the index uses. */
const forIdea = (idea: string) => themesFromTerms(tokenize(idea));

describe('themesFromTerms', () => {
  it('reads the axis out of the player’s own words', () => {
    expect(forIdea('a frost mage that freezes everything')).toEqual(['frost']);
  });

  it('survives the stemmer, which is the whole reason aliases are stored raw', () => {
    // `lightning` stems to `lightn`; an alias list written pre-stemmed would sit
    // there matching nothing while looking correct.
    expect(forIdea('lightning and thunder')).toEqual(['nature']);
    expect(forIdea('a bleeding build')).toEqual(['bleed']);
    expect(forIdea('stacking armour')).toEqual(['armor']);
  });

  it('keeps every axis the player named, because a hybrid is a real build', () => {
    expect(forIdea('fire and frost hybrid caster')).toEqual(['fire', 'frost']);
  });

  it('does not route class names to a school', () => {
    // The game is classless and `class` is origin flavour; a "paladin build" is
    // as often Protection as Holy.
    expect(forIdea('a paladin build')).toEqual([]);
    expect(forIdea('shaman totems')).toEqual([]);
  });

  it('finds nothing in an idea that names no axis', () => {
    expect(forIdea('a strong build that kills things fast')).toEqual([]);
  });
});

describe('deriveBuildTheme', () => {
  it('prefers what the player said over everything else', () => {
    const theme = deriveBuildTheme({
      terms: tokenize('frost'),
      required: [['shadow']],
      groups: [[{ themes: ['fire'], score: 1 }]],
    });
    expect(theme).toEqual({ themes: ['frost'], source: 'idea' });
  });

  it('falls back to the axes the build-defining cards agree on', () => {
    const theme = deriveBuildTheme({
      terms: [],
      required: [['shadow'], ['shadow'], ['shadow', 'bleed']],
      groups: noGroups,
    });
    // Shadow is on all three; bleed is on one of three and misses the quorum of
    // two, so it is a coincidence rather than the plan.
    expect(theme).toEqual({ themes: ['shadow'], source: 'required' });
  });

  it('keeps both axes when only two cards are marked, having no grounds to drop one', () => {
    // The quorum is "at least half", which two cards always satisfy. That is
    // deliberate: two cards are not enough evidence to overrule either of them.
    const theme = deriveBuildTheme({
      terms: [],
      required: [['shadow'], ['shadow', 'bleed']],
      groups: noGroups,
    });
    expect(theme).toEqual({ themes: ['shadow', 'bleed'], source: 'required' });
  });

  it('takes every axis of a single build-defining card', () => {
    // One Froststrike card genuinely is both a frost and a physical commitment.
    const theme = deriveBuildTheme({
      terms: [],
      required: [['physical', 'frost']],
      groups: noGroups,
    });
    expect(theme).toEqual({ themes: ['physical', 'frost'], source: 'required' });
  });

  it('infers one axis when the retrieved cards clearly agree', () => {
    const groups = [
      [
        { themes: ['fire' as const], score: 1 },
        { themes: ['fire' as const], score: 0.9 },
        { themes: ['fire' as const], score: 0.8 },
        { themes: ['frost' as const], score: 0.2 },
      ],
    ];
    expect(deriveBuildTheme({ terms: tokenize('burst'), required: [], groups })).toEqual({
      themes: ['fire'],
      source: 'inferred',
    });
  });

  it('refuses to infer from too few cards', () => {
    // "A tanky character that can survive anything" retrieved five cards and
    // handed Parry 40% of the weight on the strength of one of them.
    const groups = [
      [
        { themes: ['parry' as const], score: 1 },
        { themes: [], score: 0.9 },
        { themes: [], score: 0.8 },
      ],
    ];
    expect(deriveBuildTheme({ terms: ['tanky'], required: [], groups }).source).toBe('none');
  });

  it('refuses to infer when the field is a near-tie', () => {
    const groups = [
      [
        { themes: ['fire' as const], score: 1 },
        { themes: ['fire' as const], score: 1 },
        { themes: ['fire' as const], score: 1 },
        { themes: ['frost' as const], score: 1 },
        { themes: ['frost' as const], score: 1 },
        { themes: ['frost' as const], score: 0.95 },
      ],
    ];
    expect(deriveBuildTheme({ terms: ['x'], required: [], groups }).source).toBe('none');
  });

  it('reports no theme rather than guessing when nothing speaks', () => {
    expect(deriveBuildTheme({ terms: [], required: [], groups: noGroups })).toEqual({
      themes: [],
      source: 'none',
    });
  });
});

describe('themeFit', () => {
  const frost = { themes: ['frost' as const], source: 'idea' as const };

  it('is binary, so a hybrid does not quietly re-rank its own halves', () => {
    const hybrid = { themes: ['fire' as const, 'frost' as const], source: 'idea' as const };
    expect(themeFit(hybrid, ['fire'])).toBe(themeFit(hybrid, ['fire', 'frost']));
  });

  it('scores an unlabelled card zero without demoting it below off-theme cards', () => {
    // Absence of a label is absence of evidence: a third of the pool has no
    // usable text to label from.
    expect(themeFit(frost, [])).toBe(0);
    expect(themeFit(frost, ['fire'])).toBe(0);
  });

  it('scores nothing at all when there is no theme', () => {
    expect(themeFit({ themes: [], source: 'none' }, ['frost'])).toBe(0);
  });
});

describe('themeConflict', () => {
  const frost = { themes: ['frost' as const], source: 'idea' as const };

  it('separates the wrong school from no school at all', () => {
    // The distinction themeFit cannot make, and the only reason this exists: a
    // frost caster will never fire Auto shot, and can always use Blink.
    expect(themeConflict(frost, ['physical'])).toBe(true);
    expect(themeConflict(frost, [])).toBe(false);
  });

  it('clears a card sharing either half of a hybrid', () => {
    const hybrid = { themes: ['physical' as const, 'shadow' as const], source: 'idea' as const };
    expect(themeConflict(hybrid, ['shadow'])).toBe(false);
    // Ascension's hybrid strikes carry both schools, which is what bridges the
    // two halves of a build like this.
    expect(themeConflict(hybrid, ['physical', 'frost'])).toBe(false);
  });

  it('finds no conflict when the build is on no school', () => {
    // A bleed build is physical anyway, and an armor card conflicts with
    // nothing -- neither is an alternative to a school.
    const bleed = { themes: ['bleed' as const], source: 'idea' as const };
    const armor = { themes: ['armor' as const], source: 'idea' as const };
    expect(themeConflict(bleed, ['fire'])).toBe(false);
    expect(themeConflict(armor, ['physical'])).toBe(false);
  });

  it('finds no conflict in a card carrying only non-school axes', () => {
    expect(themeConflict(frost, ['armor', 'bleed'])).toBe(false);
  });

  it('finds no conflict when there is no theme', () => {
    expect(themeConflict({ themes: [], source: 'none' }, ['physical'])).toBe(false);
  });
});
