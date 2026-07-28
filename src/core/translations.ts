import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Taxonomy } from './types.ts';

/**
 * English translations of the portal's Portuguese taxonomy.
 *
 * The portal has no English at all. These are hand-written, and each entry
 * records the Portuguese it was translated from so that a reworded category
 * can be reported as stale rather than silently keeping a wrong translation.
 *
 * Applied at read time, not baked into the taxonomy cache — editing
 * translations.json takes effect without refetching from the portal.
 */

export interface TranslationEntry {
  pt: string;
  en: string;
}

interface TranslationFile {
  areas: Record<string, TranslationEntry>;
  tipos: Record<string, TranslationEntry>;
}

function dataPath(): string {
  // Resolve relative to this module so it works from src/ and dist/ alike.
  const here = dirname(fileURLToPath(import.meta.url));
  return join(here, '..', '..', 'data', 'translations.json');
}

let cached: TranslationFile | null = null;

function load(): TranslationFile {
  if (cached) return cached;
  try {
    const parsed = JSON.parse(readFileSync(dataPath(), 'utf8')) as TranslationFile;
    cached = { areas: parsed.areas ?? {}, tipos: parsed.tipos ?? {} };
  } catch {
    // Translations are a convenience; their absence must never break reporting.
    cached = { areas: {}, tipos: {} };
  }
  return cached;
}

export function translateArea(id: number): string | undefined {
  return load().areas[String(id)]?.en;
}

export function translateType(id: number): string | undefined {
  return load().tipos[String(id)]?.en;
}

/**
 * The council's data contains stray whitespace — type 205 ships with a
 * trailing space. Compare on normalised text so formatting noise does not
 * masquerade as a rewording.
 */
function normalise(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** A translation whose Portuguese source no longer matches the live taxonomy. */
export interface StaleTranslation {
  kind: 'area' | 'type';
  id: number;
  translatedFrom: string;
  nowReads: string;
  en: string;
}

/**
 * Compare stored source strings against the live taxonomy.
 *
 * A mismatch means the council reworded something and the English may no
 * longer describe it. Surfaced by the docs generator rather than thrown —
 * a stale translation should not stop anyone filing a report.
 */
export function findStaleTranslations(tax: Taxonomy): StaleTranslation[] {
  const t = load();
  const stale: StaleTranslation[] = [];

  for (const area of tax.areas) {
    const entry = t.areas[String(area.id)];
    if (entry && normalise(entry.pt) !== normalise(area.descricao)) {
      stale.push({
        kind: 'area',
        id: area.id,
        translatedFrom: entry.pt,
        nowReads: area.descricao,
        en: entry.en,
      });
    }
  }
  for (const tipo of tax.tipos) {
    const entry = t.tipos[String(tipo.id)];
    if (entry && normalise(entry.pt) !== normalise(tipo.descricao)) {
      stale.push({
        kind: 'type',
        id: tipo.id,
        translatedFrom: entry.pt,
        nowReads: tipo.descricao,
        en: entry.en,
      });
    }
  }
  return stale;
}

/** Ids present in the live taxonomy with no translation entry at all. */
export function findMissingTranslations(tax: Taxonomy): { areas: number[]; types: number[] } {
  const t = load();
  return {
    areas: tax.areas.filter((a) => !t.areas[String(a.id)]).map((a) => a.id),
    types: tax.tipos.filter((x) => !t.tipos[String(x.id)]).map((x) => x.id),
  };
}
