/**
 * Builds the committed catalog the site ships.
 *
 * Offline only. The site never runs this; it reads the JSON this writes. See
 * CLAUDE.md — there is no backend, so every fact the advisor uses has to be
 * baked into the artifact at build time.
 *
 * The join is built *outward from the card pool*, not by filtering Spell.dbc
 * down. `SkillCard.dbc` names 3,092 slottable spells against Spell.dbc's
 * 208,727 rows; the rest are internal, NPC, and test entries no player can
 * hold, and letting them near the catalog is how an advisor ends up
 * recommending a spell that does not exist.
 *
 *   pnpm catalog:build [--client <dir>] [--content <dir>] [--out <file>]
 */

import { readFileSync, writeFileSync, statSync } from 'node:fs';
import { basename } from 'node:path';
import { parseDbc, type DbcTable } from './dbc/reader.ts';
import {
  ADVANCEMENT_TYPE_PATH,
  CHARACTER_ADVANCEMENT,
  ITEM_CLASS_ARMOR,
  ITEM_CLASS_WEAPON,
  ITEM_SUB_CLASS,
  SHAPESHIFT_AURA,
  SKILL_CARD,
  SKILL_LINE,
  SKILL_LINE_ABILITY,
  SPELL,
  SPELL_SHAPESHIFT_FORM,
  SPELL_TAGS,
  SPELL_TAG_TYPES,
  STANCES_ARE_PERMISSIVE,
  TWO_HANDED,
  assertFieldCount,
} from './dbc/layout.ts';

const DEFAULT_CLIENT = 'client';
const DEFAULT_CONTENT = '/mnt/c/Games/ascension-live/Data/Content';
const DEFAULT_OUT = 'data/catalog.json';

// --------------------------------------------------------------------------
// Output shape
// --------------------------------------------------------------------------

/**
 * Where a card's class attribution came from. Recorded per card rather than
 * assumed, because the three sources cover different slices of the pool and a
 * recommendation that leans on a class needs to know how firm that class is.
 */
export type ClassSource = 'advancement' | 'skill-line' | 'none';

/**
 * An item the card cannot be used without.
 *
 * `subclasses` is an any-of list, and an empty one means any item of the class
 * — 99 cards gate on "a weapon" without naming which kind. That distinction has
 * to survive into the catalog: an empty list read as "no requirement" would let
 * the advisor hand a weapon ability to a build that equips none.
 */
export interface EquipRequirement {
  readonly itemClass: 'weapon' | 'armor';
  readonly subclasses: readonly string[];
  /**
   * Every named subclass is two-handed, so the card rules out dual wielding.
   * False when the list is empty — "any weapon" includes one-handers.
   */
  readonly twoHandedOnly: boolean;
}

export interface CatalogCard {
  readonly spell: number;
  readonly name: string;
  readonly rank: string | null;
  readonly description: string;
  /**
   * Shapeshift forms the card cannot be used outside of; any one satisfies it.
   * Empty for all but 157 cards.
   */
  readonly requiresForms: readonly string[];
  /** The form this card puts the character into, which is how the above is met. */
  readonly grantsForm: string | null;
  readonly requiresEquip: EquipRequirement | null;
  /**
   * The card whose modifiers this one shares, from Ascension's own
   * `@ext:This uses X modifiers.:ext@` marker. Two cards naming the same parent
   * are variants of one spell — a school reskin or a straight substitute — and a
   * loadout wants one of them, not several.
   */
  readonly sharesModifiersWith: string | null;
  /** DEFAULT is an ability card, TALENT a talent card. */
  readonly families: readonly string[];
  readonly grades: readonly string[];
  readonly rarities: readonly string[];
  readonly class: string | null;
  readonly tab: string | null;
  readonly classSource: ClassSource;
  readonly requiredLevel: number | null;
  /** Quality under Wildcard's own roll table, which differs from the normal one. */
  readonly quality: string | null;
  /** Qualified tag labels, e.g. `Crowd Control: Silence`. */
  readonly tags: readonly string[];
}

/**
 * One of the five Paths — a stat specialisation, not a card.
 *
 * Kept beside the cards rather than among them: a Path is never slotted, never
 * granted, never owned, and putting it in `cards` would put it in retrieval's
 * index and in the four groups the player actually picks. It is chosen once,
 * outside the loadout entirely, and can be swapped at any time for nothing.
 */
export interface CatalogPath {
  readonly spell: number;
  readonly name: string;
  readonly description: string;
  readonly icon: string | null;
}

export interface CatalogFile {
  readonly capturedAt: string;
  readonly sourceModifiedAt: string;
  readonly counts: Readonly<Record<string, number>>;
  readonly cards: readonly CatalogCard[];
  readonly paths: readonly CatalogPath[];
}

// --------------------------------------------------------------------------
// Loading
// --------------------------------------------------------------------------

function loadDbc(path: string, expectedFields: number, fromRecordSize = false): DbcTable {
  const buf = readFileSync(path);
  const table = parseDbc(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), {
    fieldCountFromRecordSize: fromRecordSize,
  });
  assertFieldCount(table.fieldCount, expectedFields, basename(path));
  return table;
}

/** Shape of the rows we read out of `CharacterAdvancementData.json`. */
interface AdvancementRow {
  readonly Name?: string;
  readonly Class?: string;
  readonly Tab?: string;
  readonly Type?: string;
  readonly RequiredLevel?: number;
  readonly Spells?: number[];
  readonly Quality_Random?: string;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const existing = map.get(key);
  if (existing) existing.push(value);
  else map.set(key, [value]);
}

// --------------------------------------------------------------------------
// Build
// --------------------------------------------------------------------------

/**
 * Splits `SKILL_CARD_TALENT_GOLDEN` into family and grade.
 *
 * The empty token is `DEFAULT_NORMAL`; it is stored as string offset 0 rather
 * than spelled out. That was confirmed independently of the naming convention:
 * its 1,490 records pair exactly with `SKILL_CARD_DEFAULT_GOLDEN`, and a card
 * the player holds (Void Multi-shot) reports NORMAL+GOLDEN with NORMAL coming
 * from the empty string.
 */
export function parseFamilyGrade(token: string): { family: string; grade: string } {
  if (token === '') return { family: 'DEFAULT', grade: 'NORMAL' };
  const parts = token.split('_');
  return { family: parts[2] ?? token, grade: parts[3] ?? 'NORMAL' };
}

/** Strips the `SKILL_CARD_` prefix from a rarity token. */
export function parseRarity(token: string): string {
  return token.startsWith('SKILL_CARD_') ? token.slice('SKILL_CARD_'.length) : token;
}

/**
 * Families whose rarity counts.
 *
 * Mirrors `isSlottable` in `src/domain/cards.ts`, restated rather than imported
 * because families are plain strings on this side of the extraction -- the tool
 * reports what the DBC says, and the domain decides what the union may contain.
 *
 * Rarity is read only from these records. `LUCKY` copies carry their own rarity
 * and it is not the same one: aggregating all three families gave nine spells
 * two tiers each (Cyclone as both EPIC and LEGENDARY, Shadowform as both RARE
 * and LEGENDARY), every one of them a DEFAULT/LUCKY pair. Since LUCKY is not
 * slottable, that second tier describes a card the player cannot slot, and
 * letting it through makes rarity ambiguous for exactly the cards a
 * rarity-aware ranking would move most.
 */
const RARITY_FAMILIES = new Set(['DEFAULT', 'TALENT']);

/**
 * Ascension's own marker for "this spell is driven by another spell's stats".
 *
 * Authored by the server rather than inferred by us, which is what makes it
 * trustworthy: 390 cards carry it, and it is the only structured evidence in the
 * client that Arcane Bullet is an Aimed Shot substitute, or that Storm Maul and
 * Dusk Maul are two school reskins of Maul.
 */
const EXT_BLOCK = /@ext:([^]*?):ext@/g;
const USES_MODIFIERS = /\buses\s+(.+?)\s+modifiers?\b/i;

/**
 * Pulls the raw "uses X modifiers" phrase out of a description.
 *
 * The sentence is not always the whole `@ext` block and not always first --
 * Holy Supernova leads with "These effects cause no threat." and Slice and Ice
 * trails with an equipment note -- so this scans inside each block rather than
 * anchoring to its edges. The phrase it returns is not yet a card name:
 * Ascension writes "This heal uses Penance heal modifiers", where the parent is
 * Penance. `resolveSharedModifiers` does that half.
 */
export function parseSharedModifiers(description: string): string | null {
  for (const block of description.matchAll(EXT_BLOCK)) {
    const phrase = USES_MODIFIERS.exec(block[1] ?? '')?.[1]?.trim();
    if (phrase) return phrase;
  }
  return null;
}

/**
 * Resolves a marker phrase to a card that exists, or to nothing.
 *
 * Trailing qualifiers ("Penance heal") are dropped a word at a time until the
 * remainder names a real card. Returning null rather than the raw phrase is the
 * point: the value is used as a redundancy key, and a key naming a card that is
 * not in the pool would quietly group nothing while looking like it worked.
 */
export function resolveSharedModifiers(
  phrase: string,
  names: ReadonlyMap<string, string>,
  selfName = '',
): string | null {
  // The marker drops the qualifier the card name keeps: Fire Swipe (Cat) says
  // it uses "Swipe" modifiers, and the pool holds Swipe (Cat) and Swipe (Bear)
  // but no bare Swipe. Carrying the card's own qualifier across resolves the
  // Cat variants to the Cat parent and the Bear ones to the Bear parent, which
  // matters because the two are gated on different forms.
  const qualifier = /\s(\([^)]+\))$/.exec(selfName)?.[1] ?? '';
  const words = phrase.split(/\s+/);
  for (let n = words.length; n > 0; n--) {
    const stem = words.slice(0, n).join(' ');
    const qualified = qualifier && names.get(`${stem} ${qualifier}`.toLowerCase());
    if (qualified) return qualified;
    const bare = names.get(stem.toLowerCase());
    if (bare) return bare;
  }
  return null;
}

/** Bit *n* of a stance mask is form *n + 1*. */
function formIds(low: number, high: number): number[] {
  const out: number[] = [];
  for (let b = 0; b < 32; b++) if (low & (1 << b)) out.push(b + 1);
  for (let b = 0; b < 32; b++) if (high & (1 << b)) out.push(b + 33);
  return out;
}

function subClassBits(mask: number): number[] {
  // A mask of all ones is the same statement as an empty one -- any subclass.
  if (mask === 0 || mask === 0xffffffff) return [];
  const out: number[] = [];
  for (let b = 0; b < 32; b++) if (mask & (1 << b)) out.push(b);
  return out;
}

export function buildCatalog(clientDir: string, contentDir: string): CatalogFile {
  const spellPath = `${clientDir}/patch-T/DBFilesClient/Spell.dbc`;
  const spell = loadDbc(spellPath, SPELL.fieldCount);
  const skillCard = loadDbc(
    `${clientDir}/patch-M/DBFilesClient/SkillCard.dbc`,
    SKILL_CARD.fieldCount,
  );
  const sla = loadDbc(
    `${clientDir}/patch-M/DBFilesClient/SkillLineAbility.dbc`,
    SKILL_LINE_ABILITY.fieldCount,
  );
  const skillLine = loadDbc(
    `${clientDir}/patch-M/DBFilesClient/SkillLine.dbc`,
    SKILL_LINE.fieldCount,
  );
  const spellTags = loadDbc(
    `${clientDir}/patch-S/DBFilesClient/SpellTags.dbc`,
    SPELL_TAGS.fieldCount,
  );
  const tagTypes = loadDbc(
    `${clientDir}/patch-S/DBFilesClient/SpellTagTypes.dbc`,
    SPELL_TAG_TYPES.fieldCount,
  );
  const advancementDbc = loadDbc(
    `${clientDir}/patch-M/DBFilesClient/CharacterAdvancement.dbc`,
    CHARACTER_ADVANCEMENT.fieldCount,
    true,
  );
  const shapeshift = loadDbc(
    `${clientDir}/patch-S/DBFilesClient/SpellShapeshiftForm.dbc`,
    SPELL_SHAPESHIFT_FORM.fieldCount,
  );
  const itemSubClass = loadDbc(
    `${clientDir}/patch-M/DBFilesClient/ItemSubClass.dbc`,
    ITEM_SUB_CLASS.fieldCount,
  );

  // --- the Paths, which are not cards --------------------------------------
  // Selected by advancement type rather than by name, so a renamed or added
  // Path still comes through. `isStringStart` guards the type read: small ints
  // in this table resolve to mid-string fragments, and a fragment that happened
  // to read "None" would silently admit a row that is not a Path.
  const pathRows = [...advancementDbc.records()].filter((r) => {
    const offset = advancementDbc.getUint(r, CHARACTER_ADVANCEMENT.type);
    return (
      advancementDbc.isStringStart(offset) &&
      advancementDbc.readStringAt(offset) === ADVANCEMENT_TYPE_PATH
    );
  });
  if (pathRows.length === 0) {
    throw new Error(
      `CharacterAdvancement.dbc yielded no rows of type "${ADVANCEMENT_TYPE_PATH}". Either the ` +
        `layout has shifted or Ascension renamed the type; do not ship a catalog with no Paths.`,
    );
  }
  const pathIds = new Map<number, string | null>();
  for (const r of pathRows) {
    pathIds.set(
      advancementDbc.getUint(r, CHARACTER_ADVANCEMENT.spell),
      advancementDbc.getString(r, CHARACTER_ADVANCEMENT.icon) || null,
    );
  }

  // --- the card pool defines the universe ---------------------------------
  interface PoolEntry {
    families: Set<string>;
    grades: Set<string>;
    rarities: Set<string>;
  }
  const pool = new Map<number, PoolEntry>();
  for (const r of skillCard.records()) {
    const id = skillCard.getUint(r, SKILL_CARD.spell);
    const { family, grade } = parseFamilyGrade(
      skillCard.getString(r, SKILL_CARD.familyGrade) ?? '',
    );
    let entry = pool.get(id);
    if (!entry)
      pool.set(id, (entry = { families: new Set(), grades: new Set(), rarities: new Set() }));
    entry.families.add(family);
    entry.grades.add(grade);
    if (RARITY_FAMILIES.has(family)) {
      entry.rarities.add(parseRarity(skillCard.getString(r, SKILL_CARD.rarity) ?? ''));
    }
  }
  if (pool.size === 0) throw new Error('SkillCard.dbc yielded no spells; the layout is wrong');

  // --- names and text ------------------------------------------------------
  const names = new Map<number, string>();
  const ranks = new Map<number, string>();
  const descriptions = new Map<number, string>();
  /** Form ids a card requires; empty when its mask is permissive or absent. */
  const requiredFormIds = new Map<number, number[]>();
  /** Form id a card puts the character into. */
  const grantedFormId = new Map<number, number>();
  const equipGates = new Map<number, { itemClass: number; subclasses: number[] }>();
  const paths: CatalogPath[] = [];
  for (const r of spell.records()) {
    const id = spell.getUint(r, SPELL.id);
    if (pathIds.has(id)) {
      const name = spell.getString(r, SPELL.name) ?? '';
      // The description carries the stat grants; the tooltip carries the same
      // ground covered as general stat advice. Prefer the description and fall
      // back, because a Path with no text is a Path the advisor cannot justify.
      const text =
        spell.getString(r, SPELL.description) || spell.getString(r, SPELL.tooltip) || '';
      if (!name || !text) {
        throw new Error(
          `Path spell ${String(id)} has no ${name ? 'description' : 'name'} in Spell.dbc; ` +
            `CharacterAdvancement.dbc and Spell.dbc disagree about what exists.`,
        );
      }
      paths.push({ spell: id, name, description: text, icon: pathIds.get(id) ?? null });
    }
    if (!pool.has(id)) continue; // only the pool matters
    names.set(id, spell.getString(r, SPELL.name) ?? '');
    ranks.set(id, spell.getString(r, SPELL.rank) ?? '');
    descriptions.set(id, spell.getString(r, SPELL.description) ?? '');

    // The stance mask is only a requirement when the permissive bit is clear.
    // Read unconditionally and it says Fireball needs Metamorphosis.
    const permissive = (spell.getUint(r, SPELL.attributesEx2) & STANCES_ARE_PERMISSIVE) !== 0;
    if (!permissive) {
      const forms = formIds(
        spell.getUint(r, SPELL.stances),
        spell.getUint(r, SPELL.stancesHigh),
      );
      if (forms.length > 0) requiredFormIds.set(id, forms);
    }

    for (let e = 0; e < SPELL.effectAura.length; e++) {
      if (spell.getInt(r, SPELL.effectAura[e]!) === SHAPESHIFT_AURA) {
        grantedFormId.set(id, spell.getInt(r, SPELL.effectMiscValue[e]!));
        break;
      }
    }

    const itemClass = spell.getInt(r, SPELL.equippedItemClass);
    if (itemClass === ITEM_CLASS_WEAPON || itemClass === ITEM_CLASS_ARMOR) {
      equipGates.set(id, {
        itemClass,
        subclasses: subClassBits(spell.getUint(r, SPELL.equippedItemSubClassMask)),
      });
    }
  }
  if (paths.length !== pathIds.size) {
    throw new Error(
      `${String(pathIds.size)} Paths in CharacterAdvancement.dbc but ${String(paths.length)} ` +
        `resolved against Spell.dbc; the two files came from different client versions.`,
    );
  }

  // Case-insensitive index of every name in the pool, for resolving the
  // modifier markers. Safe as a plain map because a name identifies exactly one
  // card *within the pool*, even though Spell.dbc as a whole reuses names.
  const poolNames = new Map<string, string>();
  for (const n of names.values()) if (n) poolNames.set(n.toLowerCase(), n);

  // --- variant families ----------------------------------------------------
  // Resolved here rather than per card because the fallback below needs to see
  // the whole pool at once.
  const modifierParent = new Map<number, string>();
  const orphaned = new Map<string, number[]>();
  let markers = 0;
  for (const [id, description] of descriptions) {
    const phrase = parseSharedModifiers(description);
    if (phrase === null) continue;
    markers++;
    const self = names.get(id) ?? '';
    const parent = resolveSharedModifiers(phrase, poolNames, self);
    // A card naming itself is describing its own scaling, not a variant.
    if (parent === self) continue;
    if (parent !== null) {
      modifierParent.set(id, parent);
      continue;
    }
    // The parent is real but not slottable, which still leaves its variants
    // redundant with *each other*: there is no bear Swipe in the pool, yet Fire
    // Swipe (Bear) and Frost Swipe (Bear) are the same spell in two schools. The
    // qualifier is part of the key so the Bear group does not swallow the Cat
    // one — those are gated on different forms and are not interchangeable.
    const qualifier = /\s(\([^)]+\))$/.exec(self)?.[1] ?? '';
    push(orphaned, `${phrase.toLowerCase()}${qualifier.toLowerCase()}`, id);
  }
  for (const ids of orphaned.values()) {
    // A lone orphan has nothing to be redundant with, so it keeps no parent.
    if (ids.length < 2) continue;
    // The head is arbitrary but stable — the group only needs a shared key, and
    // it must name a card that exists so the prompt can print it.
    const sorted = [...ids].sort((a, b) =>
      (names.get(a) ?? '').localeCompare(names.get(b) ?? ''),
    );
    const head = names.get(sorted[0]!)!;
    for (const id of sorted.slice(1)) modifierParent.set(id, head);
  }

  // --- form labels ---------------------------------------------------------
  // Requirement matching is by form *id*; these labels exist so the prompt and
  // the UI can name a form. Ascension leaves form 1's name blank and form 1 is
  // Cat Form, so a blank falls back to the card that grants it -- the lowest
  // spell id among them, since three cards (Cat, Serpent and Worgen Form) all
  // put the character into that one form and any of them satisfies the gate.
  const formLabel = new Map<number, string>();
  for (const r of shapeshift.records()) {
    const name = shapeshift.getString(r, SPELL_SHAPESHIFT_FORM.name) ?? '';
    if (name) formLabel.set(shapeshift.getUint(r, SPELL_SHAPESHIFT_FORM.id), name);
  }
  for (const [id, form] of [...grantedFormId].sort((a, b) => a[0] - b[0])) {
    if (!formLabel.has(form)) formLabel.set(form, names.get(id) ?? `Form ${String(form)}`);
  }

  // --- item subclass labels ------------------------------------------------
  const subClassLabel = new Map<string, string>();
  const twoHanded = new Set<string>();
  for (const r of itemSubClass.records()) {
    const key = `${String(itemSubClass.getInt(r, ITEM_SUB_CLASS.itemClass))}/${String(
      itemSubClass.getInt(r, ITEM_SUB_CLASS.subClass),
    )}`;
    const label =
      itemSubClass.getString(r, ITEM_SUB_CLASS.name) ||
      itemSubClass.getString(r, ITEM_SUB_CLASS.shortName) ||
      '';
    if (label) subClassLabel.set(key, label);
    if (itemSubClass.getInt(r, ITEM_SUB_CLASS.handedness) === TWO_HANDED) twoHanded.add(key);
  }

  // --- class/tab, source 1: CharacterAdvancementData.json -------------------
  const advancement: AdvancementRow[] = JSON.parse(
    readFileSync(`${contentDir}/CharacterAdvancementData.json`, 'utf8'),
  );
  const bySpell = new Map<number, AdvancementRow[]>();
  for (const row of advancement) {
    for (const s of row.Spells ?? []) if (pool.has(s)) push(bySpell, s, row);
  }

  // --- class, source 2: SkillLineAbility -> SkillLine name ------------------
  const lineName = new Map<number, string>();
  for (const r of skillLine.records()) {
    lineName.set(
      skillLine.getUint(r, SKILL_LINE.id),
      skillLine.getString(r, SKILL_LINE.name) ?? '',
    );
  }
  const linesOfSpell = new Map<number, Set<string>>();
  for (const r of sla.records()) {
    const s = sla.getUint(r, SKILL_LINE_ABILITY.spell);
    if (!pool.has(s)) continue;
    const name = lineName.get(sla.getUint(r, SKILL_LINE_ABILITY.skillLine));
    if (!name) continue;
    const set = linesOfSpell.get(s) ?? linesOfSpell.set(s, new Set()).get(s)!;
    set.add(name);
  }

  // --- tags ----------------------------------------------------------------
  const tagLabel = new Map<number, string>();
  for (const r of tagTypes.records()) {
    const label = tagTypes.getString(r, SPELL_TAG_TYPES.qualifiedName);
    if (label) tagLabel.set(tagTypes.getUint(r, SPELL_TAG_TYPES.id), label);
  }
  const tagsOfSpell = new Map<number, Set<string>>();
  for (const r of spellTags.records()) {
    const s = spellTags.getUint(r, SPELL_TAGS.spell);
    if (!pool.has(s)) continue;
    const label = tagLabel.get(spellTags.getUint(r, SPELL_TAGS.tag));
    if (!label) continue;
    const set = tagsOfSpell.get(s) ?? tagsOfSpell.set(s, new Set()).get(s)!;
    set.add(label);
  }

  // --- assemble ------------------------------------------------------------
  const counts: Record<string, number> = {
    cards: 0,
    paths: paths.length,
    missingName: 0,
    classFromAdvancement: 0,
    classFromSkillLine: 0,
    classUnknown: 0,
    tagged: 0,
    formGated: 0,
    formGranting: 0,
    equipGated: 0,
    twoHandedOnly: 0,
    sharingModifiers: markers,
    inVariantFamily: 0,
  };
  const cards: CatalogCard[] = [];

  for (const [id, entry] of [...pool].sort((a, b) => a[0] - b[0])) {
    const name = names.get(id);
    // A card pointing at a spell that is not in Spell.dbc means the two files
    // disagree about what exists; that is a data-integrity failure, not a row
    // to quietly drop.
    if (name === undefined) {
      counts.missingName!++;
      continue;
    }

    const rows = bySpell.get(id) ?? [];
    const primary = rows.find((r) => r.Class) ?? rows[0];
    const lines = [...(linesOfSpell.get(id) ?? [])];

    let cls: string | null = null;
    let tab: string | null = null;
    let classSource: ClassSource = 'none';
    if (primary?.Class) {
      cls = primary.Class;
      tab = primary.Tab ?? null;
      classSource = 'advancement';
      counts.classFromAdvancement!++;
    } else if (lines.length === 1) {
      // Only trust the skill line when it is unambiguous. A spell on several
      // lines tells us nothing about which class would hold the card.
      cls = lines[0]!;
      classSource = 'skill-line';
      counts.classFromSkillLine!++;
    } else {
      counts.classUnknown!++;
    }

    const tags = [...(tagsOfSpell.get(id) ?? [])].sort();
    if (tags.length > 0) counts.tagged!++;

    const requiresForms = (requiredFormIds.get(id) ?? []).map(
      (f) => formLabel.get(f) ?? `Form ${String(f)}`,
    );
    if (requiresForms.length > 0) counts.formGated!++;

    const grantedForm = grantedFormId.get(id);
    const grantsForm = grantedForm === undefined ? null : (formLabel.get(grantedForm) ?? null);
    if (grantsForm) counts.formGranting!++;

    const gate = equipGates.get(id);
    let requiresEquip: EquipRequirement | null = null;
    if (gate) {
      const keys = gate.subclasses.map((b) => `${String(gate.itemClass)}/${String(b)}`);
      requiresEquip = {
        itemClass: gate.itemClass === ITEM_CLASS_WEAPON ? 'weapon' : 'armor',
        subclasses: keys.map((k) => subClassLabel.get(k) ?? k),
        twoHandedOnly: keys.length > 0 && keys.every((k) => twoHanded.has(k)),
      };
      counts.equipGated!++;
      if (requiresEquip.twoHandedOnly) counts.twoHandedOnly!++;
    }

    const sharesModifiersWith = modifierParent.get(id) ?? null;
    if (sharesModifiersWith) counts.inVariantFamily!++;

    cards.push({
      spell: id,
      name,
      rank: ranks.get(id) || null,
      description: descriptions.get(id) ?? '',
      requiresForms,
      grantsForm,
      requiresEquip,
      sharesModifiersWith,
      families: [...entry.families].sort(),
      grades: [...entry.grades].sort(),
      rarities: [...entry.rarities].sort(),
      class: cls,
      tab,
      classSource,
      requiredLevel: primary?.RequiredLevel ?? null,
      quality: primary?.Quality_Random ?? null,
      tags,
    });
    counts.cards!++;
  }

  // A pool with no form-gated and no weapon-gated cards means one of the two
  // masks stopped decoding -- most likely a patch shifted Spell.dbc. Silence
  // there would drop every prerequisite at once and look like clean data.
  if (counts.formGated! === 0 || counts.equipGated! === 0) {
    throw new Error(
      `no ${counts.formGated! === 0 ? 'form' : 'equipment'}-gated cards found. The Spell.dbc ` +
        `requirement columns no longer decode; re-derive them before shipping a catalog that ` +
        `silently claims every card is usable by every build.`,
    );
  }

  if (counts.missingName! > 0) {
    throw new Error(
      `${counts.missingName} card spells have no Spell.dbc row. SkillCard.dbc and ` +
        `Spell.dbc came from different client versions, or a layout is wrong.`,
    );
  }

  return {
    capturedAt: new Date().toISOString(),
    sourceModifiedAt: statSync(spellPath).mtime.toISOString(),
    counts,
    cards,
    paths,
  };
}

// --------------------------------------------------------------------------
// CLI
// --------------------------------------------------------------------------

function arg(flag: string, fallback: string): string {
  const i = process.argv.indexOf(flag);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1]! : fallback;
}

function main(): void {
  const clientDir = arg('--client', DEFAULT_CLIENT);
  const contentDir = arg('--content', DEFAULT_CONTENT);
  const out = arg('--out', DEFAULT_OUT);

  const catalog = buildCatalog(clientDir, contentDir);
  writeFileSync(out, JSON.stringify(catalog, null, 0));

  const { counts } = catalog;
  console.log(`wrote ${out}`);
  console.log(`  cards:                 ${counts.cards}`);
  console.log(`  paths:                 ${counts.paths} (${catalog.paths.map((p) => p.name).join(', ')})`);
  console.log(`  class via advancement: ${counts.classFromAdvancement}`);
  console.log(`  class via skill line:  ${counts.classFromSkillLine}`);
  console.log(`  class unknown:         ${counts.classUnknown}`);
  console.log(`  carrying tags:         ${counts.tagged}`);
  console.log(`  form-gated:            ${counts.formGated}`);
  console.log(`  granting a form:       ${counts.formGranting}`);
  console.log(`  equipment-gated:       ${counts.equipGated} (${counts.twoHandedOnly} two-handed only)`);
  console.log(
    `  modifier markers:      ${counts.sharingModifiers} (${counts.inVariantFamily} placed in a variant family)`,
  );
  console.log(`  client Spell.dbc:      ${catalog.sourceModifiedAt}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
