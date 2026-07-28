import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { requestJson } from './http.ts';
import { cacheDir, type Session } from './auth.ts';
import { translateArea, translateType } from './translations.ts';
import type { AreaOcorrencia, Taxonomy, TipoOcorrencia, TipoResolved } from './types.ts';

/**
 * The taxonomy changes about as often as municipal departments reorganise.
 * Refetching costs ~750 KB (the areas payload inlines base64 PNG icons), so
 * it is cached to disk and only refreshed on demand or after this long.
 */
const MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;

function taxonomyPath(): string {
  return join(cacheDir(), 'taxonomy.json');
}

/**
 * `/areas-ocorrencia` returns 711 KB because every area carries a base64 PNG
 * in `binario`. We want the few KB of actual taxonomy, so the icon fields are
 * dropped before anything is cached or returned.
 */
const ICON_FIELDS = ['binario', 'filename', 'content_type'] as const;

function stripIcons(row: Record<string, unknown>): AreaOcorrencia {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if ((ICON_FIELDS as readonly string[]).includes(k)) continue;
    out[k] = v;
  }
  return out as unknown as AreaOcorrencia;
}

/**
 * A stable, typeable handle for an occurrence type.
 *
 * "Sacos ou outros lixos abandonados" -> "sacos-ou-outros-lixos-abandonados".
 * Diacritics are folded so `--type sacos-ou-outros-lixos-abandonados` works
 * from a keyboard without a Portuguese layout.
 */
export function slugify(text: string): string {
  return text
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** Fetch the full taxonomy: 12 areas, then the types within each. */
export async function fetchTaxonomy(session: Session): Promise<Taxonomy> {
  const rawAreas = await requestJson<Record<string, unknown>[]>(
    session.jar,
    '/areas-ocorrencia',
    { query: { sort: 'descricao' } },
  );
  const areas = rawAreas.map(stripIcons);

  const tipos: TipoResolved[] = [];
  const seen = new Set<string>();

  // Sequential on purpose: this is a municipal service, not a load-test
  // target, and the whole taxonomy is fetched at most once a month.
  for (const area of areas) {
    const rows = await requestJson<TipoOcorrencia[]>(
      session.jar,
      `/areas-ocorrencia/${area.id}/tipos-ocorrencia`,
      { query: { sort: 'descricao' } },
    );
    for (const t of rows) {
      // Descriptions are not globally unique across areas; disambiguate the
      // few collisions by suffixing the area slug rather than silently
      // resolving --type to whichever one happened to load first.
      let slug = slugify(t.descricao);
      if (seen.has(slug)) slug = `${slug}--${slugify(area.descricao)}`;
      seen.add(slug);
      tipos.push({ ...t, area: t.area ?? area.descricao, slug });
    }
  }

  return { fetchedAt: new Date().toISOString(), areas, tipos };
}

/**
 * Attach English glosses. Done on read rather than baked into the cache, so
 * editing data/translations.json takes effect without refetching the portal.
 */
function withTranslations(tax: Taxonomy): Taxonomy {
  return {
    ...tax,
    tipos: tax.tipos.map((t) => {
      const en = translateType(t.id);
      const areaEn = translateArea(t.area_ocorrencia_id);
      return { ...t, ...(en ? { en } : {}), ...(areaEn ? { areaEn } : {}) };
    }),
  };
}

async function readCache(): Promise<Taxonomy | null> {
  try {
    const raw = await readFile(taxonomyPath(), 'utf8');
    const parsed = JSON.parse(raw) as Taxonomy;
    if (!parsed.tipos?.length) return null;
    return withTranslations(parsed);
  } catch {
    return null;
  }
}

async function writeCache(tax: Taxonomy): Promise<void> {
  const path = taxonomyPath();
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, JSON.stringify(tax, null, 2));
}

export interface TaxonomyOptions {
  /** Ignore the cache and refetch. */
  refresh?: boolean;
}

export async function getTaxonomy(
  session: Session,
  opts: TaxonomyOptions = {},
): Promise<Taxonomy> {
  if (!opts.refresh) {
    const cached = await readCache();
    if (cached && Date.now() - new Date(cached.fetchedAt).getTime() < MAX_AGE_MS) {
      return cached;
    }
  }
  const fresh = await fetchTaxonomy(session);
  await writeCache(fresh);
  return withTranslations(fresh);
}

/** Cached taxonomy without a session, for offline commands. Null if uncached. */
export async function getCachedTaxonomy(): Promise<Taxonomy | null> {
  return readCache();
}

export interface TypeSearchOptions {
  area?: string;
  search?: string;
}

export function searchTypes(tax: Taxonomy, opts: TypeSearchOptions = {}): TipoResolved[] {
  let rows = tax.tipos;
  if (opts.area) {
    const needle = slugify(opts.area);
    rows = rows.filter(
      (t) => slugify(t.area).includes(needle) || slugify(t.areaEn ?? '').includes(needle),
    );
  }
  if (opts.search) {
    // Match Portuguese and English alike, so `--search pothole` works as well
    // as `--search buraco` for someone who does not read Portuguese.
    const needle = slugify(opts.search);
    rows = rows.filter(
      (t) =>
        t.slug.includes(needle) ||
        slugify(t.descricao).includes(needle) ||
        slugify(t.en ?? '').includes(needle),
    );
  }
  return rows;
}

/**
 * Resolve `--type` to a single occurrence type.
 *
 * Accepts a numeric id, an exact slug, or a unique substring. An ambiguous
 * substring is an error listing the candidates — never a silent pick, because
 * the wrong type routes the report to the wrong municipal department.
 */
export function resolveType(tax: Taxonomy, query: string): TipoResolved {
  const q = query.trim();

  if (/^\d+$/.test(q)) {
    const byId = tax.tipos.find((t) => t.id === Number(q));
    if (byId) return byId;
    throw new Error(
      `No occurrence type with id ${q}. Run \`nmr types --search <term>\` to find one.`,
    );
  }

  const slug = slugify(q);
  const exact = tax.tipos.find((t) => t.slug === slug);
  if (exact) return exact;

  // Also match the English gloss, so --type pothole resolves for someone who
  // does not read Portuguese. Ambiguity is still an error, not a guess.
  const partial = tax.tipos.filter(
    (t) =>
      t.slug.includes(slug) ||
      slugify(t.descricao).includes(slug) ||
      slugify(t.en ?? '').includes(slug),
  );
  if (partial.length === 1) return partial[0]!;
  if (partial.length === 0) {
    throw new Error(
      `No occurrence type matching "${query}". Run \`nmr types --search <term>\` to browse ` +
        `the ${tax.tipos.length} available types (search works in English too).`,
    );
  }
  const list = partial
    .slice(0, 10)
    .map((t) => `  ${t.id}  ${t.slug}${t.en ? `\n        ${t.en}` : ''}`)
    .join('\n');
  const more = partial.length > 10 ? `\n  ...and ${partial.length - 10} more` : '';
  throw new Error(
    `"${query}" matches ${partial.length} occurrence types. Be more specific, or pass the id:\n${list}${more}`,
  );
}
