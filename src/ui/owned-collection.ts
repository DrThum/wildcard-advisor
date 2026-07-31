/**
 * The player's collection: parsed from the in-game addon's clipboard export,
 * stored in the browser, and read back to overlay ownership on a loadout.
 *
 * Mirrors `saved-advice.ts` -- versioned key, a structural guard on the restore,
 * nothing leaving the browser -- with one deliberate difference. A malformed
 * *paste* throws rather than being swallowed. A saved loadout that fails to
 * restore costs at worst another model call; a collection that parses to a thin
 * set would silently tell the player they own almost nothing and send them
 * hunting golden copies they already have. So the paste fails loudly, and only a
 * corrupt *stored* blob (which the player cannot see or act on) is dropped to
 * null the way a bad saved loadout is.
 *
 * Ownership is per-account and must never travel: it is stored here and read at
 * render time, and it is deliberately absent from the share link, which stays
 * portable between players.
 */

const STORAGE_KEY = 'wildcard-advisor.collection.v1';

/**
 * One collected card. `spellId` is the catalog `spell` key exactly, and grade
 * comes from which list the entry sits in, so `cardId` and `rank` are carried
 * through unread -- `rank` only so a later "owned at rank N" feature has it.
 */
export interface CollectedCard {
  readonly cardId: number;
  readonly spellId: number;
  readonly rank: number;
}

export interface ParsedCollection {
  readonly abilityNormal: readonly CollectedCard[];
  readonly abilityGolden: readonly CollectedCard[];
  readonly talentNormal: readonly CollectedCard[];
  readonly talentGolden: readonly CollectedCard[];
}

export interface StoredCollection {
  readonly collection: ParsedCollection;
  /** ISO timestamp of the import, for "imported N ago". */
  readonly importedAt: string;
}

const LISTS = ['abilityNormal', 'abilityGolden', 'talentNormal', 'talentGolden'] as const;

/**
 * Parses a pasted export, throwing a displayable message on anything wrong.
 *
 * Strict on purpose (see the module note): a paste that is not the four-list
 * shape, or that carries an entry without a numeric `spellId`, is refused rather
 * than read as a smaller collection than the player actually has.
 */
export function parseCollection(text: string): ParsedCollection {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('That is not the collection export — it is not valid JSON.');
  }

  if (!isRecord(raw)) {
    return fail('That is not the collection export — expected an object with four card lists.');
  }

  const collection: Record<string, CollectedCard[]> = {};
  for (const list of LISTS) {
    const value = raw[list];
    if (!Array.isArray(value)) {
      return fail(`That export is missing its "${list}" list, so it could not be read.`);
    }
    collection[list] = value.map((entry, i) => readEntry(entry, list, i));
  }

  return collection as unknown as ParsedCollection;
}

function readEntry(value: unknown, list: string, index: number): CollectedCard {
  if (!isRecord(value) || typeof value.spellId !== 'number' || !Number.isInteger(value.spellId)) {
    return fail(`An entry in "${list}" (#${String(index + 1)}) has no usable spell id.`);
  }
  return {
    cardId: typeof value.cardId === 'number' ? value.cardId : 0,
    spellId: value.spellId,
    rank: typeof value.rank === 'number' ? value.rank : 0,
  };
}

export function saveCollection(collection: ParsedCollection): StoredCollection {
  const stored: StoredCollection = { collection, importedAt: new Date().toISOString() };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Storage disabled or full. The in-memory value the caller already holds is
    // enough for this session; only persistence across reloads is lost.
  }
  return stored;
}

/**
 * Restores the stored collection, or null if there is none or it is unreadable.
 *
 * Unlike `parseCollection`, a broken *stored* value returns null rather than
 * throwing: it was written by this app, the player cannot correct it, and the
 * right recovery is to fall back to aspirational-only mode, not to error.
 */
export function loadCollection(): StoredCollection | null {
  let rawText: string | null;
  try {
    rawText = localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
  if (!rawText) return null;

  try {
    const value: unknown = JSON.parse(rawText);
    if (!isRecord(value) || typeof value.importedAt !== 'string') return null;
    const collection = value.collection;
    if (!isRecord(collection)) return null;
    for (const list of LISTS) {
      if (!Array.isArray(collection[list])) return null;
    }
    return value as unknown as StoredCollection;
  } catch {
    return null;
  }
}

export function clearCollection(): void {
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // If we cannot clear it we also could not have written it.
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(message: string): never {
  throw new Error(message);
}
