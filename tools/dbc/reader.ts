/**
 * Reader for the WDBC container format used by WoW 3.3.5a (WotLK) clients.
 *
 * The container is self-describing: the header states how many records there
 * are, how many 4-byte fields each holds, and how large the trailing string
 * block is. That much we can rely on for any .dbc from a 3.3.5a client,
 * including one Ascension has modified.
 *
 * What the container does NOT tell us is what each field *means*. Field
 * semantics are a per-table convention, and a private server that adds custom
 * spells may also have changed the layout. So this module deliberately stops
 * at typed field access -- deriving the meaning of Spell.dbc's fields is the
 * job of tools/dbc/probe.ts against a real client.
 */

const WDBC_MAGIC = 0x43424457; // 'WDBC' little-endian
const HEADER_SIZE = 20;
const FIELD_SIZE = 4;

export interface DbcHeader {
  readonly recordCount: number;
  readonly fieldCount: number;
  readonly recordSize: number;
  readonly stringBlockSize: number;
}

export class DbcFormatError extends Error {}

export class DbcTable {
  readonly header: DbcHeader;
  readonly #view: DataView;
  readonly #recordsOffset: number;
  readonly #stringsOffset: number;
  readonly #bytes: Uint8Array;

  constructor(buffer: ArrayBuffer) {
    if (buffer.byteLength < HEADER_SIZE) {
      throw new DbcFormatError(`file too small to be a DBC (${buffer.byteLength} bytes)`);
    }
    const view = new DataView(buffer);
    const magic = view.getUint32(0, true);
    if (magic !== WDBC_MAGIC) {
      throw new DbcFormatError(
        `bad magic 0x${magic.toString(16)}; expected WDBC. ` +
          `WDB2/WDB5 files come from clients newer than 3.3.5a and are not supported.`,
      );
    }

    const header: DbcHeader = {
      recordCount: view.getUint32(4, true),
      fieldCount: view.getUint32(8, true),
      recordSize: view.getUint32(12, true),
      stringBlockSize: view.getUint32(16, true),
    };

    // A record is a flat array of 4-byte fields, so these must agree. When they
    // don't, the file is either corrupt or not the layout we think it is, and
    // every offset computed below would be silently wrong.
    if (header.recordSize !== header.fieldCount * FIELD_SIZE) {
      throw new DbcFormatError(
        `recordSize ${header.recordSize} != fieldCount ${header.fieldCount} * 4; ` +
          `this table does not use uniform 4-byte fields`,
      );
    }

    const recordsOffset = HEADER_SIZE;
    const stringsOffset = recordsOffset + header.recordCount * header.recordSize;
    const expected = stringsOffset + header.stringBlockSize;
    if (buffer.byteLength < expected) {
      throw new DbcFormatError(
        `truncated: header implies ${expected} bytes, file has ${buffer.byteLength}`,
      );
    }

    this.header = header;
    this.#view = view;
    this.#bytes = new Uint8Array(buffer);
    this.#recordsOffset = recordsOffset;
    this.#stringsOffset = stringsOffset;
  }

  get recordCount(): number {
    return this.header.recordCount;
  }

  get fieldCount(): number {
    return this.header.fieldCount;
  }

  #fieldOffset(record: number, field: number): number {
    if (record < 0 || record >= this.header.recordCount) {
      throw new RangeError(`record ${record} out of range (0..${this.header.recordCount - 1})`);
    }
    if (field < 0 || field >= this.header.fieldCount) {
      throw new RangeError(`field ${field} out of range (0..${this.header.fieldCount - 1})`);
    }
    return this.#recordsOffset + record * this.header.recordSize + field * FIELD_SIZE;
  }

  getInt(record: number, field: number): number {
    return this.#view.getInt32(this.#fieldOffset(record, field), true);
  }

  getUint(record: number, field: number): number {
    return this.#view.getUint32(this.#fieldOffset(record, field), true);
  }

  getFloat(record: number, field: number): number {
    return this.#view.getFloat32(this.#fieldOffset(record, field), true);
  }

  /**
   * Reads a field as an offset into the string block. Offset 0 is the
   * conventional empty string. Returns null when the offset does not point at
   * a plausible string, which is the main signal that a field you assumed was
   * a string actually is not.
   */
  getString(record: number, field: number): string | null {
    const offset = this.getUint(record, field);
    return this.readStringAt(offset);
  }

  /**
   * True when `offset` points at the beginning of a string rather than into
   * the middle of one. With a multi-megabyte string block almost any small
   * integer resolves to *some* readable text, so "does this look like a
   * string?" is nearly useless on its own; "is this a string boundary?" is
   * the test that actually discriminates.
   */
  isStringStart(offset: number): boolean {
    if (offset === 0) return true;
    if (offset >= this.header.stringBlockSize) return false;
    return this.#bytes[this.#stringsOffset + offset - 1] === 0;
  }

  readStringAt(offset: number): string | null {
    if (offset === 0) return '';
    if (offset >= this.header.stringBlockSize) return null;
    const start = this.#stringsOffset + offset;
    let end = start;
    const limit = this.#stringsOffset + this.header.stringBlockSize;
    while (end < limit && this.#bytes[end] !== 0) end++;
    if (end >= limit) return null;
    return new TextDecoder('utf-8').decode(this.#bytes.subarray(start, end));
  }

  /** Raw 4-byte fields of one record, useful for probing an unknown layout. */
  rawRecord(record: number): Uint32Array {
    const out = new Uint32Array(this.header.fieldCount);
    for (let f = 0; f < this.header.fieldCount; f++) out[f] = this.getUint(record, f);
    return out;
  }

  *records(): Generator<number> {
    for (let r = 0; r < this.header.recordCount; r++) yield r;
  }
}

export function parseDbc(buffer: ArrayBuffer): DbcTable {
  return new DbcTable(buffer);
}
