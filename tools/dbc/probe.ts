/**
 * Infers what each field of an unknown DBC table plausibly holds.
 *
 * We do not assume the published 3.3.5a Spell.dbc layout. Ascension ships
 * custom spells and may have altered the table, so the layout has to be
 * established against the client actually being played. This classifier gives
 * you enough of a read to map fields by eye: string fields announce themselves
 * clearly (valid, mostly-printable string-block offsets across every record),
 * and float vs int is separable because WoW's floats live in a narrow
 * magnitude band while its ints are small or flag-shaped.
 */

import type { DbcTable } from './reader.ts';

export type FieldKind = 'empty' | 'string' | 'float' | 'int' | 'flags' | 'mixed';

export interface FieldProfile {
  readonly index: number;
  readonly kind: FieldKind;
  /** Fraction of records where a string-block lookup succeeded. */
  readonly stringHitRate: number;
  readonly distinctValues: number;
  readonly min: number;
  readonly max: number;
  readonly samples: readonly (string | number)[];
}

const SAMPLE_LIMIT = 5;

function looksPrintable(s: string): boolean {
  if (s.length === 0) return false;
  let printable = 0;
  for (const ch of s) {
    const c = ch.codePointAt(0)!;
    if (c === 9 || c === 10 || c === 13 || (c >= 32 && c !== 127)) printable++;
  }
  return printable / s.length > 0.9;
}

function looksLikeFloat(bits: number): boolean {
  const f = new Float32Array(new Uint32Array([bits]).buffer)[0]!;
  if (!Number.isFinite(f) || f === 0) return false;
  const mag = Math.abs(f);
  // Game data floats cluster in a human-scale band. Ints reinterpreted as
  // floats overwhelmingly land far outside it (denormals or ~1e18+).
  return mag >= 1e-3 && mag <= 1e6;
}

export function profileField(table: DbcTable, field: number, sampleSize = 512): FieldProfile {
  const step = Math.max(1, Math.floor(table.recordCount / sampleSize));
  const values = new Set<number>();
  const stringSamples: string[] = [];
  let stringHits = 0;
  let checked = 0;
  let floatish = 0;
  let nonZero = 0;
  let min = Number.POSITIVE_INFINITY;
  let max = Number.NEGATIVE_INFINITY;
  let allPowerOfTwoish = true;

  for (let r = 0; r < table.recordCount; r += step) {
    const raw = table.getUint(r, field);
    const signed = table.getInt(r, field);
    checked++;
    values.add(raw);
    if (signed < min) min = signed;
    if (signed > max) max = signed;
    if (raw !== 0) {
      nonZero++;
      // Requiring a string *boundary* is what makes this discriminating; a
      // bare "resolves to printable text" test matches almost everything when
      // the string block is large.
      if (table.isStringStart(raw)) {
        const s = table.readStringAt(raw);
        if (s !== null && looksPrintable(s)) {
          stringHits++;
          if (stringSamples.length < SAMPLE_LIMIT) stringSamples.push(s);
        }
      }
      if (looksLikeFloat(raw)) floatish++;
      // Flag columns tend to have many bits set across a small value set but
      // individually are not powers of two; we use a looser heuristic below.
      if ((raw & (raw - 1)) !== 0 && raw > 0xffff) allPowerOfTwoish = false;
    }
  }

  const stringHitRate = nonZero === 0 ? 0 : stringHits / nonZero;
  const floatRate = nonZero === 0 ? 0 : floatish / nonZero;

  let kind: FieldKind;
  if (nonZero === 0) {
    kind = 'empty';
  } else if (stringHitRate > 0.9) {
    kind = 'string';
  } else if (floatRate > 0.9) {
    kind = 'float';
  } else if (allPowerOfTwoish && values.size < checked / 4 && max > 0xffff) {
    kind = 'flags';
  } else if (stringHitRate > 0.2 || floatRate > 0.2) {
    kind = 'mixed';
  } else {
    kind = 'int';
  }

  // Show samples that match how the field was classified. Showing the text a
  // non-string field happens to alias to is actively misleading when reading
  // a 234-column probe by eye.
  let samples: (string | number)[];
  if (kind === 'string' || kind === 'mixed') {
    samples = [...stringSamples];
  } else {
    samples = [];
    for (let r = 0; r < table.recordCount && samples.length < SAMPLE_LIMIT; r += step) {
      const v = kind === 'float' ? table.getFloat(r, field) : table.getInt(r, field);
      if (v !== 0) samples.push(v);
    }
  }

  return {
    index: field,
    kind,
    stringHitRate,
    distinctValues: values.size,
    min: min === Number.POSITIVE_INFINITY ? 0 : min,
    max: max === Number.NEGATIVE_INFINITY ? 0 : max,
    samples,
  };
}

export function profileTable(table: DbcTable): FieldProfile[] {
  const out: FieldProfile[] = [];
  for (let f = 0; f < table.fieldCount; f++) out.push(profileField(table, f));
  return out;
}
