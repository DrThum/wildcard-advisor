import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { parseFamilyGrade, parseRarity, type CatalogFile } from './build-catalog.ts';

describe('parseFamilyGrade', () => {
  it('reads the spelled-out tokens', () => {
    expect(parseFamilyGrade('SKILL_CARD_TALENT_GOLDEN')).toEqual({
      family: 'TALENT',
      grade: 'GOLDEN',
    });
    expect(parseFamilyGrade('SKILL_CARD_DEFAULT_GOLDEN')).toEqual({
      family: 'DEFAULT',
      grade: 'GOLDEN',
    });
    expect(parseFamilyGrade('SKILL_CARD_LUCKY_NORMAL')).toEqual({
      family: 'LUCKY',
      grade: 'NORMAL',
    });
  });

  // The one case that is not derivable from the naming convention: the client
  // stores DEFAULT_NORMAL as string offset 0. Getting this wrong silently
  // drops 1,490 ability cards, which is why it has its own test.
  it('treats the empty token as DEFAULT_NORMAL', () => {
    expect(parseFamilyGrade('')).toEqual({ family: 'DEFAULT', grade: 'NORMAL' });
  });
});

describe('parseRarity', () => {
  it('strips the prefix', () => {
    expect(parseRarity('SKILL_CARD_LEGENDARY')).toBe('LEGENDARY');
  });

  it('passes through an unprefixed token', () => {
    expect(parseRarity('EPIC')).toBe('EPIC');
  });
});

/**
 * Runs against the committed catalog rather than the client, so it works in CI
 * where the 1.1 GB extracted client is absent. It is a regression guard on the
 * data the site actually ships: if a re-extraction silently produces a thin or
 * mis-joined catalog, these fail.
 */
describe('the committed catalog', () => {
  const catalog: CatalogFile = JSON.parse(readFileSync('data/catalog.json', 'utf8'));
  const cards = catalog.cards;

  it('holds the full card pool', () => {
    expect(cards).toHaveLength(3092);
  });

  it('matches the family counts derived from SkillCard.dbc', () => {
    const count = (family: string) => cards.filter((c) => c.families.includes(family)).length;
    expect(count('DEFAULT')).toBe(1311);
    expect(count('TALENT')).toBe(1750);
    expect(count('LUCKY')).toBe(565);
  });

  it('gives every card a name and a description', () => {
    expect(cards.filter((c) => c.name === '')).toEqual([]);
    expect(cards.filter((c) => c.description === '')).toEqual([]);
  });

  it('has no duplicate spell ids', () => {
    expect(new Set(cards.map((c) => c.spell)).size).toBe(cards.length);
  });

  it('only uses known families, grades and rarities', () => {
    for (const c of cards) {
      expect(c.families.every((f) => ['DEFAULT', 'TALENT', 'LUCKY'].includes(f))).toBe(true);
      expect(c.grades.every((g) => ['NORMAL', 'GOLDEN'].includes(g))).toBe(true);
      expect(
        c.rarities.every((r) => ['COMMON', 'UNCOMMON', 'RARE', 'EPIC', 'LEGENDARY'].includes(r)),
      ).toBe(true);
    }
  });

  it('records a class source consistent with whether a class is present', () => {
    for (const c of cards) {
      if (c.classSource === 'none') expect(c.class).toBeNull();
      else expect(c.class).not.toBeNull();
    }
  });

  /**
   * The four cards the player confirmed they hold. These are the only end-to-end
   * check that the SkillCard -> Spell join picks the *right* row: spell names
   * are not unique in Spell.dbc (up to nine ids share one), so a join that
   * resolved names directly would land on the wrong spell most of the time.
   */
  it.each([
    ['Cryotherapist', 271313, 'TALENT'],
    ['Endless Flames', 276545, 'TALENT'],
    ['Void Multi-Shot', 910600, 'DEFAULT'],
    ['Cloudburst Totem', 760009, 'DEFAULT'],
  ])('resolves the player-confirmed card %s', (name, spell, family) => {
    const matches = cards.filter((c) => c.name === name);
    expect(matches).toHaveLength(1);
    expect(matches[0]!.spell).toBe(spell);
    expect(matches[0]!.families).toContain(family);
  });
});
