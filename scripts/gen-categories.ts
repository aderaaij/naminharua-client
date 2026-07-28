#!/usr/bin/env node
/**
 * Regenerate docs/CATEGORIES.md from the occurrence taxonomy.
 *
 * Reads the disk cache by default. Pass --refresh to fetch from the portal
 * first (needs credentials in .env).
 *
 *   npm run docs:categories
 *   npm run docs:categories -- --refresh
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { getCachedTaxonomy, getTaxonomy } from '../src/core/taxonomy.ts';
import { getSession } from '../src/core/auth.ts';
import {
  findMissingTranslations,
  findStaleTranslations,
  translateArea,
} from '../src/core/translations.ts';
import type { Taxonomy } from '../src/core/types.ts';

const OUT = 'docs/CATEGORIES.md';

/** Table cells must not contain unescaped pipes or newlines. */
function cell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ').trim();
}

/**
 * GitHub's heading-anchor algorithm: lowercase, drop punctuation, spaces to
 * hyphens. Accented letters survive — so this must match Unicode letters, not
 * just a-z, or "Árvores e Espaços Verdes" links to nothing.
 */
function anchor(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-');
}

function render(tax: Taxonomy): string {
  const areas = [...tax.areas].sort((a, b) => a.descricao.localeCompare(b.descricao, 'pt'));
  const typesFor = (areaId: number) =>
    tax.tipos
      .filter((t) => t.area_ocorrencia_id === areaId)
      .sort((a, b) => a.descricao.localeCompare(b.descricao, 'pt'));

  const lines: string[] = [];

  lines.push(
    '# Occurrence categories',
    '',
    'Every category and subcategory you can file a report under, as exposed by the',
    "portal's own API. Lisbon City Council organises reports into **areas**",
    '(categories), each containing **occurrence types** (subcategories). The type is',
    'what actually routes your report to a department, so it is the one that matters.',
    '',
    `**${tax.tipos.length} types across ${areas.length} areas.**`,
    '',
    'Pass either the numeric id or the slug to `--type`:',
    '',
    '```sh',
    'nmr report --type 262 --at 38.70757,-9.13640 --desc "..."',
    'nmr report --type sacos-ou-outros-lixos-abandonados --at 38.70757,-9.13640 --desc "..."',
    'nmr types --search ecoponto        # find one without reading this file',
    '```',
    '',
    "Portuguese is the council's own wording, reproduced verbatim — it is what the",
    'portal stores and what a council worker reads. English is a hand-written gloss',
    'for orientation only, maintained in `data/translations.json`.',
    '',
    '`--search` and `--type` match English as well as Portuguese, so',
    '`nmr types --search pothole` works without knowing the word "buraco".',
    '',
    '## Areas',
    '',
    '| # | Area | English | Types |',
    '|---:|---|---|---:|',
  );

  for (const a of areas) {
    lines.push(
      `| ${a.id} | [${cell(a.descricao)}](#${anchor(a.descricao)}) | ${cell(translateArea(a.id) ?? '—')} | ${typesFor(a.id).length} |`,
    );
  }

  for (const a of areas) {
    const rows = typesFor(a.id);
    const areaEn = translateArea(a.id);
    lines.push(
      '',
      `## ${a.descricao}`,
      '',
      areaEn ? `*${areaEn}*` : '',
      '',
      `Area id \`${a.id}\` · ${rows.length} type(s)`,
      '',
    );
    lines.push('| id | Subcategory (PT) | English | `--type` slug |', '|---:|---|---|---|');
    for (const t of rows) {
      lines.push(
        `| ${t.id} | ${cell(t.descricao)} | ${cell(t.en ?? '—')} | \`${t.slug}\` |`,
      );
    }
  }

  // Subcategories whose wording is reused across areas. These are the ones
  // worth checking twice: the same words route to different departments.
  const collisions = tax.tipos
    .filter((t) => t.slug.includes('--'))
    .map((dupe) => {
      const base = dupe.slug.split('--')[0]!;
      return { dupe, first: tax.tipos.find((t) => t.slug === base) };
    })
    .filter((c): c is { dupe: typeof c.dupe; first: NonNullable<typeof c.first> } => !!c.first);

  if (collisions.length > 0) {
    lines.push(
      '',
      '## Wording reused across areas',
      '',
      `${collisions.length} subcategories share their exact wording with a subcategory in`,
      'another area, and route to a different department. The slug of the second is',
      'suffixed with its area so `--type` can never resolve one to the other silently;',
      'passing the bare shared wording to `--type` is an error listing both.',
      '',
      '| Subcategory | Area | id | `--type` slug |',
      '|---|---|---:|---|',
    );
    for (const { dupe, first } of collisions) {
      lines.push(
        `| ${cell(first.descricao)} | ${cell(first.area)} | ${first.id} | \`${first.slug}\` |`,
        `| ↳ same wording | ${cell(dupe.area)} | ${dupe.id} | \`${dupe.slug}\` |`,
      );
    }
  }

  lines.push(
    '',
    '---',
    '',
    `Generated from the portal taxonomy fetched ${tax.fetchedAt}.`,
    'Regenerate with `npm run docs:categories -- --refresh`.',
    '',
  );

  return lines.join('\n');
}

const refresh = process.argv.includes('--refresh');

let tax: Taxonomy | null;
if (refresh) {
  tax = await getTaxonomy(await getSession(), { refresh: true });
} else {
  tax = await getCachedTaxonomy();
  if (!tax) {
    process.stderr.write(
      'No cached taxonomy. Run `npm run docs:categories -- --refresh` to fetch it ' +
        '(needs NMR_USERNAME/NMR_PASSWORD in .env).\n',
    );
    process.exit(1);
  }
}

await mkdir('docs', { recursive: true });
await writeFile(OUT, render(tax));
process.stderr.write(`Wrote ${OUT} — ${tax.tipos.length} types across ${tax.areas.length} areas.\n`);

// Translations are hand-written against a snapshot of the council's wording.
// Report drift loudly: a stale English gloss is worse than a missing one,
// because it reads as authoritative while describing something else.
const stale = findStaleTranslations(tax);
const missing = findMissingTranslations(tax);

if (stale.length > 0) {
  process.stderr.write(
    `\n${stale.length} translation(s) are STALE — the Portuguese was reworded since ` +
      `they were written. Review data/translations.json:\n`,
  );
  for (const s of stale) {
    process.stderr.write(
      `  ${s.kind} ${s.id}\n` +
        `    translated from: ${s.translatedFrom}\n` +
        `    now reads:       ${s.nowReads}\n` +
        `    english:         ${s.en}\n`,
    );
  }
}

if (missing.areas.length > 0 || missing.types.length > 0) {
  process.stderr.write(
    `\nUntranslated: ${missing.areas.length} area(s) ${JSON.stringify(missing.areas)}, ` +
      `${missing.types.length} type(s) ${JSON.stringify(missing.types)}\n`,
  );
}

if (stale.length === 0 && missing.areas.length === 0 && missing.types.length === 0) {
  process.stderr.write('All areas and types translated, no drift.\n');
}
