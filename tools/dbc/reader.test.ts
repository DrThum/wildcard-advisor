import { describe, expect, it } from 'vitest';
import { DbcFormatError, parseDbc } from './reader.ts';

/** Builds a minimal but structurally valid WDBC file. */
function buildDbc(options: {
  records: number[][];
  strings: string[];
  magic?: string;
  recordSizeOverride?: number;
  truncate?: number;
}): ArrayBuffer {
  const { records, strings } = options;
  const fieldCount = records[0]?.length ?? 0;
  const recordSize = options.recordSizeOverride ?? fieldCount * 4;

  const encoder = new TextEncoder();
  const stringBytes: number[] = [0]; // offset 0 is the empty string
  for (const s of strings) {
    stringBytes.push(...encoder.encode(s), 0);
  }

  const total = 20 + records.length * fieldCount * 4 + stringBytes.length;
  const buf = new ArrayBuffer(total);
  const view = new DataView(buf);
  const bytes = new Uint8Array(buf);

  const magic = options.magic ?? 'WDBC';
  for (let i = 0; i < 4; i++) bytes[i] = magic.charCodeAt(i);
  view.setUint32(4, records.length, true);
  view.setUint32(8, fieldCount, true);
  view.setUint32(12, recordSize, true);
  view.setUint32(16, stringBytes.length, true);

  let offset = 20;
  for (const record of records) {
    for (const field of record) {
      view.setUint32(offset, field >>> 0, true);
      offset += 4;
    }
  }
  bytes.set(stringBytes, offset);

  return options.truncate === undefined ? buf : buf.slice(0, options.truncate);
}

/** Byte offset of the nth string written by buildDbc. */
function stringOffset(strings: string[], index: number): number {
  let offset = 1;
  for (let i = 0; i < index; i++) offset += new TextEncoder().encode(strings[i]!).length + 1;
  return offset;
}

describe('DbcTable', () => {
  const strings = ['Fireball', 'Rank 3'];

  it('reads the header', () => {
    const table = parseDbc(buildDbc({ records: [[1, 2, 3]], strings: [] }));
    expect(table.recordCount).toBe(1);
    expect(table.fieldCount).toBe(3);
    expect(table.header.recordSize).toBe(12);
  });

  it('reads integer fields little-endian', () => {
    const table = parseDbc(buildDbc({ records: [[133, 0, 0xdeadbeef]], strings: [] }));
    expect(table.getUint(0, 0)).toBe(133);
    expect(table.getUint(0, 2)).toBe(0xdeadbeef);
    expect(table.getInt(0, 2)).toBe(0xdeadbeef | 0);
  });

  it('resolves string-block offsets', () => {
    const table = parseDbc(
      buildDbc({
        records: [[1, stringOffset(strings, 0), stringOffset(strings, 1)]],
        strings,
      }),
    );
    expect(table.getString(0, 1)).toBe('Fireball');
    expect(table.getString(0, 2)).toBe('Rank 3');
  });

  it('treats offset 0 as the empty string', () => {
    const table = parseDbc(buildDbc({ records: [[0]], strings }));
    expect(table.getString(0, 0)).toBe('');
  });

  it('returns null for offsets outside the string block', () => {
    const table = parseDbc(buildDbc({ records: [[999999]], strings }));
    expect(table.getString(0, 0)).toBeNull();
  });

  it('distinguishes a string start from an offset into the middle of a string', () => {
    const table = parseDbc(buildDbc({ records: [[0]], strings }));
    const start = stringOffset(strings, 0);
    expect(table.isStringStart(start)).toBe(true);
    // Mid-string offsets still decode to readable text, which is exactly why
    // the boundary check exists rather than a plain printability test.
    expect(table.isStringStart(start + 4)).toBe(false);
    expect(table.readStringAt(start + 4)).toBe('ball');
    expect(table.isStringStart(stringOffset(strings, 1))).toBe(true);
    expect(table.isStringStart(999999)).toBe(false);
  });

  it('reads float fields', () => {
    const bits = new Uint32Array(new Float32Array([1.5]).buffer)[0]!;
    const table = parseDbc(buildDbc({ records: [[bits]], strings: [] }));
    expect(table.getFloat(0, 0)).toBeCloseTo(1.5);
  });

  it('rejects a non-WDBC magic', () => {
    expect(() => parseDbc(buildDbc({ records: [[1]], strings: [], magic: 'WDB2' }))).toThrow(
      DbcFormatError,
    );
  });

  it('rejects a recordSize that disagrees with fieldCount', () => {
    expect(() =>
      parseDbc(buildDbc({ records: [[1, 2]], strings: [], recordSizeOverride: 12 })),
    ).toThrow(/recordSize/);
  });

  it('rejects a truncated file', () => {
    expect(() => parseDbc(buildDbc({ records: [[1, 2]], strings, truncate: 22 }))).toThrow(
      /truncated/,
    );
  });

  it('bounds-checks record and field access', () => {
    const table = parseDbc(buildDbc({ records: [[1, 2]], strings: [] }));
    expect(() => table.getUint(1, 0)).toThrow(RangeError);
    expect(() => table.getUint(0, 2)).toThrow(RangeError);
  });
});

describe('fieldCountFromRecordSize', () => {
  // Ascension's CharacterAdvancement.dbc declares 179 fields against a 692-byte
  // record. The records really are uniform 4-byte fields; only the header's
  // count is wrong, and believing it drifts every offset after the first row.
  it('takes the field count from recordSize when the header disagrees', () => {
    const buf = buildDbc({ records: [[1, 2, 3]], strings: [] });
    new DataView(buf).setUint32(8, 99, true); // a header count that is a lie

    expect(() => parseDbc(buf)).toThrow(DbcFormatError);

    const table = parseDbc(buf, { fieldCountFromRecordSize: true });
    expect(table.fieldCount).toBe(3);
    expect(table.getInt(0, 2)).toBe(3);
  });

  it('still refuses a record size that is not a multiple of 4', () => {
    // The override disbelieves the header's count, not the premise that fields
    // are 4 bytes wide. A table that really packs narrower columns is still
    // unreadable here, and must fail rather than compute plausible nonsense.
    const buf = buildDbc({ records: [[1, 2, 3]], strings: [], recordSizeOverride: 10 });
    expect(() => parseDbc(buf, { fieldCountFromRecordSize: true })).toThrow(DbcFormatError);
  });
});
