import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  parseFamilyGrade,
  parseRarity,
  parseSharedModifiers,
  resolveSharedModifiers,
  type CatalogFile,
} from './build-catalog.ts';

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

describe('parseSharedModifiers', () => {
  it('reads the plain marker', () => {
    expect(parseSharedModifiers('@ext:This uses Maul modifiers.:ext@')).toBe('Maul');
  });

  it.each([
    // The sentence is not always first in the block...
    ['@ext:These effects cause no threat. This uses Holy Nova modifiers.:ext@', 'Holy Nova'],
    // ...nor last, and the subject varies.
    ['@ext:This uses Charge modifiers. Usable in melee range.:ext@', 'Charge'],
    ['@ext:This damage uses Execute modifiers.:ext@', 'Execute'],
    ['@ext:This ability uses Shadowstep modifiers.:ext@', 'Shadowstep'],
    ['@ext:Uses Slice and Dice modifiers. Requires a Two-Handed Weapon.:ext@', 'Slice and Dice'],
  ])('finds the phrase in %s', (text, expected) => {
    expect(parseSharedModifiers(text)).toBe(expected);
  });

  it('ignores an @ext block that says something else', () => {
    expect(parseSharedModifiers('@ext:Does not stack with other similar effects.:ext@')).toBeNull();
  });

  it('ignores the phrase outside an @ext block', () => {
    // Anchoring to the marker is what keeps this from matching prose. The block
    // is machine-written; the description around it is not.
    expect(parseSharedModifiers('Damage uses Fireball modifiers in some cases.')).toBeNull();
  });
});

describe('resolveSharedModifiers', () => {
  const names = new Map(
    ['Penance', 'Aimed Shot', 'Swipe (Cat)', 'Swipe (Bear)'].map((n) => [n.toLowerCase(), n]),
  );

  it('resolves an exact name', () => {
    expect(resolveSharedModifiers('Aimed Shot', names)).toBe('Aimed Shot');
  });

  it('drops a trailing qualifier the card name does not carry', () => {
    expect(resolveSharedModifiers('Penance heal', names)).toBe('Penance');
  });

  it('carries the picking card’s own qualifier across', () => {
    // Fire Swipe (Cat) says it uses "Swipe" modifiers, and the pool holds no
    // bare Swipe. Resolving to the Cat parent rather than the Bear one matters:
    // the two are gated on different forms.
    expect(resolveSharedModifiers('Swipe', names, 'Fire Swipe (Cat)')).toBe('Swipe (Cat)');
    expect(resolveSharedModifiers('Swipe', names, 'Fire Swipe (Bear)')).toBe('Swipe (Bear)');
  });

  it('returns null rather than a name outside the pool', () => {
    // A key naming a card that is not in the pool would group nothing while
    // looking like it worked.
    expect(resolveSharedModifiers('Feral Spirits', names)).toBeNull();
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

  /**
   * The prerequisite columns are the newest thing in the layout and the easiest
   * to lose silently: a shifted Spell.dbc would zero them, and a catalog where
   * nothing has a prerequisite looks exactly like a catalog where nothing is
   * gated. These pin the counts and the cases the player reported.
   */
  it('carries the form gates derived from the stance mask', () => {
    expect(cards.filter((c) => c.requiresForms.length > 0)).toHaveLength(157);
    expect(cards.filter((c) => c.grantsForm !== null)).toHaveLength(21);
  });

  it.each([
    ['Shred', ['Cat Form']],
    ['Aethershred', ['Cat Form']],
    ['Maul', ['Bear Form', 'Dire Bear Form']],
    ['Revenge', ['Defensive Stance']],
    ['Garrote', ['Stealth']],
  ])('gates %s on %s', (name, forms) => {
    expect(cards.find((c) => c.name === name)!.requiresForms).toEqual(forms);
  });

  /**
   * The permissive-attribute check, stated as the cases that would break it.
   * These spells all name a form in the stance mask, and for all of them the
   * mask is a permission rather than a requirement -- Fireball listing
   * Metamorphosis, Holy Light listing Spirit of Redemption. Reading the mask
   * without the attribute bit puts a prerequisite on 84 caster spells.
   */
  it.each(['Fireball', 'Holy Light', 'Starfire', 'Rejuvenation', 'Power Word: Shield'])(
    'does not gate %s, whose stance mask only permits',
    (name) => {
      expect(cards.find((c) => c.name === name)!.requiresForms).toEqual([]);
    },
  );

  it('names Cat Form from its granting card, since the form table leaves it blank', () => {
    expect(cards.find((c) => c.name === 'Cat Form')!.grantsForm).toBe('Cat Form');
  });

  it('leaves every form gate satisfiable by some card in the pool', () => {
    const granted = new Set(cards.map((c) => c.grantsForm).filter((f) => f !== null));
    const unsatisfiable = cards.filter(
      (c) => c.requiresForms.length > 0 && !c.requiresForms.some((f) => granted.has(f)),
    );
    expect(unsatisfiable).toEqual([]);
  });

  it('carries the equipped-item gates', () => {
    expect(cards.filter((c) => c.requiresEquip !== null)).toHaveLength(373);
  });

  it.each([
    ['Thrust', ['Polearms'], true],
    ['Backstab', ['Daggers'], false],
    ['Aimed Shot', ['Bows', 'Guns', 'Crossbows'], false],
  ])('gates %s on %s', (name, subclasses, twoHandedOnly) => {
    const equip = cards.find((c) => c.name === name)!.requiresEquip!;
    expect(equip.itemClass).toBe('weapon');
    expect(equip.subclasses).toEqual(subclasses);
    expect(equip.twoHandedOnly).toBe(twoHandedOnly);
  });

  it('treats a shield as armor rather than a weapon', () => {
    // Different slot, so it must never intersect with a weapon requirement.
    const equip = cards.find((c) => c.name === 'Shield Bash')!.requiresEquip!;
    expect(equip).toEqual({ itemClass: 'armor', subclasses: ['Shields'], twoHandedOnly: false });
  });

  it('resolves every modifier parent it records to a card in the pool', () => {
    const names = new Set(cards.map((c) => c.name));
    const dangling = cards.filter(
      (c) => c.sharesModifiersWith !== null && !names.has(c.sharesModifiersWith),
    );
    expect(dangling).toEqual([]);
  });

  it.each([
    ['Arcane Bullet', 'Aimed Shot'],
    ['Storm Maul', 'Maul'],
    ['Dusk Maul', 'Maul'],
    ['Thrust', 'Sinister Strike'],
    ['Fire Swipe (Cat)', 'Swipe (Cat)'],
  ])('records %s as a variant of %s', (name, parent) => {
    expect(cards.find((c) => c.name === name)!.sharesModifiersWith).toBe(parent);
  });

  /**
   * The bear swipes have no slottable parent — the pool holds Swipe (Cat) and
   * no bear equivalent — but they are still six school reskins of one spell, so
   * they have to land in one family. The head is arbitrary; the grouping is not.
   */
  it('groups variants whose parent is not itself slottable', () => {
    const family = (name: string) => {
      const card = cards.find((c) => c.name === name)!;
      return card.sharesModifiersWith ?? card.name;
    };
    const bears = [
      'Fire Swipe (Bear)',
      'Frost Swipe (Bear)',
      'Storm Swipe (Bear)',
      'Shadow Swipe (Bear)',
      'Light Swipe (Bear)',
      'Arcane Swipe (Bear)',
    ];
    expect(new Set(bears.map(family)).size).toBe(1);
    // ...and not the same family as the cat swipes, which are gated on a
    // different form and are not interchangeable with them.
    expect(family('Fire Swipe (Cat)')).not.toBe(family('Fire Swipe (Bear)'));
  });

  it('never points a card at itself', () => {
    expect(cards.filter((c) => c.sharesModifiersWith === c.name)).toEqual([]);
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
