/**
 * Shapes for the `gopiv2/naminharuav2` API.
 *
 * Everything here is transcribed from a real captured session, not from
 * documentation — there is none. Fields marked VERIFIED appeared in a
 * submission that returned 201. Treat the rest as best-effort.
 */

/** WGS84, the coordinate system a phone or a map URL gives you. */
export interface LatLng {
  lat: number;
  lng: number;
}

/** EPSG:3763 (ETRS89 / Portugal TM06), what the portal speaks internally. */
export interface PtTm06 {
  x: number;
  y: number;
}

export interface Utilizador {
  type: string;
  code: number;
  contacto: string;
  email: string;
  nome: string;
}

export interface AreaOcorrencia {
  id: number;
  descricao: string;
  url?: string;
}

export interface TipoOcorrencia {
  id: number;
  area_ocorrencia_id: number;
  area: string;
  descricao: string;
}

/** A type plus the slug we resolve `--type` against. */
export interface TipoResolved extends TipoOcorrencia {
  slug: string;
  /** Hand-written English gloss. Absent if untranslated. See core/translations.ts. */
  en?: string;
  /** Hand-written English gloss of the parent area. */
  areaEn?: string;
}

export interface Taxonomy {
  fetchedAt: string;
  areas: AreaOcorrencia[];
  tipos: TipoResolved[];
}

/**
 * One address candidate from `getGeoAttributes` → `morada[]`.
 *
 * The server returns two different shapes depending on what the point hits,
 * distinguished by `idtipo` (the same codes the address search filters on
 * with `tipo:2,3,1005,8`):
 *
 * - `idtipo: "2"` — a BUILDING. Carries `morada` ("Rua X, 210") and `cod_sig`.
 *   This is the shape the verified submission used.
 * - `idtipo: "8"` — a STREET, returned when the point falls on the roadway or
 *   pavement rather than on a building footprint. Carries `designacao` (the
 *   street name, no house number) and `cod_via` instead. No `morada`, no
 *   `cod_sig`.
 *
 * Every field is therefore optional; use `moradaLabel` rather than reaching
 * for `.morada` directly.
 */
export interface Morada {
  idtipo?: string;
  /** Building match: full address including house number. */
  morada?: string;
  /** Building match: SIG identifier. */
  cod_sig?: string;
  /** Street match: street name, no house number. */
  designacao?: string | null;
  /** Street match: street identifier. */
  cod_via?: string;
  objectid?: number;
  freguesia?: string;
  codlocal_todos?: string | null;
  nprincip?: string | null;
}

/** True when the point resolved to a street rather than a building footprint. */
export function isStreetMatch(m: Morada): boolean {
  return m.idtipo === '8' || (m.cod_via !== undefined && m.morada === undefined);
}

/** The human-readable address, whichever shape came back. Null if neither. */
export function moradaLabel(m: Morada): string | null {
  return m.morada ?? m.designacao ?? null;
}

/**
 * `getGeoAttributes` response.
 *
 * `morada` and `nearBy` are arrays — the api-reference.json in this repo
 * originally flattened both to single objects, which is wrong.
 */
export interface GeoAttributes {
  morada: Morada[];
  freguesia: string;
  freguesia_nome: string;
  PFM: string;
  UIT: string;
  EVENE: string;
  COD_LOCAL: string;
  nearBy: RawNearBy[];
}

/**
 * As the server sends it, carrying fields that identify whoever filed each
 * nearby occurrence. None of them are needed for anything this client does.
 *
 * This type exists only so the stripping function has something to accept;
 * never return it, log it, or cache it. See `stripNearBy`.
 */
export interface RawNearBy {
  id: number;
  numero: string;
  requerente?: string;
  email?: string;
  local: string | null;
  referencia: string | null;
  descricao: string | null;
  tipo: string;
  tipo_id: number;
  criador_id?: number;
  geo_x: number;
  geo_y: number;
  area: string;
  area_oco_id: number;
  freg_descricao: string;
  state: string;
  naminharua_estado: string;
  [key: string]: unknown;
}

/** What callers actually get: the useful duplicate-detection fields, no PII. */
export interface NearByOccurrence {
  id: number;
  numero: string;
  descricao: string | null;
  referencia: string | null;
  tipo: string;
  tipo_id: number;
  area: string;
  area_oco_id: number;
  freguesia: string;
  estado: string;
  x: number;
  y: number;
  lat: number;
  lng: number;
  /** Metres from the query point. */
  distance: number;
}

/** The `geo` block of a submission. Field order matches the verified capture. */
export interface SubmitGeo {
  freguesia_id: number;
  pfm: string;
  uit: string;
  estruturante: string;
  /** Sent EMPTY. The real value goes in `cod_sig_original`. VERIFIED quirk. */
  cod_sig: string;
  /** Sent EMPTY. The real value goes in `idtipo_original`. VERIFIED quirk. */
  id_tipo: string;
  morada: string;
  /** House number split off the end of `morada`, leading space included. */
  n_pol: string;
  lon: number;
  lat: number;
  X: number;
  Y: number;
  freguesia_nome: string;
  cod_sig_original: string;
  idtipo_original: string;
  cod_local: string;
}

export interface SubmitObj {
  tipo_ocorrencia_id: number;
  descricao: string;
  referencia: string;
  geo: SubmitGeo;
}

export interface SubmitResult {
  id: number;
  numero: string;
}

export interface MyOccurrence {
  id: number;
  numero: string;
  descricao: string | null;
  tipo: string;
  estado?: string;
  naminharua_estado?: string;
  [key: string]: unknown;
}

/** Thrown for any non-2xx from the portal, with the body attached. */
export class NmrError extends Error {
  readonly status: number;
  readonly body: string;
  readonly url: string;

  constructor(message: string, status: number, body: string, url: string) {
    super(message);
    this.name = 'NmrError';
    this.status = status;
    this.body = body;
    this.url = url;
  }
}

/** Thrown when the session is missing or expired — callers should re-login. */
export class NmrAuthError extends NmrError {
  constructor(message: string, status: number, body: string, url: string) {
    super(message, status, body, url);
    this.name = 'NmrAuthError';
  }
}
