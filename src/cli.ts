#!/usr/bin/env node
/**
 * Thin argument plumbing over core/. No request-building logic belongs here —
 * if something in this file starts assembling a payload, it belongs in core/.
 */
import { parseArgs } from 'node:util';
import { createInterface } from 'node:readline/promises';
import { credentialsFromEnv, getSession, login, Session } from './core/auth.ts';
import { resolveLocation, toPtTm06, verifyProjection } from './core/geo.ts';
import { getTaxonomy, resolveType, searchTypes } from './core/taxonomy.ts';
import {
  getOccurrenceStatus,
  listMyOccurrences,
  loadPhoto,
  prepareReport,
  submitReport,
  type Photo,
} from './core/submit.ts';
import { NmrError, type LatLng } from './core/types.ts';

const USAGE = `nmr — file occurrences with Lisbon's Na Minha Rua LX portal

USAGE
  nmr report --type <slug|id> --at <lat,lng> [--photo <path>]... --desc "..."
  nmr types  [--area <name>] [--search <term>] [--refresh] [--json]
  nmr nearby --at <lat,lng> [--type <slug|id>] [--radius <m>] [--json]
  nmr status [<numero>] [--json]
  nmr login
  nmr whoami

REPORT OPTIONS
  --type <slug|id>   Occurrence type. \`nmr types --search lixo\` to find one.
  --at <lat,lng>     WGS84 coordinates, e.g. 38.70757,-9.13640
  --desc <text>      What is wrong. Required.
  --ref <text>       Extra reference/landmark. Optional.
  --photo <path>     Image to attach. Repeatable.
  --confirm          Actually file the report. Without it, report dry-runs.
  --json             Machine-readable output.

Reports are DRY RUN by default. Every real submission creates a work order
for a council worker, so --confirm is required to send one.
`;

function fail(message: string): never {
  process.stderr.write(`error: ${message}\n`);
  process.exit(1);
}

function parseLatLng(value: string): LatLng {
  const parts = value.split(',').map((s) => s.trim());
  if (parts.length !== 2) {
    fail(`--at expects "lat,lng" (got "${value}")`);
  }
  const lat = Number(parts[0]);
  const lng = Number(parts[1]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    fail(`--at expects two numbers (got "${value}")`);
  }
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) {
    fail(`--at is out of range: lat ${lat}, lng ${lng}`);
  }
  // Lisbon is around 38.7 N, -9.1 E. Swapped arguments are the common mistake.
  if (lat < 0 && lng > 0) {
    fail(
      `--at looks reversed: got lat ${lat}, lng ${lng}. Lisbon is near 38.7,-9.1 — ` +
        `pass latitude first.`,
    );
  }
  return { lat, lng };
}

async function confirmPrompt(question: string): Promise<boolean> {
  if (!process.stdin.isTTY) return false;
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await rl.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/* ------------------------------------------------------------------ report */

async function cmdReport(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      type: { type: 'string' },
      at: { type: 'string' },
      desc: { type: 'string' },
      ref: { type: 'string' },
      photo: { type: 'string', multiple: true },
      confirm: { type: 'boolean', default: false },
      'dry-run': { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
  });

  if (!values.type) fail('--type is required. Try `nmr types --search <term>`.');
  if (!values.at) fail('--at <lat,lng> is required.');
  if (!values.desc) fail('--desc is required.');

  const at = parseLatLng(values.at);
  const photos: Photo[] = [];
  for (const path of values.photo ?? []) photos.push(await loadPhoto(path));

  const session = await getSession();
  const prepared = await prepareReport(session, {
    type: values.type,
    at,
    descricao: values.desc,
    ...(values.ref ? { referencia: values.ref } : {}),
    photos,
  });

  const willSubmit = values.confirm && !values['dry-run'];

  if (values.json) {
    process.stdout.write(
      JSON.stringify(
        {
          dryRun: !willSubmit,
          type: { id: prepared.tipo.id, slug: prepared.tipo.slug, area: prepared.tipo.area },
          obj: prepared.obj,
          photos: prepared.photos.map((p) => ({ filename: p.filename, bytes: p.bytes.length })),
          possibleDuplicates: prepared.possibleDuplicates,
        },
        null,
        2,
      ) + '\n',
    );
  } else {
    const g = prepared.obj.geo;
    process.stdout.write(
      `Type      ${prepared.tipo.id}  ${prepared.tipo.descricao}\n` +
        `Area      ${prepared.tipo.area}\n` +
        `Address   ${g.morada}\n` +
        `Freguesia ${g.freguesia_nome} (${g.freguesia_id})\n` +
        `Point     ${g.lat.toFixed(6)}, ${g.lon.toFixed(6)}  ` +
        `[EPSG:3763 ${g.X.toFixed(2)}, ${g.Y.toFixed(2)}]\n` +
        `Photos    ${prepared.photos.length ? prepared.photos.map((p) => p.filename).join(', ') : 'none'}\n` +
        `\n${prepared.obj.descricao}\n`,
    );
  }

  for (const w of prepared.warnings) process.stderr.write(`\nwarning: ${w}\n`);

  if (prepared.possibleDuplicates.length > 0) {
    process.stderr.write(
      `\n${prepared.possibleDuplicates.length} open report(s) of this type already ` +
        `within 50 m:\n` +
        prepared.possibleDuplicates
          .slice(0, 5)
          .map((d) => `  ${d.numero}  ${d.distance.toFixed(0)}m  ${d.estado}  ${d.descricao ?? ''}`)
          .join('\n') +
        '\n',
    );
  }

  if (!willSubmit) {
    process.stderr.write(
      `\nDRY RUN — nothing was submitted. Re-run with --confirm to file this report.\n`,
    );
    return;
  }

  if (!values.json && !(await confirmPrompt('\nFile this report with Lisbon City Council?'))) {
    process.stderr.write('Aborted.\n');
    process.exit(1);
  }

  const result = await submitReport(session, prepared);
  process.stdout.write(
    values.json
      ? JSON.stringify(result, null, 2) + '\n'
      : `\nFiled: ${result.numero} (id ${result.id})\n`,
  );
}

/* ------------------------------------------------------------------- types */

async function cmdTypes(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      area: { type: 'string' },
      search: { type: 'string' },
      refresh: { type: 'boolean', default: false },
      json: { type: 'boolean', default: false },
    },
  });

  const session = await getSession();
  const tax = await getTaxonomy(session, { refresh: values.refresh });
  const rows = searchTypes(tax, {
    ...(values.area ? { area: values.area } : {}),
    ...(values.search ? { search: values.search } : {}),
  });

  if (values.json) {
    process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    return;
  }
  if (rows.length === 0) {
    process.stderr.write('No matching occurrence types.\n');
    return;
  }
  let lastArea = '';
  for (const t of rows) {
    if (t.area !== lastArea) {
      process.stdout.write(`\n${t.area}${t.areaEn ? `  —  ${t.areaEn}` : ''}\n`);
      lastArea = t.area;
    }
    process.stdout.write(`  ${String(t.id).padStart(5)}  ${t.slug}\n`);
    if (t.en) process.stdout.write(`         ${t.en}\n`);
  }
  process.stdout.write(`\n${rows.length} type(s).\n`);
}

/* ------------------------------------------------------------------ nearby */

async function cmdNearby(argv: string[]): Promise<void> {
  const { values } = parseArgs({
    args: argv,
    options: {
      at: { type: 'string' },
      type: { type: 'string' },
      radius: { type: 'string' },
      json: { type: 'boolean', default: false },
    },
  });

  if (!values.at) fail('--at <lat,lng> is required.');
  const at = parseLatLng(values.at);
  const radius = values.radius ? Number(values.radius) : 250;
  if (!Number.isFinite(radius) || radius <= 0) fail('--radius expects a positive number of metres.');

  const session = await getSession();

  // getGeoAttributes needs an occurrence type to scope its search; default to
  // the one from the verified capture when the caller does not care.
  let tipoId = 262;
  if (values.type) {
    tipoId = resolveType(await getTaxonomy(session), values.type).id;
  }

  const { nearBy, geo } = await resolveLocation(session, at, tipoId);
  const rows = nearBy.filter((n) => n.distance <= radius);

  if (values.json) {
    process.stdout.write(JSON.stringify({ address: geo.morada, nearBy: rows }, null, 2) + '\n');
    return;
  }
  process.stdout.write(`${geo.morada} — ${rows.length} occurrence(s) within ${radius} m\n\n`);
  for (const n of rows) {
    process.stdout.write(
      `  ${n.numero}  ${String(Math.round(n.distance)).padStart(4)}m  ` +
        `${n.estado.padEnd(12)}  ${n.tipo}\n` +
        (n.descricao ? `         ${n.descricao}\n` : ''),
    );
  }
}

/* ------------------------------------------------------------------ status */

async function cmdStatus(argv: string[]): Promise<void> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: { json: { type: 'boolean', default: false } },
  });

  const session = await getSession();
  const numero = positionals[0];

  if (numero) {
    const hit = await getOccurrenceStatus(session, numero);
    if (!hit) fail(`No occurrence ${numero} found among your reports.`);
    process.stdout.write(
      values.json
        ? JSON.stringify(hit, null, 2) + '\n'
        : `${hit.numero}\n  ${hit.naminharua_estado ?? hit.estado ?? 'unknown'}\n` +
            `  ${hit.tipo}\n  ${hit.descricao ?? ''}\n`,
    );
    return;
  }

  const rows = await listMyOccurrences(session, { pageSize: 20 });
  if (values.json) {
    process.stdout.write(JSON.stringify(rows, null, 2) + '\n');
    return;
  }
  for (const r of rows) {
    process.stdout.write(
      `  ${r.numero}  ${(r.naminharua_estado ?? r.estado ?? '?').padEnd(14)}  ${r.tipo}\n`,
    );
  }
  process.stdout.write(`\n${rows.length} report(s).\n`);
}

/* ------------------------------------------------------------- login/whoami */

async function cmdLogin(): Promise<void> {
  const session = await login(credentialsFromEnv());
  const user = await session.whoami();
  process.stdout.write(`Logged in as ${user.nome} <${user.email}>\n`);
}

async function cmdWhoami(): Promise<void> {
  const stored = await Session.load();
  if (!stored) fail('No stored session. Run `nmr login`.');
  const user = await stored.whoami();
  process.stdout.write(
    `${user.nome} <${user.email}>\n  session age: ${Math.round(stored.age / 60000)} min\n`,
  );
}

/* -------------------------------------------------------------------- main */

async function main(): Promise<void> {
  const [command, ...rest] = process.argv.slice(2);

  if (!command || command === '--help' || command === '-h' || command === 'help') {
    process.stdout.write(USAGE);
    return;
  }

  // Cheap guard: refuse to do anything if the coordinate projection has drifted.
  verifyProjection();

  switch (command) {
    case 'report':
      return cmdReport(rest);
    case 'types':
      return cmdTypes(rest);
    case 'nearby':
      return cmdNearby(rest);
    case 'status':
      return cmdStatus(rest);
    case 'login':
      return cmdLogin();
    case 'whoami':
      return cmdWhoami();
    case 'project': {
      // Debugging aid: show the coordinate conversion without touching the API.
      const at = parseLatLng(rest[0] ?? '');
      const p = toPtTm06(at);
      process.stdout.write(`${at.lat},${at.lng} -> EPSG:3763 ${p.x}, ${p.y}\n`);
      return;
    }
    default:
      fail(`unknown command "${command}". Run \`nmr --help\`.`);
  }
}

main().catch((err: unknown) => {
  if (err instanceof NmrError) {
    process.stderr.write(`error: ${err.message}\n`);
    if (err.body) process.stderr.write(`${err.body.slice(0, 400)}\n`);
  } else if (err instanceof Error) {
    process.stderr.write(`error: ${err.message}\n`);
  } else {
    process.stderr.write(`error: ${String(err)}\n`);
  }
  process.exit(1);
});
