/**
 * Offline regression tests. No network, no credentials.
 *
 * These pin the facts that were established by capturing a real submission.
 * If one of these fails, the client is about to send something different from
 * what the portal accepted — which is worse than not sending at all, because
 * a malformed report still lands on a council worker's queue.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
  PORTAL_FORWARD_BUG,
  PROJECTION_REFERENCE,
  splitHouseNumber,
  stripNearBy,
  toPtTm06,
  toWgs84,
  verifyProjection,
} from '../src/core/geo.ts';
import { getCachedTaxonomy, resolveType, searchTypes, slugify } from '../src/core/taxonomy.ts';
import { findMissingTranslations, findStaleTranslations } from '../src/core/translations.ts';
import { isStreetMatch, moradaLabel } from '../src/core/types.ts';
import type { Morada, RawNearBy, Taxonomy } from '../src/core/types.ts';

/* --------------------------------------------------------------- projection */

test('proj4 reproduces the portal reference point exactly', () => {
  assert.doesNotThrow(() => verifyProjection());

  const { wgs84, ptTm06 } = PROJECTION_REFERENCE;
  const got = toPtTm06({ lat: wgs84.lat, lng: wgs84.lng });
  const drift = Math.hypot(got.x - ptTm06.x, got.y - ptTm06.y);
  assert.ok(drift < 0.01, `drift ${drift} m should be sub-centimetre`);
});

test('projection round-trips', () => {
  const { ptTm06 } = PROJECTION_REFERENCE;
  const back = toPtTm06(toWgs84(ptTm06));
  assert.ok(Math.hypot(back.x - ptTm06.x, back.y - ptTm06.y) < 0.001);
});

/**
 * The portal's own forward call passes transformation=108153, landing ~114 m
 * from the truth — the bug behind its misplaced map picker. This test exists
 * so nobody "fixes" our projection by matching the portal's broken output.
 */
test('our projection does NOT reproduce the portal map-picker offset', () => {
  const { wgs84 } = PROJECTION_REFERENCE;
  const ours = toPtTm06({ lat: wgs84.lat, lng: wgs84.lng });
  const theirs = PORTAL_FORWARD_BUG.ptTm06;

  const gap = Math.hypot(ours.x - theirs.x, ours.y - theirs.y);
  assert.ok(
    Math.abs(gap - PORTAL_FORWARD_BUG.magnitudeMetres) < 1,
    `expected ~${PORTAL_FORWARD_BUG.magnitudeMetres} m from the portal's shifted output, got ${gap}`,
  );

  // The offset is a constant datum shift, not a scaling or rotation: the same
  // dx/dy was measured kilometres away. If this drifts, the finding is wrong.
  assert.ok(Math.abs(theirs.x - ours.x - PORTAL_FORWARD_BUG.shift.dx) < 0.5);
  assert.ok(Math.abs(theirs.y - ours.y - PORTAL_FORWARD_BUG.shift.dy) < 0.5);
});

/* ------------------------------------------------------------------- n_pol */

test('house number is split verbatim, leading space included', () => {
  // Exactly what the verified 201 submission sent.
  assert.equal(splitHouseNumber('Rua Exemplo, 210'), ' 210');
});

test('house number handles letter suffixes and ranges', () => {
  assert.equal(splitHouseNumber('Rua Qualquer, 12A'), ' 12A');
  assert.equal(splitHouseNumber('Rua Qualquer, 12-14'), ' 12-14');
});

test('house number is empty when the tail is not a number', () => {
  assert.equal(splitHouseNumber('Praça do Comércio'), '');
  assert.equal(splitHouseNumber('Praça do Comércio, Lisboa'), '');
});

/* ------------------------------------------------------- morada shapes */

test('building and street matches are told apart', () => {
  const building: Morada = {
    idtipo: '2',
    cod_sig: '1000000000000',
    morada: 'Rua Exemplo, 210',
  };
  const street: Morada = {
    idtipo: '8',
    cod_via: '34311',
    designacao: 'Rua Exemplo',
  };

  assert.equal(isStreetMatch(building), false);
  assert.equal(isStreetMatch(street), true);
  assert.equal(moradaLabel(building), 'Rua Exemplo, 210');
  assert.equal(moradaLabel(street), 'Rua Exemplo');
});

test('a street match has no house number to split', () => {
  // Regression: reaching for .morada on a street match used to throw
  // "Cannot read properties of undefined (reading 'lastIndexOf')".
  const street: Morada = { idtipo: '8', cod_via: '34311', designacao: 'Rua Qualquer' };
  const label = moradaLabel(street);
  assert.ok(label);
  assert.equal(splitHouseNumber(label), '');
});

test('moradaLabel returns null when neither shape is present', () => {
  assert.equal(moradaLabel({ idtipo: '999' }), null);
});

/* --------------------------------------------------------------- PII strip */

test('stripNearBy removes reporter name and email', () => {
  const raw = [
    {
      id: 1000000,
      numero: 'OCO/00000/2000',
      // Fictional. The real capture carries a stranger's actual name and email
      // here; reproducing them in a committed fixture would republish the very
      // leak this test exists to prevent. .invalid is reserved (RFC 2606).
      requerente: 'Fulano De Tal',
      email: 'FULANO.DETAL@EXAMPLE.INVALID',
      criador_id: 999999,
      logedUser: 'UTILIZADOR@EXAMPLE.INVALID',
      local: 'Rua Exemplo 1, 1000-000 Lisboa',
      referencia: null,
      descricao: 'descrição de exemplo',
      tipo: 'Sacos ou outros lixos abandonados',
      tipo_id: 262,
      // Offset (+39, +52) from the reference point, i.e. exactly 65 m away.
      geo_x: PROJECTION_REFERENCE.ptTm06.x + 39,
      geo_y: PROJECTION_REFERENCE.ptTm06.y + 52,
      area: 'Higiene Urbana',
      area_oco_id: 10,
      freg_descricao: 'Freguesia Exemplo',
      state: 'Resolvido',
      naminharua_estado: 'Resolvido',
    } satisfies RawNearBy,
  ];

  const [clean] = stripNearBy(raw, PROJECTION_REFERENCE.ptTm06);
  assert.ok(clean);

  const serialised = JSON.stringify(clean);
  for (const leak of ['Fulano', 'DETAL', '@EXAMPLE.INVALID', '999999']) {
    assert.ok(!serialised.includes(leak), `nearBy must not leak "${leak}"`);
  }
  assert.ok(!/@/.test(serialised), 'no email-like string may survive stripping');
  assert.ok(!('requerente' in clean), 'requerente must be dropped');
  assert.ok(!('email' in clean), 'email must be dropped');

  // The genuinely useful duplicate-detection fields survive.
  assert.equal(clean.numero, 'OCO/00000/2000');
  assert.equal(clean.tipo_id, 262);
  assert.equal(clean.descricao, 'descrição de exemplo');
  assert.ok(clean.distance > 60 && clean.distance < 70, `distance ${clean.distance}`);
});

test('stripNearBy sorts by distance', () => {
  const at = { x: 0, y: 0 };
  const mk = (id: number, x: number): RawNearBy =>
    ({
      id,
      numero: `OCO/${id}/2026`,
      local: null,
      referencia: null,
      descricao: null,
      tipo: 't',
      tipo_id: 1,
      geo_x: x,
      geo_y: 0,
      area: 'a',
      area_oco_id: 1,
      freg_descricao: 'f',
      state: 's',
      naminharua_estado: 's',
    }) satisfies RawNearBy;

  const out = stripNearBy([mk(3, 300), mk(1, 100), mk(2, 200)], at);
  assert.deepEqual(
    out.map((o) => o.id),
    [1, 2, 3],
  );
});

/* ---------------------------------------------------------------- taxonomy */

test('slugify folds Portuguese diacritics', () => {
  assert.equal(slugify('Sacos ou outros lixos abandonados'), 'sacos-ou-outros-lixos-abandonados');
  assert.equal(slugify('Árvores e Espaços Verdes'), 'arvores-e-espacos-verdes');
  assert.equal(slugify('Iluminação Pública'), 'iluminacao-publica');
});

const TAX: Taxonomy = {
  fetchedAt: new Date().toISOString(),
  areas: [{ id: 10, descricao: 'Higiene Urbana' }],
  tipos: [
    {
      id: 262,
      area_ocorrencia_id: 10,
      area: 'Higiene Urbana',
      descricao: 'Sacos ou outros lixos abandonados',
      slug: 'sacos-ou-outros-lixos-abandonados',
    },
    {
      id: 98,
      area_ocorrencia_id: 10,
      area: 'Higiene Urbana',
      descricao: 'Grafitis',
      slug: 'grafitis',
    },
    {
      id: 415,
      area_ocorrencia_id: 10,
      area: 'Higiene Urbana',
      descricao: 'Lavagem de ecoponto ou vidrão',
      slug: 'lavagem-de-ecoponto-ou-vidrao',
    },
    {
      id: 414,
      area_ocorrencia_id: 10,
      area: 'Higiene Urbana',
      descricao: 'Pedido de despejo de ecoponto ou vidrão',
      slug: 'pedido-de-despejo-de-ecoponto-ou-vidrao',
    },
  ],
};

test('resolveType accepts id, exact slug and unique substring', () => {
  assert.equal(resolveType(TAX, '262').id, 262);
  assert.equal(resolveType(TAX, 'sacos-ou-outros-lixos-abandonados').id, 262);
  assert.equal(resolveType(TAX, 'grafitis').id, 98);
  assert.equal(resolveType(TAX, 'Grafitis').id, 98);
});

test('resolveType refuses to guess between ambiguous matches', () => {
  // "ecoponto" hits two types that route to different work queues.
  assert.throws(() => resolveType(TAX, 'ecoponto'), /matches 2 occurrence types/);
});

test('resolveType gives an actionable error for no match', () => {
  assert.throws(() => resolveType(TAX, 'zzzz'), /nmr types --search/);
});

/* ------------------------------------------------------------ translations */

test('every live area and type has an English translation', async () => {
  const tax = await getCachedTaxonomy();
  if (!tax) return; // No cache in CI; nothing to check against.
  const missing = findMissingTranslations(tax);
  assert.deepEqual(missing.areas, [], 'untranslated area ids');
  assert.deepEqual(missing.types, [], 'untranslated type ids');
});

test('no translation is stale against the live wording', async () => {
  const tax = await getCachedTaxonomy();
  if (!tax) return;
  const stale = findStaleTranslations(tax);
  assert.deepEqual(
    stale.map((s) => `${s.kind} ${s.id}: "${s.translatedFrom}" -> "${s.nowReads}"`),
    [],
  );
});

test('stale detection ignores whitespace noise but catches rewording', () => {
  const base: Taxonomy = { fetchedAt: '', areas: [], tipos: [] };

  // Type 205 really does ship with a trailing space; that is not a rewording.
  const padded: Taxonomy = {
    ...base,
    tipos: [
      {
        id: 205,
        area_ocorrencia_id: 28,
        area: 'Habitação Municipal',
        descricao: 'Manutenção ou reparação   ',
        slug: 'manutencao-ou-reparacao',
      },
    ],
  };
  assert.deepEqual(findStaleTranslations(padded), []);

  const reworded: Taxonomy = {
    ...base,
    tipos: [
      {
        id: 205,
        area_ocorrencia_id: 28,
        area: 'Habitação Municipal',
        descricao: 'Reparação urgente de habitação',
        slug: 'x',
      },
    ],
  };
  assert.equal(findStaleTranslations(reworded).length, 1);
});

test('searchTypes matches the English gloss', () => {
  const withEn: Taxonomy = {
    ...TAX,
    tipos: TAX.tipos.map((t) =>
      t.id === 98 ? { ...t, en: 'Graffiti' } : { ...t, en: 'Abandoned bin bags or other litter' },
    ),
  };
  assert.deepEqual(
    searchTypes(withEn, { search: 'graffiti' }).map((t) => t.id),
    [98],
  );
});
