/**
 * Offline regression tests for the MCP surface. No network, no credentials.
 *
 * These pin the two properties that make this server safe to point a model at:
 * a report cannot be filed on a single inferred call, and no stranger's
 * personal data reaches a model transcript. Both are cheap to break by
 * accident and expensive to discover in production — a wrongly filed report
 * dispatches a council worker, and leaked reporter details persist in whatever
 * transcript the model was running in.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';

import { buildServer, looksEnglish, projectNearBy } from '../src/mcp.ts';
import {
  ConfirmationStore,
  ConfirmationExpiredError,
  ConfirmationUnknownError,
  hashPayload,
} from '../src/mcp/confirm.ts';
import { readJpegGps } from '../src/mcp/exif.ts';
import { listPhotos, PhotoPathError, resolvePhotoPath } from '../src/mcp/photos.ts';
import { PROJECTION_REFERENCE, stripNearBy } from '../src/core/geo.ts';
import type { PreparedReport } from '../src/core/submit.ts';
import type { RawNearBy } from '../src/core/types.ts';

/* ------------------------------------------------------------- fixtures */

function preparedFixture(descricao = 'Sacos abandonados no passeio'): PreparedReport {
  return {
    obj: {
      tipo_ocorrencia_id: 262,
      descricao,
      referencia: '',
      geo: {
        freguesia_id: 1,
        pfm: '',
        uit: '',
        estruturante: '',
        cod_sig: '',
        id_tipo: '',
        morada: 'Rua Exemplo, 210',
        n_pol: ' 210',
        lon: -9.1364,
        lat: 38.70757,
        X: PROJECTION_REFERENCE.ptTm06.x,
        Y: PROJECTION_REFERENCE.ptTm06.y,
        freguesia_nome: 'Freguesia Exemplo',
        cod_sig_original: '1000000000000',
        idtipo_original: '2',
        cod_local: '',
      },
    },
    tipo: {
      id: 262,
      area_ocorrencia_id: 10,
      area: 'Higiene Urbana',
      descricao: 'Sacos ou outros lixos abandonados',
      slug: 'sacos-ou-outros-lixos-abandonados',
    },
    photos: [],
    nearBy: [],
    possibleDuplicates: [],
    warnings: [],
  };
}

/* --------------------------------------------------------- the submit gate */

test('a token is required to submit, and is not guessable', () => {
  const store = new ConfirmationStore();
  const issued = store.issue('s1', preparedFixture());

  // 32 random bytes, base64url. The point is that a model which has decided to
  // file cannot construct one from anything it can see in the preview.
  assert.ok(issued.token.length >= 40, `token too short: ${issued.token.length}`);
  assert.match(issued.token, /^[A-Za-z0-9_-]+$/);

  assert.throws(() => store.redeem('s1', 'obviously-not-a-real-token'), ConfirmationUnknownError);
  assert.throws(() => store.redeem('s1', ''), ConfirmationUnknownError);
});

test('a token submits at most once', () => {
  const store = new ConfirmationStore();
  const issued = store.issue('s1', preparedFixture());

  assert.ok(store.redeem('s1', issued.token));

  // The failure this prevents: a model retries after a lost or timed-out
  // response and files the same work order twice.
  assert.throws(() => store.redeem('s1', issued.token), ConfirmationUnknownError);
});

test('a token expires', () => {
  const store = new ConfirmationStore(-1); // already expired on issue
  const issued = store.issue('s1', preparedFixture());
  assert.throws(() => store.redeem('s1', issued.token), ConfirmationExpiredError);
});

test('a token is not redeemable from another session', () => {
  // Over streamable HTTP one process serves several clients. A token is an
  // authorisation to spend public money; it must not cross that boundary.
  const store = new ConfirmationStore();
  const issued = store.issue('session-a', preparedFixture());

  assert.throws(() => store.redeem('session-b', issued.token), ConfirmationUnknownError);
  assert.ok(store.redeem('session-a', issued.token));
});

test('redeeming returns the exact payload that was approved', () => {
  const store = new ConfirmationStore();
  const prepared = preparedFixture();
  const issued = store.issue('s1', prepared);

  const redeemed = store.redeem('s1', issued.token);
  assert.equal(redeemed, prepared, 'must submit the stored payload, not a re-resolution');
  assert.equal(issued.payloadHash, hashPayload(prepared));
});

test('the payload hash changes when the report changes', () => {
  const a = preparedFixture('Sacos abandonados no passeio');
  const b = preparedFixture('Outro problema completamente diferente');
  assert.notEqual(hashPayload(a), hashPayload(b));
});

test('pending approvals are capped', () => {
  const store = new ConfirmationStore();
  for (let i = 0; i < 50; i++) store.issue('s1', preparedFixture(`descrição ${i}`));
  assert.ok(store.size('s1') <= 8, `unbounded pending set: ${store.size('s1')}`);
});

/* ------------------------------------------------------------ PII boundary */

test('no reporter detail survives to the MCP output shape', () => {
  const raw: RawNearBy[] = [
    {
      id: 1000000,
      numero: 'OCO/00000/2000',
      // Fictional. The real portal sends a stranger's actual name and email
      // here. .invalid is reserved (RFC 2606).
      requerente: 'Fulano De Tal',
      email: 'FULANO.DETAL@EXAMPLE.INVALID',
      criador_id: 999999,
      logedUser: 'UTILIZADOR@EXAMPLE.INVALID',
      local: 'Rua Exemplo 1, 1000-000 Lisboa',
      referencia: null,
      descricao: 'descrição de exemplo',
      tipo: 'Sacos ou outros lixos abandonados',
      tipo_id: 262,
      geo_x: PROJECTION_REFERENCE.ptTm06.x + 39,
      geo_y: PROJECTION_REFERENCE.ptTm06.y + 52,
      area: 'Higiene Urbana',
      area_oco_id: 10,
      freg_descricao: 'Freguesia Exemplo',
      state: 'Em curso',
      naminharua_estado: 'Em curso',
    },
  ];

  // The whole path a tool result travels: portal shape -> core strip -> MCP projection.
  const [stripped] = stripNearBy(raw, PROJECTION_REFERENCE.ptTm06);
  assert.ok(stripped);
  const out = projectNearBy(stripped);

  const serialised = JSON.stringify(out);
  for (const leak of ['Fulano', 'DETAL', 'EXAMPLE.INVALID', '999999', 'Rua Exemplo 1']) {
    assert.ok(!serialised.includes(leak), `MCP output must not leak "${leak}"`);
  }
  assert.ok(!/@/.test(serialised), 'no email-like string may reach a model transcript');

  // The duplicate-detection fields that justify the tool still survive.
  assert.equal(out.numero, 'OCO/00000/2000');
  assert.equal(out.tipo_id, 262);
  assert.ok(out.distance_m > 60 && out.distance_m < 70);
});

/* --------------------------------------------------------- photo path guard */

test('photos are refused when no root is configured', async () => {
  delete process.env['NMR_PHOTO_DIR'];
  await assert.rejects(() => resolvePhotoPath('/etc/hostname'), PhotoPathError);
});

test('photo paths cannot escape the configured root', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nmr-photos-'));
  const outside = await mkdtemp(join(tmpdir(), 'nmr-outside-'));
  await writeFile(join(root, 'inside.jpg'), 'x');
  await writeFile(join(outside, 'secret.jpg'), 'x');
  await mkdir(join(root, 'nested'), { recursive: true });

  process.env['NMR_PHOTO_DIR'] = root;
  try {
    // Inside is fine, by absolute and by relative path.
    assert.ok(await resolvePhotoPath(join(root, 'inside.jpg')));
    assert.ok(await resolvePhotoPath('inside.jpg'));

    // Traversal and absolute escapes are refused.
    await assert.rejects(() => resolvePhotoPath(join(outside, 'secret.jpg')), PhotoPathError);
    await assert.rejects(() => resolvePhotoPath('../nmr-outside/secret.jpg'), PhotoPathError);

    // A symlink inside the root pointing out of it is the case a string
    // prefix check would wave through.
    await symlink(join(outside, 'secret.jpg'), join(root, 'nested', 'link.jpg'));
    await assert.rejects(() => resolvePhotoPath('nested/link.jpg'), PhotoPathError);
  } finally {
    delete process.env['NMR_PHOTO_DIR'];
  }
});

/* -------------------------------------------------------------------- EXIF */

/**
 * Build a JPEG carrying a GPS EXIF block.
 *
 * The layout below was cross-checked during development against Pillow, an
 * independent EXIF decoder, in both byte orders — otherwise a test written
 * from the same misreading of the spec as the parser would pass while both
 * were wrong.
 *
 * Coordinates are Praça do Comércio, a public square: the fixture identifies
 * nothing and nobody, matching the projection reference in core/geo.ts.
 */
function jpegWithGps(opts: {
  lat: number;
  lng: number;
  big: boolean;
  omitRefs?: boolean;
}): Uint8Array {
  const { lat, lng, big, omitRefs = false } = opts;

  const dms = (v: number): Array<[number, number]> => {
    const a = Math.abs(v);
    const d = Math.trunc(a);
    const m = Math.trunc((a - d) * 60);
    const s = (a - d - m / 60) * 3600;
    return [
      [d, 1],
      [m, 1],
      [Math.round(s * 10000), 10000],
    ];
  };

  const out: number[] = [];
  const u8 = (v: number) => out.push(v & 0xff);
  const u16 = (v: number) =>
    big ? (u8(v >> 8), u8(v)) : (u8(v), u8(v >> 8));
  const u32 = (v: number) =>
    big
      ? (u8(v >>> 24), u8(v >>> 16), u8(v >>> 8), u8(v))
      : (u8(v), u8(v >>> 8), u8(v >>> 16), u8(v >>> 24));

  const entries = omitRefs ? 2 : 4;
  // IFD0 sits at 8 and is 18 bytes; the GPS IFD follows at 26.
  const gpsIfd = 26;
  const gpsIfdLen = 2 + entries * 12 + 4;
  const latOff = gpsIfd + gpsIfdLen;
  const lngOff = latOff + 24;

  out.push(big ? 0x4d : 0x49, big ? 0x4d : 0x49);
  u16(42);
  u32(8);
  u16(1); // IFD0: one entry, the GPS pointer
  u16(0x8825);
  u16(4);
  u32(1);
  u32(gpsIfd);
  u32(0);

  u16(entries);
  if (!omitRefs) {
    u16(0x0001); u16(2); u32(2);
    u8(lat >= 0 ? 0x4e : 0x53); u8(0); u8(0); u8(0); // 'N'/'S', inline
  }
  u16(0x0002); u16(5); u32(3); u32(latOff);
  if (!omitRefs) {
    u16(0x0003); u16(2); u32(2);
    u8(lng >= 0 ? 0x45 : 0x57); u8(0); u8(0); u8(0); // 'E'/'W', inline
  }
  u16(0x0004); u16(5); u32(3); u32(lngOff);
  u32(0);

  for (const [n, d] of dms(lat)) { u32(n); u32(d); }
  for (const [n, d] of dms(lng)) { u32(n); u32(d); }

  const payload = [0x45, 0x78, 0x69, 0x66, 0x00, 0x00, ...out]; // "Exif\0\0"
  const segLen = payload.length + 2;
  return Uint8Array.from([
    0xff, 0xd8, // SOI
    0xff, 0xe1, (segLen >> 8) & 0xff, segLen & 0xff,
    ...payload,
    0xff, 0xd9, // EOI
  ]);
}

test('GPS is read from both EXIF byte orders', () => {
  const { lat, lng } = PROJECTION_REFERENCE.wgs84;
  for (const big of [true, false]) {
    const got = readJpegGps(jpegWithGps({ lat, lng, big }));
    assert.ok(got, `${big ? 'MM' : 'II'} should parse`);
    assert.ok(Math.abs(got.lat - lat) < 1e-5, `lat ${got.lat}`);
    assert.ok(Math.abs(got.lng - lng) < 1e-5, `lng ${got.lng}`);
  }
});

test('southern and western hemispheres get their sign', () => {
  const got = readJpegGps(jpegWithGps({ lat: -33.9249, lng: 18.4241, big: true }));
  assert.ok(got);
  assert.ok(got.lat < 0, 'S must be negative');
  assert.ok(got.lng > 0, 'E must be positive');
});

test('EXIF that cannot be trusted yields null rather than a guess', () => {
  // A wrong coordinate files a report against the wrong address; a missing one
  // just asks the human. Every one of these must take the second path.
  assert.equal(readJpegGps(new Uint8Array(0)), null, 'empty input');
  assert.equal(readJpegGps(Uint8Array.from([0xff, 0xd8])), null, 'truncated JPEG');
  assert.equal(readJpegGps(Buffer.from('not a jpeg at all')), null, 'not a JPEG');

  // Hemisphere refs missing: the magnitude is known but the sign is not, and
  // assuming north-east would silently move Lisbon into the Atlantic.
  const noRefs = jpegWithGps({ lat: 38.70757, lng: -9.1364, big: true, omitRefs: true });
  assert.equal(readJpegGps(noRefs), null, 'no hemisphere refs');

  // Truncating mid-EXIF must not read past the buffer.
  const whole = jpegWithGps({ lat: 38.70757, lng: -9.1364, big: true });
  for (const cut of [20, 40, 60, 90, 110]) {
    assert.equal(readJpegGps(whole.subarray(0, cut)), null, `truncated at ${cut}`);
  }
});

test('list_photos reports GPS, format and recency', async () => {
  const root = await mkdtemp(join(tmpdir(), 'nmr-list-'));
  const { lat, lng } = PROJECTION_REFERENCE.wgs84;

  await writeFile(join(root, 'with-gps.jpg'), jpegWithGps({ lat, lng, big: true }));
  await writeFile(join(root, 'no-gps.jpg'), Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]));
  await writeFile(join(root, 'phone.heic'), 'x');
  await writeFile(join(root, 'notes.txt'), 'not an image');

  process.env['NMR_PHOTO_DIR'] = root;
  try {
    const photos = await listPhotos();
    const byName = new Map(photos.map((p) => [p.filename, p]));

    assert.equal(photos.length, 3, 'non-images must be ignored');
    assert.ok(!byName.has('notes.txt'));

    const withGps = byName.get('with-gps.jpg');
    assert.ok(withGps?.gps);
    assert.ok(Math.abs(withGps.gps.lat - lat) < 1e-5);
    assert.equal(withGps.portal_verified, true);

    assert.equal(byName.get('no-gps.jpg')?.gps, undefined);

    const heic = byName.get('phone.heic');
    assert.equal(heic?.portal_verified, false, 'only JPEG is confirmed against the portal');
    assert.match(heic?.note ?? '', /HEIC/);
  } finally {
    delete process.env['NMR_PHOTO_DIR'];
  }
});

/* ------------------------------------------------------- language heuristic */

test('English descriptions are flagged, Portuguese ones are not', () => {
  assert.equal(looksEnglish('There is garbage on the pavement outside the building'), true);
  assert.equal(looksEnglish('Sacos de lixo abandonados no passeio'), false);
  assert.equal(looksEnglish('Buraco na via junto ao numero 12'), false);
});

/* ------------------------------------------------------- protocol behaviour */

async function connectedClient() {
  const server = buildServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '0' });
  await Promise.all([client.connect(clientTransport), server.connect(serverTransport)]);
  return { client, server };
}

test('report_occurrence advertises itself as non-read-only and irreversible', async () => {
  const { client } = await connectedClient();
  const { tools } = await client.listTools();

  const report = tools.find((t) => t.name === 'report_occurrence');
  assert.ok(report, 'report_occurrence must be registered');
  assert.equal(report.annotations?.readOnlyHint, false);
  assert.equal(report.annotations?.idempotentHint, false);
  // Understating this to get a smoother tool call is the wrong trade: the hint
  // exists so clients confirm before an irreversible action.
  assert.equal(report.annotations?.destructiveHint, true);

  for (const name of [
    'list_occurrence_types',
    'find_nearby_occurrences',
    'get_occurrence_status',
  ]) {
    const tool = tools.find((t) => t.name === name);
    assert.ok(tool, `${name} must be registered`);
    assert.equal(tool.annotations?.readOnlyHint, true, `${name} must be read-only`);
  }
});

test('find_nearby_occurrences requires an occurrence type', async () => {
  const { client } = await connectedClient();
  const { tools } = await client.listTools();
  const nearby = tools.find((t) => t.name === 'find_nearby_occurrences');
  assert.ok(nearby);

  // The CLI defaults to type 262 when none is given. Carrying that default
  // into a model-facing tool would manufacture the exact false conclusion the
  // description warns about: an empty result read as "nothing is wrong here".
  const required = nearby.inputSchema.required ?? [];
  assert.ok(
    (required as string[]).includes('occurrence_type'),
    'occurrence_type must be required, with no silent default',
  );
});

test('a fabricated confirmation token is refused without touching the portal', async () => {
  const { client } = await connectedClient();

  // No credentials and no network in this test run: if the gate let a made-up
  // token through to the submit path, this would fail on a network error
  // rather than on the refusal, so the assertion below is discriminating.
  const result = await client.callTool({
    name: 'report_occurrence',
    arguments: {
      occurrence_type: 'sacos-ou-outros-lixos-abandonados',
      lat: 38.70757,
      lng: -9.1364,
      description: 'Sacos abandonados no passeio',
      confirmation_token: 'pretend-the-model-guessed-this',
    },
  });

  assert.equal(result.isError, true);
  const text = JSON.stringify(result.content);
  assert.match(text, /not valid for this session/);
  assert.doesNotMatch(text, /ENOTFOUND|ECONNREFUSED|credentials/i);
});
