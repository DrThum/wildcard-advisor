import { describe, expect, it } from 'vitest';
import { ALL_THEMES, cardThemes, themeEvidence, themeGroup, themeLabel } from './themes.ts';

function card(name: string, description = '', tags: readonly string[] = []) {
  return { name, description, tags };
}

describe('cardThemes', () => {
  it("takes Ascension's own tag over anything read from the text", () => {
    // The text says nothing about frost; the server's classification does.
    expect(cardThemes(card('Cone of Cold', 'Deals damage.', ['Ability School: Frost']))).toContain(
      'frost',
    );
    expect(themeEvidence(card('Cone of Cold', '', ['Ability School: Frost']))[0]).toEqual({
      id: 'frost',
      via: 'tag',
      evidence: 'Ability School: Frost',
    });
  });

  it('reads the theme off the text where no tag exists, which is nearly every talent', () => {
    // Only 11 of 1,750 talent cards carry an `Ability School:` tag, so this
    // path is the entire reason the module exists.
    const talent = card('Piercing Ice', 'Increases the damage done by your Frost spells.');
    expect(cardThemes(talent)).toEqual(['frost']);
  });

  it('reads the name as well as the description', () => {
    // For many buffs the name is the only place the theme is stated.
    expect(cardThemes(card('Frost Armor', 'Increases Armor by X.'))).toEqual(['frost', 'armor']);
  });

  it("labels Ascension's hybrid strikes with both of their schools", () => {
    const dusk = card(
      'Dusk Revenge',
      'Instantly counterattack an enemy for X to X Shadowstrike damage.',
    );
    expect(cardThemes(dusk)).toEqual(['physical', 'shadow']);
  });

  it('is empty rather than wrong when nothing names a theme', () => {
    expect(cardThemes(card('Tame Beast', 'Tames a beast to be your companion.'))).toEqual([]);
  });

  describe('polarity', () => {
    it('does not call armor penetration an armor card', () => {
      // "Increases your armor penetration" satisfies the positive pattern word
      // for word while meaning the opposite build.
      const shred = card('Mace Specialization', 'Increases your armor penetration by X%.');
      expect(cardThemes(shred)).not.toContain('armor');
    });

    it('does not call armor shredding an armor card', () => {
      const expose = card(
        'Improved Expose Armor',
        "Reduces the energy cost of your Expose Armor ability, and your attacks ignore an additional X% of your target's armor.",
      );
      expect(cardThemes(expose)).not.toContain('armor');
    });

    it('still labels a talent that scales off the armor it stacks', () => {
      // Offensive, but it is an armor build's talent: it rewards stacking it.
      const bladed = card(
        'Bladed Armor',
        'Increases your melee attack power by X for every X armor value you have.',
      );
      expect(cardThemes(bladed)).toContain('armor');
    });

    it('does not call a dodge-defeating talent a dodge card', () => {
      const surprise = card('Surprise Attacks', 'Your finishing moves can no longer be dodged.');
      expect(cardThemes(surprise)).not.toContain('dodge');
    });

    it('does not call cleansing poison a poison build', () => {
      const cleanse = card(
        'Pure of Heart',
        'Reduces the duration of Curse, Disease and Poison effects by X%.',
      );
      expect(cardThemes(cleanse)).not.toContain('poison');

      const absolution = card(
        'Absolution',
        'Reduces the mana cost of your Cure Disease and Abolish Disease spells by X%.',
      );
      expect(cardThemes(absolution)).not.toContain('poison');
    });

    it('still labels a talent that buffs your own poisons', () => {
      const improved = card(
        'Improved Poisons',
        'Increases the chance to apply Deadly Poison to your target by X%.',
      );
      expect(cardThemes(improved)).toContain('poison');
    });
  });

  it('names a bleed talent by the bleed it amplifies, not by the word "bleed"', () => {
    // A rogue talent that buffs Rupture is a bleed build's talent even though it
    // never says "bleed" -- which is why the patterns name the spells too.
    expect(
      cardThemes(
        card('Serrated Blades', 'Increases the damage dealt by your Rupture ability by X%.'),
      ),
    ).toContain('bleed');
  });

  it('strips the client template syntax before matching', () => {
    // `${$939100d}` would otherwise glue words together and let a pattern span
    // text the player never sees.
    const mangle = card(
      'Frost Mangle',
      'Mangle the target, inflicting Froststrike damage for ${$939280d}.',
    );
    expect(cardThemes(mangle)).toEqual(['physical', 'frost']);
  });

  it('returns themes in the vocabulary order, so two cards render alike', () => {
    const order = ALL_THEMES.map((t) => t.id);
    const themes = cardThemes(card('Frostfire Bolt', 'Deals Frostfire damage.'));
    const positions = themes.map((t) => order.indexOf(t));
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });
});

describe('the vocabulary', () => {
  it('keeps the mitigation stats as separate axes', () => {
    // "Choose one and build around it" is the advice; a single merged
    // `mitigation` theme could not express it.
    const mitigation = ALL_THEMES.filter((t) => t.group === 'mitigation').map((t) => t.id);
    expect(mitigation).toEqual(['armor', 'dodge', 'parry', 'block', 'absorb']);
  });

  it("covers Ascension's seven schools and nothing invented", () => {
    const schools = ALL_THEMES.filter((t) => t.group === 'school').map((t) => t.id);
    expect(schools).toEqual(['physical', 'fire', 'frost', 'arcane', 'nature', 'shadow', 'holy']);
  });

  it('labels every theme it can produce', () => {
    for (const { id, label, group } of ALL_THEMES) {
      expect(themeLabel(id)).toBe(label);
      expect(themeGroup(id)).toBe(group);
    }
  });
});
