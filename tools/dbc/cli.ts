/**
 * Dev-time CLI for inspecting DBC files extracted from the game client.
 *
 * This never runs in the browser. It is how we learn the shape of Ascension's
 * tables so the catalog builder can extract them with confidence.
 *
 *   pnpm dbc:probe <file.dbc>            classify every field
 *   pnpm dbc:dump  <file.dbc> [n]        print the first n records raw
 */

import { readFile } from 'node:fs/promises';
import { parseDbc } from './reader.ts';
import { profileTable } from './probe.ts';

async function load(path: string) {
  const buf = await readFile(path);
  return parseDbc(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
}

async function main(): Promise<void> {
  const [command, path, arg] = process.argv.slice(2);
  if (!command || !path) {
    console.error('usage: tsx tools/dbc/cli.ts <probe|dump> <file.dbc> [count]');
    process.exitCode = 2;
    return;
  }

  const table = await load(path);
  console.error(
    `${path}: ${table.recordCount} records x ${table.fieldCount} fields ` +
      `(${table.header.stringBlockSize} bytes of strings)`,
  );

  if (command === 'probe') {
    for (const p of profileTable(table)) {
      const samples = p.samples
        .map((s) => (typeof s === 'string' ? JSON.stringify(s.slice(0, 40)) : String(s)))
        .join(', ');
      console.log(
        `${String(p.index).padStart(3)}  ${p.kind.padEnd(7)}  ` +
          `distinct=${String(p.distinctValues).padStart(5)}  ` +
          `range=[${p.min}, ${p.max}]  ${samples}`,
      );
    }
    return;
  }

  if (command === 'dump') {
    const count = Math.min(Number(arg ?? 5), table.recordCount);
    for (let r = 0; r < count; r++) {
      console.log(`#${r}: ${Array.from(table.rawRecord(r)).join(' ')}`);
    }
    return;
  }

  console.error(`unknown command: ${command}`);
  process.exitCode = 2;
}

await main();
