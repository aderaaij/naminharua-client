import proj4 from 'proj4';
import { requestJson } from './http.ts';
import type { Session } from './auth.ts';
import {
  type GeoAttributes,
  type LatLng,
  type Morada,
  type NearByOccurrence,
  type PtTm06,
  type RawNearBy,
  type SubmitGeo,
  isStreetMatch,
  moradaLabel,
  NmrError,
} from './types.ts';

const WGS84 = 'EPSG:4326';
export const PT_TM06 = 'EPSG:3763';

proj4.defs(
  PT_TM06,
  '+proj=tmerc +lat_0=39.6682583333333 +lon_0=-8.13310833333333 ' +
    '+k=1 +x_0=0 +y_0=0 +ellps=GRS80 +towgs84=0,0,0,0,0,0,0 +units=m +no_defs',
);

/**
 * A coordinate pair confirmed against the portal's own ArcGIS GeometryServer,
 * used to prove the local projection still agrees with the server.
 *
 * The point is Praça do Comércio — a public square, chosen so the reference
 * data identifies nothing and nobody. Verified by asking the GeometryServer to
 * project it 3763 -> 4326 with no `transformation` parameter; server and proj4
 * agreed to within a millimetre.
 *
 * NOTE: only the 3763 -> 4326 direction is a valid reference. The portal's
 * forward (4326 -> 3763) call passes `transformation=108153&transformForward=false`,
 * which applies a spurious datum shift and lands ~114 m away from the truth.
 * That asymmetry is why the portal's map picker centres in the wrong place;
 * do NOT reproduce it, and do not "fall back" to proxying that call.
 */
export const PROJECTION_REFERENCE = {
  ptTm06: { x: -87269.1457760187, y: -106176.89242727536 },
  wgs84: { lng: -9.1364, lat: 38.70757 },
  toleranceMetres: 1,
} as const;

/**
 * What the portal's buggy forward call returns for the same point, and the
 * offset it introduces.
 *
 * The shift was measured at two locations several kilometres apart and came
 * out the same to within centimetres, so it is a constant datum offset across
 * the city rather than anything position-dependent.
 */
export const PORTAL_FORWARD_BUG = {
  /** GeometryServer output for PROJECTION_REFERENCE.wgs84 with transformation=108153. */
  ptTm06: { x: -87343.711582961347, y: -106263.59125521514 },
  shift: { dx: -74.57, dy: -86.7 },
  magnitudeMetres: 114.4,
} as const;

let projectionChecked = false;

/**
 * Guard against a proj4 upgrade silently changing our numbers. Runs once.
 * Cheap enough to sit in the hot path, and the failure mode it prevents —
 * filing a report against the wrong address — is expensive.
 */
export function verifyProjection(): void {
  const { ptTm06, wgs84, toleranceMetres } = PROJECTION_REFERENCE;
  const got = toPtTm06Unchecked({ lat: wgs84.lat, lng: wgs84.lng });
  const drift = Math.hypot(got.x - ptTm06.x, got.y - ptTm06.y);
  if (!(drift <= toleranceMetres)) {
    throw new Error(
      `Coordinate projection self-check failed: reference point projected ${drift.toFixed(1)} m ` +
        `off (tolerance ${toleranceMetres} m). Expected (${ptTm06.x}, ${ptTm06.y}), ` +
        `got (${got.x}, ${got.y}). Refusing to submit coordinates that may be wrong.`,
    );
  }
  projectionChecked = true;
}

function toPtTm06Unchecked(p: LatLng): PtTm06 {
  const [x, y] = proj4(WGS84, PT_TM06, [p.lng, p.lat]) as [number, number];
  return { x, y };
}

/** WGS84 -> EPSG:3763. The conversion the portal gets wrong. */
export function toPtTm06(p: LatLng): PtTm06 {
  if (!projectionChecked) verifyProjection();
  return toPtTm06Unchecked(p);
}

/** EPSG:3763 -> WGS84. */
export function toWgs84(p: PtTm06): LatLng {
  const [lng, lat] = proj4(PT_TM06, WGS84, [p.x, p.y]) as [number, number];
  return { lat, lng };
}

/** Rough bounds of the Lisbon municipality in EPSG:3763, for a sanity check. */
const LISBON_BOUNDS = { xmin: -92000, xmax: -80000, ymin: -110000, ymax: -95000 };

export function isInLisbon(p: PtTm06): boolean {
  return (
    p.x >= LISBON_BOUNDS.xmin &&
    p.x <= LISBON_BOUNDS.xmax &&
    p.y >= LISBON_BOUNDS.ymin &&
    p.y <= LISBON_BOUNDS.ymax
  );
}

/**
 * Reduce each nearby occurrence to the fields this client actually needs.
 *
 * The raw entries carry details identifying whoever filed them. Duplicate
 * detection needs none of that — only type, description, status and position —
 * so it is dropped here. This is the one boundary where the raw shape is
 * allowed to exist; nothing downstream should see it, and it must not be
 * logged or cached.
 */
export function stripNearBy(raw: RawNearBy[], from: PtTm06): NearByOccurrence[] {
  return raw
    .map((n) => {
      const { lat, lng } = toWgs84({ x: n.geo_x, y: n.geo_y });
      return {
        id: n.id,
        numero: n.numero,
        descricao: n.descricao ?? null,
        referencia: n.referencia ?? null,
        tipo: n.tipo,
        tipo_id: n.tipo_id,
        area: n.area,
        area_oco_id: n.area_oco_id,
        freguesia: n.freg_descricao,
        estado: n.naminharua_estado ?? n.state,
        x: n.geo_x,
        y: n.geo_y,
        lat,
        lng,
        distance: Math.hypot(n.geo_x - from.x, n.geo_y - from.y),
      };
    })
    .sort((a, b) => a.distance - b.distance);
}

export interface ResolvedLocation {
  point: PtTm06;
  latlng: LatLng;
  morada: Morada;
  geo: SubmitGeo;
  nearBy: NearByOccurrence[];
  /**
   * True when the point hit a street rather than a building. The resulting
   * payload has no house number and carries `cod_via` where a building would
   * carry `cod_sig` — a shape no captured submission has exercised.
   */
  streetMatch: boolean;
  /** Set when the caller should be told something before submitting. */
  warning?: string;
}

/**
 * `GET /ocorrencias/getGeoAttributes` — resolves a point to the municipal
 * attributes a submission needs. Returns PII-stripped nearby occurrences.
 */
export async function getGeoAttributes(
  session: Session,
  point: PtTm06,
  tipoOcorrenciaId: number,
): Promise<{ attrs: GeoAttributes; nearBy: NearByOccurrence[] }> {
  const attrs = await requestJson<GeoAttributes>(session.jar, '/ocorrencias/getGeoAttributes/', {
    query: { x: point.x, y: point.y, ocoTipo: tipoOcorrenciaId },
  });

  if (!Array.isArray(attrs.morada)) {
    throw new NmrError(
      'getGeoAttributes returned `morada` as a non-array. The API shape has changed; ' +
        'refusing to build a submission from it.',
      200,
      JSON.stringify(attrs).slice(0, 500),
      'getGeoAttributes',
    );
  }

  const nearBy = stripNearBy(Array.isArray(attrs.nearBy) ? attrs.nearBy : [], point);
  return { attrs, nearBy };
}

/**
 * Split the house number off the end of a `morada`.
 *
 * The verified capture sent a morada of the form "Rua Exemplo, 210" with
 * n_pol " 210" — the tail after the last comma, leading space intact, and the
 * morada left whole. Reproduced verbatim rather than trimmed.
 *
 * Guarded so that an address whose tail is not a house number (e.g. a place
 * name) yields "" instead of pushing a word into a number field.
 */
export function splitHouseNumber(morada: string): string {
  const i = morada.lastIndexOf(',');
  if (i < 0) return '';
  const tail = morada.slice(i + 1);
  return /^\s*\d+[\p{L}\d\-\/º°.\s]*$/u.test(tail) ? tail : '';
}

/**
 * Turn a raw lat/lng into the full `geo` block of a submission.
 *
 * This is the whole point of the client: the portal makes you place a pin on
 * a map that centres in the wrong place, and this does it from coordinates.
 */
export async function resolveLocation(
  session: Session,
  latlng: LatLng,
  tipoOcorrenciaId: number,
): Promise<ResolvedLocation> {
  const point = toPtTm06(latlng);
  const { attrs, nearBy } = await getGeoAttributes(session, point, tipoOcorrenciaId);

  const morada = attrs.morada[0];
  const label = morada ? moradaLabel(morada) : null;
  if (!morada || !label) {
    throw new NmrError(
      `No address found at ${latlng.lat}, ${latlng.lng} (EPSG:3763 ${point.x.toFixed(1)}, ` +
        `${point.y.toFixed(1)}).` +
        (isInLisbon(point)
          ? ' The point is inside Lisbon but matched neither a building nor a street. Try a ' +
            'coordinate a few metres away — closer to the building frontage, or on the roadway.'
          : ' The point is outside the Lisbon municipality, which this portal does not cover.'),
      200,
      '',
      'getGeoAttributes',
    );
  }

  const streetMatch = isStreetMatch(morada);

  // The lat/lon submitted are the *inverse projection of the snapped point*,
  // not the caller's original coordinates — matching what the portal does.
  const snapped = toWgs84(point);

  const geo: SubmitGeo = {
    freguesia_id: Number(attrs.freguesia),
    pfm: attrs.PFM,
    uit: attrs.UIT,
    estruturante: attrs.EVENE,
    // Sent empty on purpose; the real values ride in *_original. Verified quirk.
    cod_sig: '',
    id_tipo: '',
    morada: label,
    // A street match has no house number to split off.
    n_pol: streetMatch ? '' : splitHouseNumber(label),
    lon: snapped.lng,
    lat: snapped.lat,
    X: point.x,
    Y: point.y,
    freguesia_nome: attrs.freguesia_nome,
    // Buildings identify by cod_sig, streets by cod_via.
    cod_sig_original: morada.cod_sig ?? morada.cod_via ?? '',
    idtipo_original: morada.idtipo ?? '',
    cod_local: attrs.COD_LOCAL,
  };

  const warning = streetMatch
    ? `This point resolved to a street ("${label}"), not a building, so the report has no ` +
      `house number and identifies the location by cod_via rather than cod_sig. No captured ` +
      `submission has used that shape, so it is unverified. For a report that matters, move ` +
      `the coordinate a few metres onto the building frontage to get a numbered address.`
    : undefined;

  return {
    point,
    latlng: snapped,
    morada,
    geo,
    nearBy,
    streetMatch,
    ...(warning ? { warning } : {}),
  };
}
