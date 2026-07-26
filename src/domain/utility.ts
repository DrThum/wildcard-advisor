/**
 * Utility needs — what a build needs that is not what a build is *about*.
 *
 * `themes.ts` labels the axis a loadout is built along: frost with frost,
 * bleeds with bleeds. That is the right axis for the twelve slotted cards,
 * which are the player's whole coherence budget. It is the wrong axis for the
 * other question this advisor answers: of the 51 random grants a run hands out
 * between level 10 and 60, which ones are worth having?
 *
 * A frost build wants frost cards, and it also wants mana back, and it wants
 * enough hit that its spells land. None of that is frost. So utilities are a
 * second, orthogonal vocabulary — a card can carry themes, utilities, both, or
 * neither, and the three cases mean different things.
 *
 * ## Why this is a vocabulary and not a search query
 *
 * "Mana regeneration" through BM25 finds every card that says the word mana,
 * which is 544 of them by the `Power Type: Mana Cost` tag alone. The tokeniser
 * is letters-only and stems aggressively (see `retrieval/text.ts`), so a
 * two-word query is an OR over two very common stems. Precision has to come
 * from phrase structure, which means patterns — the same conclusion `themes.ts`
 * reached, for the same reason.
 *
 * ## Polarity is the whole difficulty, and it is worse here than for themes
 *
 * Every one of these needs has a mirror-image effect that names it with the
 * same words from the other side:
 *
 * - "Increases your chance to hit" is accuracy. "Reducing the target's chance
 *   to hit" is a debuff you put on an enemy — the opposite card.
 * - "Spellcasting will not be interrupted by damage" (Power Word: Shield)
 *   matches the word `interrupt` while being a *defence against* interrupts.
 * - "Increase your movement speed" is mobility; "lowers the target's movement
 *   speed" is a snare, which belongs to `control` and not here.
 * - "Restores mana" is resource sustain; "drains the target's mana" is not.
 *
 * So most rules carry `unless` patterns, and each one exists because it was
 * caught mislabelling a real card. `utilityEvidence()` returns the matched span
 * so the next one can be caught the same way, against the real catalog rather
 * than by reasoning about the regexes.
 *
 * ## What a utility label is not
 *
 * It is not a claim that the card is *good*, and it is not a ranking. A card
 * labelled `cooldown` may reduce one cooldown on one unrelated spell as a
 * footnote to its real effect — Deflection is a parry talent that happens to
 * shave three seconds off Ghostly Strike. The label says "this card touches
 * this need", which is enough to put it in front of a model that can read the
 * description and decide, and not enough to assert anything on its own.
 */

/**
 * The needs a build can have that sit outside its theme.
 *
 * Chosen to be things a player would actually be pleased to roll: stats that
 * make the rest of the build work (`accuracy`, `crit`, `haste`), the resources
 * it runs on, the ability to stay alive and keep moving, and the interrupts and
 * stuns that no build wants to be without. Deliberately not a full stat list —
 * strength and intellect are not decisions, they are whatever the gear says.
 */
export type UtilityId =
  | 'accuracy'
  | 'crit'
  | 'haste'
  | 'resource'
  | 'cooldown'
  | 'sustain'
  | 'defensive'
  | 'mobility'
  | 'control';

interface UtilityRule {
  readonly id: UtilityId;
  readonly label: string;
  /**
   * When this need is real, in the terms a model can check against a loadout.
   *
   * Carried into the prompt verbatim. A utility pick is only advice if the
   * build actually has the need — "take mana regeneration" is noise for a rage
   * build — and the model has the loadout in front of it, so it is the right
   * place to make that judgement. It cannot make it without being told what the
   * need means.
   */
  readonly when: string;
  /** Ascension tag labels that state this need outright. Trusted absolutely. */
  readonly tags: readonly string[];
  /** Name/description patterns, used only where no tag settled it. */
  readonly prose: readonly RegExp[];
  /** Patterns that veto a prose match. See the polarity note above. */
  readonly unless?: readonly RegExp[];
}

/**
 * The utility vocabulary.
 *
 * Counts below are matches against the committed catalog at the time each rule
 * was written, abilities/talents, and are here as a tripwire: a rule that
 * suddenly matches an order of magnitude more cards has been broken by an edit,
 * and `utilityEvidence()` will say how.
 */
const UTILITIES: readonly UtilityRule[] = [
  {
    id: 'accuracy',
    label: 'Accuracy',
    when: 'the build depends on attacks and spells actually landing',
    tags: [],
    // 0 abilities, 18 talents. Genuinely a talent-side stat on this server.
    // Ascension writes it both ways round — Precision says "increases your hit
    // chance", Accuracy says "increases your chance to hit" — and one phrasing
    // alone silently loses half the pool of a need that only has ~20 cards.
    prose: [
      /\bhit rating\b/,
      /\bchance to hit\b/,
      /\bhit chance\b/,
      /\bexpertise\b/,
      /\bspell penetration\b/,
    ],
    // A debuff that lowers the *enemy's* chance to hit is an avoidance card, and
    // for a build that wants to hit things it is the opposite of this need.
    unless: [
      /\b(reduc|decreas|lower)\w*[^.]{0,30}\b(chance to hit|hit chance)\b/,
      /\btheir (chance to hit|hit chance)\b/,
      /\b(chance to hit|hit chance)\b[^.]{0,20}\bis (reduc|decreas|lower)/,
      // "a chance to hit your target with a Lightning Shield orb charge" is a
      // proc rate, not hit rating. Accuracy always reads "chance to hit *with*
      // <attacks>" or "chance to hit by <amount>"; a named target means a proc.
      /\bchance to hit (your|the|an?) [\w ]{0,20}target\b/,
    ],
  },
  {
    id: 'crit',
    label: 'Critical strike',
    when: 'the build has effects that trigger on or scale with critical strikes',
    tags: [],
    // 25 / 150.
    prose: [
      /\bcritical strike (chance|rating)\b/,
      /\bchance to (critically|crit)\b/,
      /\bcritical (strike|hit) damage\b/,
      /\bcrit chance\b/,
      /\bspell critical\b/,
    ],
    // Resilience-shaped text: reducing the chance you are crit is mitigation.
    unless: [/\bcritically hit you\b/, /\bchance to be critically\b/, /\bresilience\b/],
  },
  {
    id: 'haste',
    label: 'Haste',
    when: 'the build is limited by cast time or swing time rather than by resources',
    tags: [],
    // 29 / 87.
    prose: [
      /\bhaste\b/,
      /\bincreas\w*[^.]{0,40}\b(attack|casting) speed\b/,
      /\breduc\w*[^.]{0,30}\bcast(ing)? time\b/,
      /\bcast time[^.]{0,20}\breduc/,
    ],
    // Slowing an enemy's swing is a mitigation debuff wearing haste's words.
    unless: [
      /\b(reduc|decreas|slow)\w*[^.]{0,40}\btheir\b[^.]{0,20}\bspeed\b/,
      /\btarget'?s? attack speed\b/,
    ],
  },
  {
    id: 'resource',
    label: 'Resource sustain',
    when: 'the build runs out of mana, energy or rage before the fight ends',
    // The one need Ascension tags directly, and across all three resources.
    tags: [
      'Power Type: Mana Regeneration',
      'Power Type: Energy Regeneration',
      'Power Type: Rage Generation',
    ],
    // 51 / 116.
    prose: [
      /\bmana regenerat/,
      /\benergy regenerat/,
      /\bregenerat\w*[^.]{0,20}\b(mana|energy|rage|runic power)\b/,
      /\brestor\w*[^.]{0,40}\b(mana|energy|rage|runic power)\b/,
      // Rage and runic power are *generated* rather than restored, and the tag
      // covers only 7 cards, so the phrasing has to be here too.
      /\bgenerat\w*[^.]{0,20}\b(mana|energy|rage|runic power)\b/,
      /\breduc\w*[^.]{0,40}\b(mana|energy|rage) cost\b/,
      /\bcosts? no (mana|energy|rage)\b/,
      /\bmana every\b/,
    ],
    // Mana burn and drains name the resource while taking it from someone else.
    unless: [/\bdrains?[^.]{0,20}\bmana\b/, /\bburn\w*[^.]{0,20}\bmana\b/],
  },
  {
    id: 'cooldown',
    label: 'Cooldown reduction',
    when: 'the build leans on a few strong abilities rather than a rotation',
    tags: [],
    // 22 / 209. Broad on purpose: an incidental cooldown clause still counts,
    // and the description shown alongside is what tells the model how much of
    // the card it is.
    prose: [
      /\breduc\w*[^.]{0,40}\bcooldown/,
      /\bcooldown[^.]{0,30}\breduc/,
      /\bcooldown is (reset|refreshed|finished)/,
      /\b(reset|refresh|finish)\w*[^.]{0,30}\bcooldown/,
      /\bcooldown by\b/,
    ],
    unless: [/\bincreas\w*[^.]{0,30}\bcooldown/],
  },
  {
    id: 'sustain',
    label: 'Self-healing',
    when: 'the build takes damage while dealing it and has no healer to lean on',
    tags: [],
    // 44 / 27.
    prose: [
      /\bheals? you\b/,
      /\bheal(s|ing)? yourself\b/,
      /\bhealth every\b/,
      /\bregenerat\w*[^.]{0,20}\bhealth\b/,
      /\bhealed for\b/,
      /\bhealth (is )?restored\b/,
      /\bhealing (received|taken)\b/,
    ],
  },
  {
    id: 'defensive',
    label: 'Damage reduction',
    when: 'the build is fragile, or is meant to hold threat and survive it',
    tags: ['Ability Type: Defensive'],
    // 103 / 101.
    prose: [
      /\breduc\w*[^.]{0,40}\bdamage (taken|you take)\b/,
      /\bdamage taken[^.]{0,20}\breduc/,
      /\bincreas\w*[^.]{0,40}\b(stamina|total health|maximum health)\b/,
      /\ball resistance/,
      /\bimmune to\b/,
    ],
  },
  {
    id: 'mobility',
    label: 'Mobility',
    when: 'the build has to close distance, or keep it',
    tags: ['Ability Type: Mobility'],
    // 52 / 23.
    prose: [
      /\bincreas\w*[^.]{0,40}\bmovement speed\b/,
      /\bmovement speed[^.]{0,20}\bincreas/,
      /\b(remov|free|break)\w*[^.]{0,40}\b(snare|root|movement impairing)/,
      /\bimmune to[^.]{0,30}\b(snare|root|movement)/,
      /\bcharges? (at|to) (an|the) enem/,
      /\bteleport/,
    ],
    // A snare names movement speed from the other end; that is `control`.
    unless: [
      /\bmovement speed[^.]{0,20}\b(reduc|slow|decreas)/,
      /\breduc\w*[^.]{0,20}\bmovement speed\b/,
    ],
  },
  {
    id: 'control',
    label: 'Crowd control & interrupts',
    when: 'always worth something, and worth more where the build is fragile or solo',
    // Ascension's own crowd-control index, which is exactly this need.
    tags: [
      'Crowd Control: Banish',
      'Crowd Control: Blind',
      'Crowd Control: Charm',
      'Crowd Control: Confusion',
      'Crowd Control: Cyclone',
      'Crowd Control: Disarm',
      'Crowd Control: Disorient',
      'Crowd Control: Fear',
      'Crowd Control: Freeze',
      'Crowd Control: Hex',
      'Crowd Control: Incapacitate',
      'Crowd Control: Knockback',
      'Crowd Control: Polymorph',
      'Crowd Control: Root',
      'Crowd Control: Sap',
      'Crowd Control: Silence',
      'Crowd Control: Sleep',
      'Crowd Control: Snare',
      'Crowd Control: Stun',
      'Crowd Control: Taunt',
    ],
    // 206 / 58.
    prose: [
      /\bstun(s|ned|ning)?\b/,
      /\bsilenc/,
      /\binterrupt/,
      /\bdaz(e|ed|ing)\b/,
      /\broot(s|ed|ing)?\b/,
      /\bincapacitat/,
      /\bfear(s|ed|ing)?\b/,
      // A snare is control, and it is the mirror image of the mobility rule
      // above: the same words, applied to the target rather than to the player.
      /\bslow(s|ed|ing)?[^.]{0,30}\bmovement\b/,
      /\b(slow|reduc|lower|decreas)\w*[^.]{0,30}\bmovement speed\b/,
      /\bmovement speed[^.]{0,20}\b(reduc|slow|lower|decreas)/,
    ],
    // Immunity to control is not control. Power Word: Shield ("spellcasting
    // will not be interrupted by damage") is the card that found this.
    unless: [
      /\b(not|cannot|can no longer) be (interrupted|stunned|silenced|feared|rooted|dazed)\b/,
      /\bprevents?[^.]{0,30}\b(interrupt|stun|silenc|fear)/,
      /\b(immune|immunity) to[^.]{0,30}\b(interrupt|stun|silenc|fear|root)/,
      /\b(remov|free|break)\w*[^.]{0,40}\b(stun|fear|root|silenc)/,
    ],
  },
];

export const ALL_UTILITIES: readonly { id: UtilityId; label: string; when: string }[] =
  UTILITIES.map(({ id, label, when }) => ({ id, label, when }));

const BY_ID = new Map(ALL_UTILITIES.map((u) => [u.id, u]));

export function utilityLabel(id: UtilityId): string {
  return BY_ID.get(id)?.label ?? id;
}

/** The fields utility detection reads. `CatalogCard` satisfies it. */
export interface UtilityCard {
  readonly name: string;
  readonly description: string;
  readonly tags: readonly string[];
}

/**
 * Normalises card text for the prose patterns.
 *
 * Identical in intent to `themes.ts`'s: the client's substitution syntax is
 * stripped rather than left in, because `${$939100d}`-style blocks glue words
 * together and would let a pattern span text the player never sees. Kept as a
 * separate copy rather than shared, because the two vocabularies are free to
 * disagree about normalisation later and a shared helper would make that a
 * coupling nobody asked for.
 */
function cardText(card: UtilityCard): string {
  return `${card.name}. ${card.description}`
    .replace(/\$\{[^}]*\}/g, ' ')
    .replace(/\$<[^>]*>/g, ' ')
    .replace(/\$\?[^[]*(\[[^\]]*\])+/g, ' ')
    .replace(/\$[\w/;:*+-]*/g, ' ')
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

export interface UtilityEvidence {
  readonly id: UtilityId;
  /** `tag` is Ascension's own classification; `prose` is read off the tooltip. */
  readonly via: 'tag' | 'prose';
  /** The tag label, or the matched span of the card's text. */
  readonly evidence: string;
}

/**
 * The needs a card serves, with the reason attached.
 *
 * Exists for the same reason `themeEvidence()` does: prose patterns are the one
 * part of this module that can be wrong without anything noticing. A bad
 * pattern quietly labels a hundred cards and the only symptom is a slightly
 * worse watchlist. Being able to ask "why is Power Word: Shield crowd control?"
 * and get the matched span back is what keeps the vocabulary auditable.
 */
export function utilityEvidence(card: UtilityCard): UtilityEvidence[] {
  const tags = new Set(card.tags);
  let text: string | undefined;
  const found: UtilityEvidence[] = [];

  for (const utility of UTILITIES) {
    const tag = utility.tags.find((t) => tags.has(t));
    if (tag !== undefined) {
      found.push({ id: utility.id, via: 'tag', evidence: tag });
      continue;
    }
    const prose = (text ??= cardText(card));
    const hit = utility.prose.map((p) => p.exec(prose)).find((m) => m !== null);
    if (!hit) continue;
    if (utility.unless?.some((p) => p.test(prose))) continue;
    found.push({ id: utility.id, via: 'prose', evidence: hit[0] });
  }

  return found;
}

/**
 * The needs a card serves, in the vocabulary's own order.
 *
 * Empty is the common case and means nothing: most cards are just their effect.
 * An empty list is never evidence that a card is useless, only that nothing in
 * this vocabulary claims it.
 */
export function cardUtilities(card: UtilityCard): UtilityId[] {
  return utilityEvidence(card).map((e) => e.id);
}
