import { readFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { request, requestJson } from './http.ts';
import type { Session } from './auth.ts';
import { resolveLocation } from './geo.ts';
import { resolveType, getTaxonomy } from './taxonomy.ts';
import {
  type LatLng,
  type MyOccurrence,
  type NearByOccurrence,
  type SubmitObj,
  type SubmitResult,
  type TipoResolved,
  NmrError,
} from './types.ts';

const MIME_BY_EXT: Record<string, string> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.heic': 'image/heic',
};

/**
 * Only JPEG is proven — it is what the captured 201 submission sent. The rest
 * are plausible but unverified, so the client sends them and says so rather
 * than pretending to know.
 *
 * HEIC is the one to watch: it is the iPhone default, but the portal's own
 * uploader receives whatever the browser transcodes, so the backend has
 * probably never seen a real HEIC. Even if it stores one, council staff may
 * not be able to open it — which wastes a work order rather than failing
 * loudly.
 */
const VERIFIED_CONTENT_TYPES = new Set(['image/jpeg']);
const RISKY_EXTENSIONS = new Set(['.heic']);

export interface Photo {
  filename: string;
  contentType: string;
  bytes: Uint8Array;
  /** False when this format has never been confirmed against the portal. */
  verified: boolean;
  /** Set when the format is known to be a poor bet. Callers should surface it. */
  warning?: string;
}

export async function loadPhoto(path: string): Promise<Photo> {
  const bytes = await readFile(path);
  const ext = extname(path).toLowerCase();
  const contentType = MIME_BY_EXT[ext];
  if (!contentType) {
    throw new Error(
      `Cannot attach "${basename(path)}": unrecognised image extension "${ext || '(none)'}". ` +
        `Known extensions are ${Object.keys(MIME_BY_EXT).join(', ')} — of these only ` +
        `.jpg/.jpeg is confirmed to work with the portal.`,
    );
  }

  const verified = VERIFIED_CONTENT_TYPES.has(contentType);
  const warning = RISKY_EXTENSIONS.has(ext)
    ? `${basename(path)} is HEIC. The portal has only ever been observed accepting JPEG, ` +
      `and council staff may not be able to open a HEIC even if it uploads. ` +
      `Convert it first:  sips -s format jpeg "${path}" --out "${path.replace(/\.[^.]+$/, '.jpg')}"`
    : !verified
      ? `${basename(path)} is ${contentType}; only JPEG is confirmed against the portal. ` +
        `It will probably work, but JPEG is the safe choice for a report that matters.`
      : undefined;

  return {
    filename: basename(path),
    contentType,
    bytes,
    verified,
    ...(warning ? { warning } : {}),
  };
}

export interface ReportInput {
  type: string;
  at: LatLng;
  descricao: string;
  referencia?: string;
  photos?: Photo[];
}

export interface PreparedReport {
  obj: SubmitObj;
  tipo: TipoResolved;
  photos: Photo[];
  nearBy: NearByOccurrence[];
  /** Nearby reports of the same type within 50 m — likely duplicates. */
  possibleDuplicates: NearByOccurrence[];
  /** Anything the caller should see before confirming. */
  warnings: string[];
}

const DUPLICATE_RADIUS_M = 50;

/**
 * The portal's own textarea is `maxlength="2048"` but its placeholder says
 * "máximo(2000 caracteres)". Enforce the lower number — being truncated
 * server-side would silently drop the end of a report.
 */
const MAX_DESCRICAO = 2000;

/**
 * Resolve everything a submission needs without sending it.
 *
 * Separated from `submitReport` so both `--dry-run` and the MCP confirmation
 * step can show the caller exactly what would be filed. Nothing here creates
 * a work order.
 */
export async function prepareReport(
  session: Session,
  input: ReportInput,
): Promise<PreparedReport> {
  const descricao = input.descricao.trim();
  if (descricao.length === 0) {
    throw new Error('The description is empty. Describe what is wrong so the council can act on it.');
  }
  if (descricao.length > MAX_DESCRICAO) {
    throw new Error(
      `Description is ${descricao.length} characters; the portal accepts at most ` +
        `${MAX_DESCRICAO}. Trim it by ${descricao.length - MAX_DESCRICAO} characters — ` +
        `the portal would otherwise truncate it without saying so.`,
    );
  }

  const tax = await getTaxonomy(session);
  const tipo = resolveType(tax, input.type);

  const located = await resolveLocation(session, input.at, tipo.id);

  const obj: SubmitObj = {
    tipo_ocorrencia_id: tipo.id,
    descricao,
    referencia: input.referencia ?? '',
    geo: located.geo,
  };

  const possibleDuplicates = located.nearBy.filter(
    (n) =>
      n.tipo_id === tipo.id &&
      n.distance <= DUPLICATE_RADIUS_M &&
      !/resolvid/i.test(n.estado),
  );

  const photos = input.photos ?? [];
  const warnings = [
    ...(located.warning ? [located.warning] : []),
    ...photos.flatMap((p) => (p.warning ? [p.warning] : [])),
  ];

  return { obj, tipo, photos, nearBy: located.nearBy, possibleDuplicates, warnings };
}

/**
 * `POST /ocorrencias` — files the report. This creates a real work order for
 * a real council worker. Callers must have confirmed with the user first.
 *
 * The multipart body is built with the platform FormData, which serialises to
 * the same bytes the browser sent: the `obj` part carries no Content-Type
 * header, the value is raw UTF-8 (the addresses are full of diacritics), and
 * each photo goes in a `files` part with its filename and type.
 *
 * The portal also POSTs to /ficheiro-temp before submitting, but the returned
 * id is never referenced in the submission and the file bytes are re-sent
 * here, so that call is skipped. See `uploadTempFile` if it turns out to be
 * load-bearing after all.
 */
export async function submitReport(
  session: Session,
  prepared: PreparedReport,
): Promise<SubmitResult> {
  const form = new FormData();
  form.append('obj', JSON.stringify(prepared.obj));
  for (const photo of prepared.photos) {
    form.append(
      'files',
      new File([photo.bytes], photo.filename, { type: photo.contentType }),
    );
  }

  const result = await requestJson<SubmitResult>(session.jar, '/ocorrencias', {
    method: 'POST',
    body: form,
    headers: { Origin: 'https://naminharualx.cm-lisboa.pt' },
  });

  if (typeof result?.id !== 'number' || typeof result?.numero !== 'string') {
    throw new NmrError(
      `Submission returned an unexpected shape: ${JSON.stringify(result)}. ` +
        `The report may or may not have been filed — check \`nmr status\`.`,
      201,
      JSON.stringify(result),
      '/ocorrencias',
    );
  }
  return result;
}

/**
 * `POST /ficheiro-temp`. The portal calls this to drive its own preview
 * thumbnail; the submission does not reference the returned id. Kept for
 * completeness and unused by the normal path.
 */
export async function uploadTempFile(session: Session, photo: Photo): Promise<number> {
  const form = new FormData();
  form.append(
    'ocoNewTmpFile',
    new File([photo.bytes], photo.filename, { type: photo.contentType }),
  );
  const res = await request(session.jar, '/ficheiro-temp', {
    method: 'POST',
    body: form,
    headers: { Origin: 'https://naminharualx.cm-lisboa.pt' },
  });
  const text = (await res.text()).trim();
  const id = Number(text);
  if (!Number.isFinite(id)) {
    throw new NmrError(
      `/ficheiro-temp returned "${text}" instead of a numeric id.`,
      res.status,
      text,
      '/ficheiro-temp',
    );
  }
  return id;
}

export interface MyOccurrenceQuery {
  page?: number;
  pageSize?: number;
  fulltext?: string;
}

/**
 * `GET /ocorrencias/my` — note the missing trailing slash. The portal's own
 * frontend requests `/my/?page=1` and gets a 404 for it.
 */
export async function listMyOccurrences(
  session: Session,
  query: MyOccurrenceQuery = {},
): Promise<MyOccurrence[]> {
  return requestJson<MyOccurrence[]>(session.jar, '/ocorrencias/my', {
    query: {
      page: query.page ?? 1,
      pageSize: query.pageSize ?? 16,
      ...(query.fulltext ? { fulltext: query.fulltext } : {}),
    },
  });
}

/** Find one of my occurrences by its OCO/nnnnn/yyyy number. */
export async function getOccurrenceStatus(
  session: Session,
  numero: string,
): Promise<MyOccurrence | null> {
  const wanted = numero.trim().toUpperCase();

  for (let page = 1; page <= 20; page++) {
    const rows = await listMyOccurrences(session, { page, pageSize: 50 });
    if (rows.length === 0) return null;
    const hit = rows.find((r) => r.numero?.toUpperCase() === wanted);
    if (hit) return hit;
  }
  return null;
}
