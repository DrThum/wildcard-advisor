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

  /**
   * Rarity has to be unambiguous per card, because it is a ranking signal: a
   * card with two tiers cannot be ordered against anything.
   *
   * It comes out unambiguous only because rarity is read from DEFAULT and
   * TALENT records and not from LUCKY ones. Aggregating all three gave nine
   * spells two tiers each -- Cyclone as both EPIC and LEGENDARY, Shadowform as
   * both RARE and LEGENDARY -- every one a DEFAULT/LUCKY pair whose second tier
   * described a card the player cannot slot.
   */
  it('gives every slottable card exactly one rarity', () => {
    const slottable = cards.filter(
      (c) => c.families.includes('DEFAULT') || c.families.includes('TALENT'),
    );
    expect(slottable.filter((c) => c.rarities.length !== 1)).toEqual([]);
  });

  it('leaves LUCKY-only cards without a rarity rather than borrowing one', () => {
    // Nothing ranks these -- they are not slottable -- and an absent rarity must
    // not be filled in with a tier the slottable pool never assigned.
    const unrarited = cards.filter((c) => c.rarities.length === 0);
    expect(unrarited).toHaveLength(31);
    expect(unrarited.every((c) => c.families.every((f) => f === 'LUCKY'))).toBe(true);
  });

  it.each([
    ['Cyclone', 'EPIC'],
    ['Shadowform', 'LEGENDARY'],
    ['Purify', 'EPIC'],
  ])('takes %s rarity from its slottable copy, not its LUCKY one', (name, rarity) => {
    const match = cards.find((c) => c.name === name)!;
    expect(match.rarities).toEqual([rarity]);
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

describe('the committed Paths', () => {
  const catalog: CatalogFile = JSON.parse(readFileSync('data/catalog.json', 'utf8'));

  it('carries all five, by name', () => {
    // Named explicitly because the player named them. The extractor selects by
    // advancement type rather than by name, so this is the check that the type
    // marker still means what it meant when it was derived.
    expect(catalog.paths.map((p) => p.name).sort()).toEqual([
      'Path of Agility',
      'Path of Duality',
      'Path of Healing',
      'Path of Intelligence',
      'Path of Strength',
    ]);
  });

  it('keeps them out of the card pool', () => {
    // A Path is never slotted, granted or owned. In `cards` it would enter
    // retrieval's index and become recommendable as a card, which is a build
    // the game cannot produce.
    const cardIds = new Set(catalog.cards.map((c) => c.spell));
    for (const path of catalog.paths) expect(cardIds.has(path.spell)).toBe(false);
  });

  it('gives every Path text to justify a recommendation from', () => {
    for (const path of catalog.paths) {
      expect(path.description.length).toBeGreaterThan(40);
    }
  });
});
