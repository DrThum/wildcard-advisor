/**
 * One-off, offline export of every card spell (ability or talent) with its id
 * and raw tooltip. Not part of the site build and never imported by src/ -- it
 * exists so the raw spell text can be handed to something outside this project.
 *
 * Reads the committed catalog (data/catalog.json), so it needs no client files
 * or network access. Run with:
 *
 *   pnpm spells:export            # writes data/spell-export.json
 *   pnpm spells:export out.json   # writes to a chosen path
 *
 * The tooltip is the client's raw text, placeholders (${...}, $s1, @ext:...)
 * left untouched -- "raw" is the point, so no formatting or resolution is done.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const CATALOG = resolve(import.meta.dirname, '..', 'data', 'catalog.json');
const DEFAULT_OUT = resolve(import.meta.dirname, '..', 'data', 'spell-export.json');

interface CatalogCard {
  spell: number;
  name: string;
  rank: string | null;
  description: string | null;
  families: string[];
  rarities: string[];
}

type SpellType = 'ability' | 'talent';

interface ExportedSpell {
  id: number;
  type: SpellType;
  name: string;
  rank: string | null;
  // Pack scarcity (COMMON..LEGENDARY), single-valued for every slottable card.
  // This is `rarities`, NOT the `quality` advancement-roll axis they get confused
  // with -- see CLAUDE.md. null only if the catalog carries no rarity for it.
  rarity: string | null;
  tooltip: string | null;
}

function typeOf(card: CatalogCard): SpellType | null {
  // A card is an ability (DEFAULT) or a talent (TALENT); the 31 LUCKY-only
  // cards are not slottable and belong to neither, so they are dropped.
  if (card.families.includes('DEFAULT')) return 'ability';
  if (card.families.includes('TALENT')) return 'talent';
  return null;
}

function main(): void {
  const outPath = process.argv[2] ? resolve(process.argv[2]) : DEFAULT_OUT;
  const catalog = JSON.parse(readFileSync(CATALOG, 'utf8')) as { cards: CatalogCard[] };

  const spells: ExportedSpell[] = [];
  let skipped = 0;
  for (const card of catalog.cards) {
    const type = typeOf(card);
    if (type === null) {
      skipped++;
      continue;
    }
    spells.push({
      id: card.spell,
      type,
      name: card.name,
      rank: card.rank ?? null,
      rarity: card.rarities[0] ?? null,
      tooltip: card.description ?? null,
    });
  }

  spells.sort((a, b) => a.id - b.id);

  const abilities = spells.filter((s) => s.type === 'ability').length;
  const output = {
    exportedAt: new Date().toISOString(),
    source: 'data/catalog.json',
    counts: { total: spells.length, abilities, talents: spells.length - abilities },
    spells,
  };

  writeFileSync(outPath, JSON.stringify(output, null, 2) + '\n');
  console.log(
    `Exported ${spells.length} spells (${abilities} abilities, ${spells.length - abilities} talents) to ${outPath}` +
      (skipped ? `; skipped ${skipped} non-slottable LUCKY-only cards` : ''),
  );
}

main();
