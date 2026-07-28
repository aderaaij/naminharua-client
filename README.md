# naminharua-client

A TypeScript client for Lisbon's [Na Minha Rua LX](https://naminharualx.cm-lisboa.pt/)
occurrence-reporting portal, so reports can be filed from raw coordinates instead
of the portal's map picker.

Reverse-engineered from a captured session. There is no public API and no
stability guarantee — see [Gotchas](#gotchas).

## Setup

```sh
npm install
cp .env.example .env    # then fill in NMR_USERNAME / NMR_PASSWORD
npm run build
```

Requires Node 22+ (24 recommended — it runs `src/` directly with no build step).
The credentials are for the **native** email/password account (`provider=AD`);
Google and Apple SSO are not implemented.

## Usage

```sh
nmr login                                  # verify credentials, cache the session
nmr types --search lixo                    # find an occurrence type
nmr nearby --at 38.70757,-9.13640        # what's already reported here
nmr report --type sacos-ou-outros-lixos-abandonados \
           --at 38.70757,-9.13640 \
           --desc "Sacos abandonados no passeio" \
           --photo ./IMG_1625.jpg
nmr status                                 # my reports
nmr status OCO/00000/2000
```

Every category and subcategory you can file under is listed in
**[docs/CATEGORIES.md](docs/CATEGORIES.md)** — 127 types across 12 areas, in
Portuguese and English. Regenerate it with `npm run docs:categories -- --refresh`
when the council reorganises.

The portal has no English, so the translations in `data/translations.json` are
hand-written. `--search` and `--type` match them, so `nmr types --search pothole`
works without knowing the word "buraco". Each entry records the Portuguese it
was translated from; the generator reports any that have since been reworded,
because a stale gloss reads as authoritative while describing something else.

**`report` is a dry run unless you pass `--confirm`.** A real submission creates
a work order for a council worker. The dry run prints the fully resolved payload
— the resolved address, freguesia, projected coordinates, and any open reports
of the same type within 50 m — so you can check it before anything is sent.

## Verification status

Confirmed against the live portal:

- **Auth** is a single `JSESSIONID` cookie. `POST /gopiv2/login.jsp` with
  `username`/`password`/`provider=AD` establishes it; no CSRF token, no
  `Authorization` header. The session persists to `.cache/session.json` (0600)
  and is reused until it 401s. A cached cookie was still accepted **109 minutes**
  after login, so sessions are not short-lived; `getSession()` re-authenticates
  transparently whenever one does lapse.
- **Taxonomy** — 127 types across all 12 areas, fetched in 13 requests. The
  711 KB areas payload caches to 30 KB once the inlined icons are stripped.
- **Geo** — a known coordinate resolves to the expected street address, and the
  projection agrees with the portal's GeometryServer to within a millimetre.
- **Data minimisation** — verified against live responses: no identifying
  field, and no email-like string, survives the client boundary.
- **Submit payload** — regenerating the captured submission from its
  coordinates reproduces the verified `obj` field for field. The only
  differences are `geo.X` and `geo.Y`, by 1.1e-6 m and 1.0e-4 m.
- **Submit** — a real report was filed by this client with two JPEGs attached,
  and the description's diacritics and paragraph breaks were stored intact. The
  whole path is exercised. (The occurrence number is withheld: it identifies a
  reporter and a location.)

Settled by that submission:

- **`/ficheiro-temp` is skippable.** It was never called and both photos
  attached regardless. It only drives the portal's own preview thumbnail.
  `uploadTempFile` remains in `core/submit.ts`, unused.
- **The platform `FormData` body is accepted** by the Jersey backend as-is.
  No multipart library is needed.
- **6.8 MB across two photos uploaded fine**, so the 4.8 MB of the original
  capture is not near any limit.

### Known unverified

- **The street-match submit shape.** When a coordinate lands on the roadway
  rather than a building, the payload carries `cod_via` in `cod_sig_original`
  and `"8"` in `idtipo_original`, with an empty `n_pol`. That mapping is
  inferred by analogy with the building case and has never been submitted. It is
  not an edge case — potholes, street lighting, road markings and drains are all
  inherently about the street, so anyone standing at the problem will hit it.
  `resolveLocation` sets `streetMatch` and a warning; treat a success there as
  unproven until one has actually been filed.
- **HEIC upload.** Warned about and never attempted, since converting to JPEG is
  strictly safer.

## Architecture

```
src/
  core/          all logic; no CLI or MCP imports
    http.ts        cookie jar, request wrapper, error mapping
    auth.ts        login, session persistence
    geo.ts         projection, getGeoAttributes, PII stripping
    taxonomy.ts    areas/types fetch + disk cache, slug resolution
    translations.ts  English glosses, staleness detection
    submit.ts      multipart build, POST /ocorrencias
    types.ts
  cli.ts         thin wrapper
```

`core/` is usable standalone. The CLI is argument plumbing over it; nothing that
builds a request belongs outside `core/`.

## The coordinate bug

**WGS84 → EPSG:3763 (ETRS89 / PT-TM06) is done locally with proj4, and must
not be delegated to the portal's GeometryServer.**

The portal converts in both directions through an ArcGIS GeometryServer, but
asymmetrically:

| direction | portal call | agreement with proj4 |
|---|---|---|
| 3763 → 4326 | no `transformation` param | exact, sub-centimetre |
| 4326 → 3763 | `transformation=108153&transformForward=false` | **114 m off** |

The forward call applies a datum shift that does not belong on ETRS89
coordinates. Four independent lines of evidence:

1. The shifted point is the exact centre of the map render that followed it —
   so it is what the picker centred on.
2. proj4's result lands 28.6 m from the building the report was actually filed
   against. The portal's lands 122.5 m away.
3. The captured session shows the map rendering, then being abandoned 18
   seconds later in favour of the address search box.
4. The offset was measured again at a second location several kilometres away
   and came out the same to within centimetres (dx −74.6 m, dy −86.7 m), so it
   is a constant datum shift across the city rather than local error.

That offset is very likely the whole reason the map picker feels broken. The
projection is self-checked against the reference pair on every run
(`verifyProjection`), and the client refuses to submit if it drifts more than
a metre.

## Privacy

Alongside the address data, `getGeoAttributes` returns a `nearBy` array of
existing occurrences in the vicinity. That response carries more personal
information about the people who filed them than this client has any use for.

`stripNearBy` in `core/geo.ts` is the boundary. It keeps only what duplicate
detection actually needs — type, description, status, coordinates, distance —
and drops everything that identifies a reporter. The raw shape never leaves that
function, and is never logged or written to disk. A regression test asserts that
no identifying field survives it, and that no email-like string does either.

**If you extend this client, keep that boundary.** Do not add a "raw" or
"verbose" passthrough, and be especially careful with anything that persists
responses — an MCP tool returning unstripped data would put other people's
details into a model transcript.

Two endpoints are deliberately **not** implemented:
`POST /ocorrencias/pesquisa-desktop` and `POST /ocorrencias/exportar-pesquisa`.
They return bulk per-occurrence data that this client has no use for. Please
leave them alone.

## Gotchas

- Undocumented API, no stability guarantee. `npm test` pins the facts
  established by the captured submission; if it fails, the client is about to
  send something different from what the portal accepted.
- **`getGeoAttributes` returns two different `morada` shapes.** A point on a
  building footprint gives `idtipo: "2"` with `morada` ("Rua X, 210") and
  `cod_sig`. A point on the roadway or pavement gives `idtipo: "8"` with
  `designacao` (street name, no number) and `cod_via` — no `morada` field at
  all. Use `moradaLabel()`, never `.morada` directly. Only the building shape
  has been submitted successfully; the client warns when it resolves a street.
- **`nearBy` is scoped to the requested occurrence type.** The same coordinate
  returns 90 entries for type 262 and 0 for type 646. It is not a general
  "what's nearby" feed, so an empty result does not mean the area is clear.
- **Descriptions are capped at 2000 characters**, enforced client-side. The
  portal's own textarea is `maxlength="2048"` but its placeholder says 2000; the
  lower figure is used because server-side truncation would be silent.
- **Only JPEG is confirmed to work** for photos. PNG, GIF and WebP are accepted
  by `loadPhoto` with a warning; HEIC — the iPhone default — gets a louder one,
  since the portal's own uploader only ever receives browser-transcoded images
  and council staff may not be able to open a HEIC even if it stores. Convert
  first: `sips -s format jpeg IMG_1234.HEIC --out IMG_1234.jpg`.
- Photo GPS is where the photographer stood, not where the problem is. Standing
  in the road to photograph a pavement resolves to the street, not the building.
- Two quirks in the submit payload are intentional and verified: `cod_sig` and
  `id_tipo` are sent **empty** while the real values ride in `cod_sig_original`
  and `idtipo_original`; and `n_pol` is the house number split off the end of
  `morada` **including its leading space**, with `morada` left whole.
- `POST /ficheiro-temp` is skipped. The portal calls it before submitting, but
  the returned id is never referenced and the file bytes are re-sent in the
  submission. `uploadTempFile` remains in `core/submit.ts` if it turns out to
  matter.
- `GET /ocorrencias/my/` (trailing slash) returns 404 — the portal's own
  frontend requests it that way. Use `/ocorrencias/my`.
- Keep request volume low and human-paced. This is a municipal service, not a
  load-test target. The taxonomy is cached to disk for 30 days.
- `.env`, `.cache/` and `*.har` are gitignored. A HAR capture contains live
  session data and personal data from API responses.

## Development

```sh
npm run typecheck    # src + tests
npm test             # offline regression tests, no network or credentials
npm run nmr -- types --search lixo    # run from src/ without building
```
