import { describe, expect, it } from 'vitest';
import {
  allowsDualWield,
  formsGranted,
  partitionVariants,
  sharedWeapons,
  unmetForms,
  variantFamily,
  type CardConstraints,
} from './requirements.ts';

function card(partial: Partial<CardConstraints> & { name: string }): CardConstraints {
  return {
    requiresForms: [],
    grantsForm: null,
    requiresEquip: null,
    sharesModifiersWith: null,
    ...partial,
  };
}

const catForm = card({ name: 'Cat Form', grantsForm: 'Cat Form' });
const bearForm = card({ name: 'Bear Form', grantsForm: 'Bear Form' });
const shred = card({ name: 'Shred', requiresForms: ['Cat Form'] });
const maul = card({ name: 'Maul', requiresForms: ['Bear Form', 'Dire Bear Form'] });

describe('variantFamily', () => {
  it('keys a card with no marker under its own name', () => {
    expect(variantFamily(card({ name: 'Aimed Shot' }))).toBe('Aimed Shot');
  });

  it('keys a variant under its parent, so the two collide', () => {
    const bullet = card({ name: 'Arcane Bullet', sharesModifiersWith: 'Aimed Shot' });
    expect(variantFamily(bullet)).toBe(variantFamily(card({ name: 'Aimed Shot' })));
  });
});

describe('partitionVariants', () => {
  it('keeps the first member of a family and reports the rest', () => {
    const storm = card({ name: 'Storm Maul', sharesModifiersWith: 'Maul' });
    const dusk = card({ name: 'Dusk Maul', sharesModifiersWith: 'Maul' });

    const { kept, redundant } = partitionVariants([storm, dusk, maul]);

    expect(kept.map((c) => c.name)).toEqual(['Storm Maul']);
    expect(redundant.map((r) => r.card.name)).toEqual(['Dusk Maul', 'Maul']);
    expect(redundant.every((r) => r.supersededBy === storm)).toBe(true);
  });

  it('respects the caller order, so the on-theme variant is the survivor', () => {
    const dusk = card({ name: 'Dusk Maul', sharesModifiersWith: 'Maul' });
    const storm = card({ name: 'Storm Maul', sharesModifiersWith: 'Maul' });

    expect(partitionVariants([dusk, storm]).kept.map((c) => c.name)).toEqual(['Dusk Maul']);
    expect(partitionVariants([storm, dusk]).kept.map((c) => c.name)).toEqual(['Storm Maul']);
  });

  it('leaves unrelated cards alone', () => {
    const { kept, redundant } = partitionVariants([shred, maul, catForm]);
    expect(kept).toHaveLength(3);
    expect(redundant).toHaveLength(0);
  });
});

describe('formsGranted', () => {
  it('collects the forms a set of cards provides', () => {
    expect([...formsGranted([catForm, bearForm, shred])].sort()).toEqual([
      'Bear Form',
      'Cat Form',
    ]);
  });
});

describe('unmetForms', () => {
  it('flags a gated card when nothing grants its form', () => {
    expect(unmetForms([shred], [shred, bearForm]).map((u) => u.card.name)).toEqual(['Shred']);
  });

  it('is satisfied by a granter anywhere in the loadout', () => {
    expect(unmetForms([shred], [shred, catForm])).toEqual([]);
  });

  it('treats the form list as any-of, so Bear Form alone satisfies Maul', () => {
    // Dire Bear Form is granted by no card in the pool at all, so reading the
    // list as an all-of would make every bear ability permanently unusable.
    expect(unmetForms([maul], [maul, bearForm])).toEqual([]);
  });

  it('ignores cards with no form requirement', () => {
    expect(unmetForms([card({ name: 'Frostbolt' })], [])).toEqual([]);
  });
});

describe('sharedWeapons', () => {
  const polearm = card({
    name: 'Thrust',
    requiresEquip: { itemClass: 'weapon', subclasses: ['Polearms'], twoHandedOnly: true },
  });
  const dagger = card({
    name: 'Backstab',
    requiresEquip: { itemClass: 'weapon', subclasses: ['Daggers'], twoHandedOnly: false },
  });
  const anyWeapon = card({
    name: 'Raptor Strike',
    requiresEquip: { itemClass: 'weapon', subclasses: [], twoHandedOnly: false },
  });
  const shield = card({
    name: 'Shield Bash',
    requiresEquip: { itemClass: 'armor', subclasses: ['Shields'], twoHandedOnly: false },
  });

  it('returns null when two cards demand disjoint weapons', () => {
    expect(sharedWeapons([polearm, dagger])).toBeNull();
  });

  it('intersects overlapping requirements', () => {
    const melee = card({
      name: 'Mortal Strike',
      requiresEquip: {
        itemClass: 'weapon',
        subclasses: ['Polearms', 'Daggers'],
        twoHandedOnly: false,
      },
    });
    expect([...sharedWeapons([melee, dagger])!]).toEqual(['Daggers']);
  });

  it('treats an empty subclass list as constraining nothing', () => {
    expect([...sharedWeapons([anyWeapon, dagger])!]).toEqual(['Daggers']);
  });

  it('does not let a shield conflict with a weapon; they are different slots', () => {
    expect([...sharedWeapons([shield, dagger])!]).toEqual(['Daggers']);
  });

  it('is empty rather than null when nothing is gated', () => {
    expect([...sharedWeapons([shred, catForm])!]).toEqual([]);
  });

  it('rules out dual wielding only for a two-handed gate', () => {
    expect(allowsDualWield([dagger, anyWeapon, shield])).toBe(true);
    expect(allowsDualWield([dagger, polearm])).toBe(false);
  });
});
