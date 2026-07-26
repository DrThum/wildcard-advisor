import { describe, expect, it } from 'vitest';
import { ALL_UTILITIES, cardUtilities, utilityEvidence, utilityLabel } from './utility.ts';

function card(name: string, description = '', tags: readonly string[] = []) {
  return { name, description, tags };
}

describe('cardUtilities', () => {
  it("takes Ascension's own tag over anything read from the text", () => {
    const card_ = card('Evocation', 'Channelled.', ['Power Type: Mana Regeneration']);
    expect(cardUtilities(card_)).toContain('resource');
    expect(utilityEvidence(card_)[0]).toEqual({
      id: 'resource',
      via: 'tag',
      evidence: 'Power Type: Mana Regeneration',
    });
  });

  it('reads the need off the text where no tag exists', () => {
    expect(
      cardUtilities(card('Accuracy', 'Increases your chance to hit with all spells.')),
    ).toEqual(['accuracy']);
  });

  it('labels a card with every need it serves', () => {
    // Cards routinely cover several. The watchlist quota counts a card against
    // all of them, so this being a set rather than one label is load-bearing.
    const card_ = card('Battle Charge', 'Charges at an enemy, generating X rage.');
    expect(cardUtilities(card_)).toEqual(['resource', 'mobility']);
  });

  it('is empty for most cards, which means nothing', () => {
    expect(cardUtilities(card('Frostbolt', 'Launches a bolt of frost at the enemy.'))).toEqual([]);
  });

  it('returns needs in the vocabulary order regardless of where they matched', () => {
    const card_ = card('Demonic Empowerment', 'Increases your haste and your movement speed.');
    expect(cardUtilities(card_)).toEqual(['haste', 'mobility']);
  });
});

/**
 * Every one of these is a real card, or the phrasing of one, that a naive
 * keyword scan mislabels. They are the reason each `unless` rule exists.
 */
describe('polarity', () => {
  it('does not read a debuff on the enemy as accuracy', () => {
    // Reducing the *target's* chance to hit is an avoidance card. For a build
    // that wants to land attacks it is the opposite of what it asked for.
    expect(
      cardUtilities(card('Insect Swarm', 'Decreasing their chance to hit by X.')),
    ).not.toContain('accuracy');
    expect(
      cardUtilities(card('Scorpid Sting', 'Reducing chance to hit with melee attacks by X.')),
    ).not.toContain('accuracy');
  });

  it('does not read a proc rate as hit rating', () => {
    // Static Shock: "you have a X% chance to hit your target with a Lightning
    // Shield orb charge". Same three words, entirely different stat.
    const shock = card(
      'Static Shock',
      'You have a X% chance to hit your target with a Lightning Shield orb charge.',
    );
    expect(cardUtilities(shock)).not.toContain('accuracy');
  });

  it('does not read immunity to control as control', () => {
    // Power Word: Shield — "spellcasting will not be interrupted by damage" —
    // is the card that found this rule.
    const shield = card(
      'Power Word: Shield',
      'Absorbs X damage. While the shield holds, spellcasting will not be interrupted by damage.',
    );
    expect(cardUtilities(shield)).not.toContain('control');
  });

  it('does not read a snare as mobility', () => {
    // "Lowers the target's movement speed" is a control card; mobility is about
    // the player's own movement. Both name movement speed.
    const chill = card('Improved Blizzard', "This effect lowers the target's movement speed by X.");
    expect(cardUtilities(chill)).not.toContain('mobility');
    expect(cardUtilities(chill)).toContain('control');
  });

  it('does not read a mana drain as resource sustain', () => {
    expect(cardUtilities(card('Mana Burn', "Burns X of the target's mana."))).not.toContain(
      'resource',
    );
  });

  it('does not read an increased cooldown as cooldown reduction', () => {
    expect(
      cardUtilities(card('Heavy Draw', 'Increases the cooldown of your next shot by X sec.')),
    ).not.toContain('cooldown');
  });

  it('does not read resilience as a critical strike card', () => {
    expect(
      cardUtilities(card('Sturdiness', 'Reduces the chance you will be critically hit by X%.')),
    ).not.toContain('crit');
  });
});

describe('utilityEvidence', () => {
  it('returns the matched span so a label can be audited against the catalog', () => {
    // The whole point: a bad prose pattern quietly labels a hundred cards and
    // the only symptom is a slightly worse watchlist. This is how one is found.
    const [evidence] = utilityEvidence(card('Evocation', 'Restores 60% of your total mana.'));
    expect(evidence).toEqual({
      id: 'resource',
      via: 'prose',
      evidence: 'restores 60% of your total mana',
    });
  });

  it('reads the name as well as the description', () => {
    expect(
      cardUtilities(card('Improved Sprint', 'Removes all movement impairing effects.')),
    ).toEqual(['mobility']);
  });

  it('strips the client template syntax before matching', () => {
    // `${$939100d}` blocks are meaningless outside the game and would otherwise
    // leak into the evidence span, which is the thing a human audits.
    const [evidence] = utilityEvidence(
      card('Rejuvenation', 'Heals you for ${$m1+0.2*$SP} health every $t sec.'),
    );
    expect(evidence?.id).toBe('sustain');
    expect(evidence?.evidence).not.toContain('$');
  });
});

describe('the vocabulary itself', () => {
  it('gives every need a label and a sentence saying when it applies', () => {
    // The `when` sentences go into the prompt verbatim: they are what lets the
    // model decide whether *this* loadout has the need, which is the difference
    // between a utility pick and noise.
    for (const utility of ALL_UTILITIES) {
      expect(utility.label).not.toBe('');
      expect(utility.when).not.toBe('');
      expect(utilityLabel(utility.id)).toBe(utility.label);
    }
  });
});
