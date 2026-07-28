#!/usr/bin/env node
/**
 * MCP server over core/. Thin protocol plumbing, like cli.ts — if something in
 * this file starts assembling a portal request, it belongs in core/.
 *
 * Four tools. Three are read-only. The fourth, `report_occurrence`, files a
 * real work order with Lisbon City Council and is guarded by a two-call
 * confirmation token; see mcp/confirm.ts for why a `confirm: true` parameter
 * would not do.
 *
 * Transport is stdio by default, streamable HTTP when MCP_TRANSPORT=http.
 * Photo attachments are the reason to prefer stdio: paths are read from the
 * filesystem of whatever machine this process runs on, so a server on another
 * host cannot see the photos on yours.
 */
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';

import { getSession } from './core/auth.ts';
import { resolveLocation, verifyProjection } from './core/geo.ts';
import { getTaxonomy, resolveType, searchTypes } from './core/taxonomy.ts';
import {
  getOccurrenceStatus,
  listMyOccurrences,
  loadPhoto,
  prepareReport,
  submitReport,
  type Photo,
  type PreparedReport,
} from './core/submit.ts';
import { NmrError, type MyOccurrence } from './core/types.ts';
import { ConfirmationStore, hashPayload, TOKEN_TTL_MS } from './mcp/confirm.ts';
import { listPhotos, photoRootSetting, resolvePhotoPath } from './mcp/photos.ts';

const confirmations = new ConfirmationStore();

/* ------------------------------------------------------------------ shapes */

const LAT = z
  .number()
  .min(-90)
  .max(90)
  .describe('WGS84 latitude. Lisbon is around 38.7 — pass latitude first, not longitude.');

const LNG = z
  .number()
  .min(-180)
  .max(180)
  .describe('WGS84 longitude. Lisbon is around -9.1 (negative).');

const TYPE_QUERY = z
  .string()
  .min(1)
  .describe(
    'Occurrence type: a numeric id, an exact slug, or a unique substring of the ' +
      'Portuguese or English name. An ambiguous substring is rejected with the list of ' +
      'candidates rather than resolved to a guess, because the wrong type routes the ' +
      'report to the wrong municipal department. Use list_occurrence_types to find one.',
  );

const NEARBY_SHAPE = {
  numero: z.string(),
  descricao: z.string().nullable(),
  referencia: z.string().nullable(),
  tipo: z.string(),
  tipo_id: z.number(),
  area: z.string(),
  freguesia: z.string(),
  estado: z.string(),
  lat: z.number(),
  lng: z.number(),
  distance_m: z.number(),
};

/**
 * The single shape every nearby occurrence is projected through.
 *
 * `stripNearBy` in core/geo.ts is the real PII boundary; this is the second
 * one. The raw rows carry the name and email of whoever filed each report, and
 * an MCP tool leaking those would not just expose them once — it would persist
 * a stranger's details in a model transcript. Fields are listed explicitly so
 * that a new field appearing upstream cannot ride along by accident. There is
 * deliberately no raw or verbose passthrough option.
 */
export function projectNearBy(n: {
  numero: string;
  descricao: string | null;
  referencia: string | null;
  tipo: string;
  tipo_id: number;
  area: string;
  freguesia: string;
  estado: string;
  lat: number;
  lng: number;
  distance: number;
}) {
  return {
    numero: n.numero,
    descricao: n.descricao,
    referencia: n.referencia,
    tipo: n.tipo,
    tipo_id: n.tipo_id,
    area: n.area,
    freguesia: n.freguesia,
    estado: n.estado,
    lat: Number(n.lat.toFixed(6)),
    lng: Number(n.lng.toFixed(6)),
    distance_m: Math.round(n.distance),
  };
}

/**
 * Same treatment for my own occurrences.
 *
 * `MyOccurrence` carries an index signature, so the portal's rows reach us
 * with whatever fields it feels like sending — including, on the evidence of
 * the nearBy shape, a `requerente` and an `email`. Those are the account
 * holder's own details rather than a stranger's, which is milder, but there is
 * still no reason to spill them into a transcript.
 */
function projectMine(r: MyOccurrence) {
  return {
    numero: r.numero,
    tipo: r.tipo,
    estado: r.naminharua_estado ?? r.estado ?? 'unknown',
    descricao: r.descricao ?? null,
  };
}

/* ------------------------------------------------------------------ helpers */

/**
 * Descriptions are read by a council worker in Lisbon.
 *
 * A heuristic, deliberately: it warns, never blocks. Portuguese diacritics are
 * strong evidence the text is already Portuguese; otherwise a couple of
 * distinctly English function words are enough to raise it. A false positive
 * costs one line in the preview.
 */
const ENGLISH_MARKERS =
  /\b(the|and|is|are|was|were|there|this|that|with|from|have|has|been|please|street|garbage|rubbish|broken|near|outside|pavement|sidewalk)\b/gi;

export function looksEnglish(text: string): boolean {
  if (/[áàâãéêíóôõúçÁÀÂÃÉÊÍÓÔÕÚÇ]/.test(text)) return false;
  return (text.match(ENGLISH_MARKERS) ?? []).length >= 2;
}

function ok(text: string, structured: Record<string, unknown>): CallToolResult {
  return { content: [{ type: 'text', text }], structuredContent: structured };
}

/**
 * Surface failures as tool errors rather than protocol errors, so the model
 * sees the message and can act on it — `resolveType`'s ambiguity list and
 * `loadPhoto`'s conversion hint are only useful if they arrive intact.
 */
function fail(message: string): CallToolResult {
  return { content: [{ type: 'text', text: `Error: ${message}` }], isError: true };
}

async function guarded(fn: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof NmrError) {
      const body = err.body ? ` Portal said: ${err.body.slice(0, 300)}` : '';
      return fail(`${err.message}${body}`);
    }
    if (err instanceof Error) return fail(err.message);
    return fail(String(err));
  }
}

function sessionKey(id: string | undefined): string {
  return id ?? 'stdio';
}

/* -------------------------------------------------------------------- server */

export function buildServer(): McpServer {
  const server = new McpServer(
    { name: 'naminharua', version: '0.1.0' },
    {
      instructions:
        'Find and file street-level occurrence reports with Lisbon City Council ' +
        '(Na Minha Rua LX). Only the Lisbon municipality is covered.\n\n' +
        'report_occurrence creates a real work order that dispatches a council worker. ' +
        'It cannot be undone and there is no delete endpoint. It therefore takes two ' +
        'calls: the first resolves and returns a preview with a confirmation_token, the ' +
        'second submits. Show the user the preview — the resolved address, the ' +
        'freguesia and any possible duplicates — and get their approval before making ' +
        'the second call.\n\n' +
        'Reports are read by a council worker, so descriptions must be written in ' +
        'Portuguese. If the user describes the problem in another language, translate ' +
        'it and show them the Portuguese text you are going to send.\n\n' +
        'Photos cannot be passed through the conversation — an image the user attached ' +
        'to the chat is not something you can forward to a tool. Photos must already be ' +
        'in the server\'s photo directory. Call list_photos to see what is there and to ' +
        'read the coordinate off the photo, rather than asking the user for a latitude ' +
        'and longitude they would have to look up.',
    },
  );

  /* ------------------------------------------------- list_occurrence_types */

  server.registerTool(
    'list_occurrence_types',
    {
      title: 'List occurrence types',
      description:
        'Browse or search the 127 occurrence types the portal accepts, across 12 areas. ' +
        'Matches Portuguese and English, so "pothole" works as well as "buraco". Call ' +
        'this to find the type slug or id that report_occurrence needs.',
      inputSchema: {
        search: z
          .string()
          .optional()
          .describe('Substring to match against the type name, slug, or English gloss.'),
        area: z
          .string()
          .optional()
          .describe('Restrict to one area, e.g. "Higiene Urbana" or "urban hygiene".'),
      },
      outputSchema: {
        count: z.number(),
        types: z.array(
          z.object({
            id: z.number(),
            slug: z.string(),
            descricao: z.string(),
            en: z.string().optional(),
            area: z.string(),
            area_en: z.string().optional(),
          }),
        ),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ search, area }) =>
      guarded(async () => {
        const session = await getSession();
        const tax = await getTaxonomy(session);
        const rows = searchTypes(tax, {
          ...(search ? { search } : {}),
          ...(area ? { area } : {}),
        });

        const types = rows.map((t) => ({
          id: t.id,
          slug: t.slug,
          descricao: t.descricao,
          ...(t.en ? { en: t.en } : {}),
          area: t.area,
          ...(t.areaEn ? { area_en: t.areaEn } : {}),
        }));

        const preview = types
          .slice(0, 40)
          .map((t) => `  ${t.id}  ${t.slug}${t.en ? ` — ${t.en}` : ''}`)
          .join('\n');
        const more = types.length > 40 ? `\n  ...and ${types.length - 40} more` : '';

        return ok(`${types.length} occurrence type(s).\n${preview}${more}`, {
          count: types.length,
          types,
        });
      }),
  );

  /* ------------------------------------------------------------ list_photos */

  server.registerTool(
    'list_photos',
    {
      title: 'List available photos',
      description:
        'List the images sitting in this server\'s photo directory, newest first, with ' +
        'their GPS coordinate where the photo carries one. Call this to find the ' +
        'filename to pass to report_occurrence, and to get a starting coordinate ' +
        'without asking the user to transcribe one.\n\n' +
        'The GPS is where the photographer was standing, not where the problem is. ' +
        'Someone standing in the road to photograph a pavement will resolve to the ' +
        'street rather than the building. Treat it as a starting point, always show the ' +
        'user the address it resolves to, and let them correct it.\n\n' +
        'This reads the local filesystem only; it does not contact the portal.',
      inputSchema: {
        limit: z.number().int().positive().max(100).default(25),
      },
      outputSchema: {
        directory: z.string(),
        count: z.number(),
        photos: z.array(
          z.object({
            filename: z.string(),
            bytes: z.number(),
            modified: z.string(),
            format: z.string(),
            portal_verified: z.boolean(),
            gps: z.object({ lat: z.number(), lng: z.number() }).optional(),
            note: z.string().optional(),
          }),
        ),
      },
      // Reads local disk, not the portal — so this one is a closed world.
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    async ({ limit }) =>
      guarded(async () => {
        const photos = await listPhotos(limit);
        const dir = photoRootSetting() ?? '(unset)';

        const lines = photos
          .map(
            (p) =>
              `  ${p.filename}  ${(p.bytes / 1024 / 1024).toFixed(1)} MB  ${p.modified}` +
              (p.gps ? `  gps ${p.gps.lat},${p.gps.lng}` : '  no gps') +
              (p.note ? `\n      ${p.note}` : ''),
          )
          .join('\n');

        return ok(
          `${photos.length} photo(s) in ${dir}:\n${lines}\n\n` +
            'GPS is where the photographer stood, not where the problem is — confirm the ' +
            'resolved address with the user before filing.',
          { directory: dir, count: photos.length, photos },
        );
      }),
  );

  /* ---------------------------------------------- find_nearby_occurrences */

  server.registerTool(
    'find_nearby_occurrences',
    {
      title: 'Find nearby occurrences',
      description:
        'Resolve a coordinate to its municipal address and list already-reported ' +
        'occurrences near it. Use this before filing, to check for duplicates.\n\n' +
        'IMPORTANT: results are scoped to the occurrence type you pass — the portal ' +
        'only returns nearby reports of that one type. An empty result means "no ' +
        'reports of THIS type here", never "nothing is reported here" and never "this ' +
        'location has no problems". Do not summarise it as the latter. The type is ' +
        'required for exactly this reason; there is no default.\n\n' +
        'Reporter names and emails are stripped before results leave the client and ' +
        'are not available through any option.',
      inputSchema: {
        lat: LAT,
        lng: LNG,
        occurrence_type: TYPE_QUERY,
        radius_m: z
          .number()
          .positive()
          .max(2000)
          .default(250)
          .describe('Only return occurrences within this many metres.'),
      },
      outputSchema: {
        address: z.string(),
        freguesia: z.string(),
        street_match: z.boolean(),
        warning: z.string().optional(),
        scoped_to_type: z.object({ id: z.number(), slug: z.string(), descricao: z.string() }),
        scope_note: z.string(),
        count: z.number(),
        occurrences: z.array(z.object(NEARBY_SHAPE)),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ lat, lng, occurrence_type, radius_m }) =>
      guarded(async () => {
        const session = await getSession();
        const tipo = resolveType(await getTaxonomy(session), occurrence_type);
        const located = await resolveLocation(session, { lat, lng }, tipo.id);

        const rows = located.nearBy
          .filter((n) => n.distance <= radius_m)
          .map(projectNearBy);

        const scopeNote =
          `Scoped to occurrence type ${tipo.id} (${tipo.descricao}). The portal returns ` +
          'only nearby reports of this type; an empty list does not mean the area is clear.';

        const structured = {
          address: located.geo.morada,
          freguesia: located.geo.freguesia_nome,
          street_match: located.streetMatch,
          ...(located.warning ? { warning: located.warning } : {}),
          scoped_to_type: { id: tipo.id, slug: tipo.slug, descricao: tipo.descricao },
          scope_note: scopeNote,
          count: rows.length,
          occurrences: rows,
        };

        const lines = rows
          .slice(0, 20)
          .map((n) => `  ${n.numero}  ${n.distance_m}m  ${n.estado}  ${n.descricao ?? ''}`)
          .join('\n');

        return ok(
          `${located.geo.morada} (${located.geo.freguesia_nome})\n` +
            `${rows.length} occurrence(s) of type ${tipo.id} within ${radius_m} m.\n` +
            `${scopeNote}\n${lines}` +
            (located.warning ? `\n\nWarning: ${located.warning}` : ''),
          structured,
        );
      }),
  );

  /* ------------------------------------------------- get_occurrence_status */

  server.registerTool(
    'get_occurrence_status',
    {
      title: 'Get occurrence status',
      description:
        'Look up the status of a report filed by this account. Pass an occurrence ' +
        'number (OCO/nnnnn/yyyy) for one report, or omit it to list recent ones. Use ' +
        'this to check whether a submission landed before retrying anything.',
      inputSchema: {
        numero: z
          .string()
          .optional()
          .describe('Occurrence number, e.g. OCO/12345/2026. Omit to list recent reports.'),
      },
      outputSchema: {
        found: z.boolean(),
        count: z.number(),
        occurrences: z.array(
          z.object({
            numero: z.string(),
            tipo: z.string(),
            estado: z.string(),
            descricao: z.string().nullable(),
          }),
        ),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ numero }) =>
      guarded(async () => {
        const session = await getSession();

        if (numero) {
          const hit = await getOccurrenceStatus(session, numero);
          if (!hit) {
            return ok(`No occurrence ${numero} among this account's reports.`, {
              found: false,
              count: 0,
              occurrences: [],
            });
          }
          const row = projectMine(hit);
          return ok(`${row.numero}  ${row.estado}  ${row.tipo}\n${row.descricao ?? ''}`, {
            found: true,
            count: 1,
            occurrences: [row],
          });
        }

        const rows = (await listMyOccurrences(session, { pageSize: 20 })).map(projectMine);
        return ok(
          `${rows.length} report(s).\n` +
            rows.map((r) => `  ${r.numero}  ${r.estado}  ${r.tipo}`).join('\n'),
          { found: rows.length > 0, count: rows.length, occurrences: rows },
        );
      }),
  );

  /* ------------------------------------------------------ report_occurrence */

  server.registerTool(
    'report_occurrence',
    {
      title: 'Report an occurrence to Lisbon City Council',
      description:
        'File a street-level occurrence report with Lisbon City Council.\n\n' +
        'THIS CREATES A REAL WORK ORDER. A council worker reads it and is dispatched. ' +
        'There is no undo and no delete endpoint, and a wrong or duplicate report ' +
        'wastes public money.\n\n' +
        'It therefore takes TWO calls:\n' +
        '  1. Call WITHOUT confirmation_token. Nothing is submitted. You get back the ' +
        'fully resolved payload — the address the coordinate maps to, the freguesia, ' +
        'the exact description text, any warnings, and any open reports of the same ' +
        'type within 50 m — plus a confirmation_token.\n' +
        '  2. Show that preview to the user, in full, and get their explicit approval. ' +
        'Then call again with the token to submit.\n\n' +
        'Do not make both calls in one turn without the user having seen and approved ' +
        `the preview. The token is single-use and expires after ${Math.round(
          TOKEN_TTL_MS / 60000,
        )} minutes.\n\n` +
        'The description must be in Portuguese — a council worker reads it. If the user ' +
        'described the problem in another language, translate it and show them the ' +
        'Portuguese you are sending as part of step 2.',
      inputSchema: {
        occurrence_type: TYPE_QUERY,
        lat: LAT,
        lng: LNG,
        description: z
          .string()
          .min(1)
          .max(2000)
          .describe(
            'What is wrong, in Portuguese, max 2000 characters. Be specific enough that ' +
              'a worker arriving at the address can find the problem.',
          ),
        reference: z
          .string()
          .optional()
          .describe('Optional landmark or extra reference, e.g. "em frente ao número 12".'),
        photo_paths: z
          .array(z.string())
          .optional()
          .describe(
            'Image files to attach, read from the directory named by NMR_PHOTO_DIR on ' +
              'the machine running this server. JPEG is the only format confirmed to ' +
              'work; HEIC (the iPhone default) is warned about and should be converted ' +
              'first. Paths outside that directory are refused.',
          ),
        confirmation_token: z
          .string()
          .optional()
          .describe(
            'Omit on the first call. Pass the token from that call — after the user has ' +
              'approved the preview — to actually submit.',
          ),
      },
      outputSchema: {
        status: z.enum(['awaiting_confirmation', 'filed']),
        confirmation_token: z.string().optional(),
        expires_in_seconds: z.number().optional(),
        payload_hash: z.string(),
        occurrence: z.object({ id: z.number(), numero: z.string() }).optional(),
        type: z.object({ id: z.number(), slug: z.string(), descricao: z.string(), area: z.string() }),
        address: z.string(),
        freguesia: z.string(),
        submitted_point: z.object({ lat: z.number(), lng: z.number() }),
        street_match: z.boolean(),
        description: z.string(),
        photos: z.array(z.object({ filename: z.string(), bytes: z.number() })),
        warnings: z.array(z.string()),
        possible_duplicates: z.array(z.object(NEARBY_SHAPE)),
      },
      annotations: {
        readOnlyHint: false,
        // Nothing is deleted, so "destructive" is a stretch on the letter of the
        // spec. It is the honest signal available: the effect is irreversible and
        // lands on a stranger's work queue, and the practical use of this hint is
        // to make clients confirm. Understating it to get a smoother call is
        // exactly the wrong trade here.
        destructiveHint: true,
        idempotentHint: false,
        openWorldHint: true,
      },
    },
    async (args, extra) =>
      guarded(async () => {
        const key = sessionKey(extra.sessionId);

        /* ---- second call: redeem and submit ---- */
        if (args.confirmation_token) {
          const prepared = confirmations.redeem(key, args.confirmation_token);

          const approved = await askUserToConfirm(server, prepared);
          if (approved === 'declined') {
            return fail(
              'The user declined the submission when asked to confirm. Nothing was ' +
                'filed. Do not retry without new instructions from them.',
            );
          }

          const result = await submitReport(await getSession(), prepared);
          return ok(
            `Filed with Lisbon City Council: ${result.numero} (id ${result.id}).\n` +
              `${prepared.obj.geo.morada} — ${prepared.tipo.descricao}`,
            {
              ...previewFields(prepared),
              status: 'filed' as const,
              occurrence: { id: result.id, numero: result.numero },
            },
          );
        }

        /* ---- first call: resolve, hold, submit nothing ---- */
        const photos: Photo[] = [];
        for (const path of args.photo_paths ?? []) {
          photos.push(await loadPhoto(await resolvePhotoPath(path)));
        }

        const prepared = await prepareReport(await getSession(), {
          type: args.occurrence_type,
          at: { lat: args.lat, lng: args.lng },
          descricao: args.description,
          ...(args.reference ? { referencia: args.reference } : {}),
          photos,
        });

        if (looksEnglish(prepared.obj.descricao)) {
          prepared.warnings.push(
            'The description looks like English. Reports are read by a Lisbon council ' +
              'worker and should be written in Portuguese. Translate it, then re-run this ' +
              'first step with the Portuguese text so the user approves what will be sent.',
          );
        }
        if (photos.length === 0) {
          prepared.warnings.push(
            'No photo attached. Not required, but a photo makes the report much easier ' +
              'for the council to act on.',
          );
        }

        const pending = confirmations.issue(key, prepared);
        const fields = previewFields(prepared);

        const dupes = fields.possible_duplicates.length
          ? `\n\n${fields.possible_duplicates.length} open report(s) of this type within 50 m:\n` +
            fields.possible_duplicates
              .slice(0, 5)
              .map((d) => `  ${d.numero}  ${d.distance_m}m  ${d.estado}  ${d.descricao ?? ''}`)
              .join('\n')
          : '';

        return ok(
          'NOT SUBMITTED — this is the preview. Show it to the user and get their ' +
            'approval, then call report_occurrence again with the confirmation_token.\n\n' +
            `Type       ${fields.type.id}  ${fields.type.descricao}\n` +
            `Area       ${fields.type.area}\n` +
            `Address    ${fields.address}\n` +
            `Freguesia  ${fields.freguesia}\n` +
            `Point      ${fields.submitted_point.lat}, ${fields.submitted_point.lng}\n` +
            `Photos     ${
              fields.photos.length ? fields.photos.map((p) => p.filename).join(', ') : 'none'
            }\n\n` +
            `Description (this exact text will be sent):\n${fields.description}` +
            dupes +
            (fields.warnings.length ? `\n\nWarnings:\n- ${fields.warnings.join('\n- ')}` : ''),
          {
            ...fields,
            status: 'awaiting_confirmation' as const,
            confirmation_token: pending.token,
            expires_in_seconds: Math.round((pending.expiresAt - Date.now()) / 1000),
          },
        );
      }),
  );

  return server;
}

/**
 * The fields shared by the preview and the filed result.
 *
 * Built from the same `PreparedReport` in both cases, so what the user
 * approved and what was filed are the same object rather than two
 * re-resolutions that could disagree.
 */
function previewFields(prepared: PreparedReport) {
  const g = prepared.obj.geo;
  return {
    payload_hash: hashPayload(prepared),
    type: {
      id: prepared.tipo.id,
      slug: prepared.tipo.slug,
      descricao: prepared.tipo.descricao,
      area: prepared.tipo.area,
    },
    address: g.morada,
    freguesia: `${g.freguesia_nome} (${g.freguesia_id})`,
    submitted_point: { lat: Number(g.lat.toFixed(6)), lng: Number(g.lon.toFixed(6)) },
    street_match: g.idtipo_original === '8',
    description: prepared.obj.descricao,
    photos: prepared.photos.map((p) => ({ filename: p.filename, bytes: p.bytes.length })),
    warnings: prepared.warnings,
    possible_duplicates: prepared.possibleDuplicates.map(projectNearBy),
  };
}

/* --------------------------------------------------------------- elicitation */

/**
 * Ask the client to put the submission in front of a human.
 *
 * The two-call token guarantees the preview reaches the transcript; it cannot
 * guarantee anyone read it, because a model may make both calls in one turn.
 * MCP elicitation closes that gap where the client supports it — this is the
 * closest thing to the CLI's TTY prompt that the protocol offers.
 *
 * Fails closed. If the client claims elicitation and then errors, we do not
 * quietly fall back to submitting: the whole point is that no one has
 * confirmed. Set NMR_MCP_ELICIT=off to skip it if a client's implementation is
 * broken and you are relying on the token gate alone.
 */
async function askUserToConfirm(
  server: McpServer,
  prepared: PreparedReport,
): Promise<'approved' | 'declined' | 'unavailable'> {
  if (process.env['NMR_MCP_ELICIT'] === 'off') return 'unavailable';
  if (!server.server.getClientCapabilities()?.elicitation) return 'unavailable';

  const g = prepared.obj.geo;
  const result = await server.server.elicitInput({
    message:
      'File this report with Lisbon City Council? This dispatches a council worker ' +
      'and cannot be undone.\n\n' +
      `${prepared.tipo.descricao}\n${g.morada} — ${g.freguesia_nome}\n\n` +
      prepared.obj.descricao,
    requestedSchema: {
      type: 'object',
      properties: {
        confirm: {
          type: 'boolean',
          title: 'File this report',
          description: 'Yes, submit it to Lisbon City Council.',
        },
      },
      required: ['confirm'],
    },
  });

  if (result.action !== 'accept') return 'declined';
  return result.content?.['confirm'] === true ? 'approved' : 'declined';
}

/* --------------------------------------------------------------------- main */

async function main(): Promise<void> {
  // Same cheap guard the CLI runs: refuse to serve at all if the coordinate
  // projection has drifted, rather than resolving addresses that may be wrong.
  verifyProjection();

  if (process.env['MCP_TRANSPORT'] === 'http') {
    await serveHttp();
    return;
  }

  await buildServer().connect(new StdioServerTransport());
  warnAboutPhotoRoot();
}

/**
 * Streamable HTTP, one transport and one server per session.
 *
 * A `StreamableHTTPServerTransport` in stateful mode owns exactly one session
 * — `sessionId` is a property of the instance. Sharing one across clients
 * looks like it works against a single well-behaved client and then fails
 * against a real one: a reconnect arrives wanting a new session, the transport
 * already holds one, and requests carrying the other id are answered with 404.
 *
 * So sessions are tracked in a map and each gets its own transport and its own
 * McpServer. That also makes the session-keyed confirmation store meaningful:
 * a token minted in one session is not redeemable from another.
 */
async function serveHttp(): Promise<void> {
  const { createServer } = await import('node:http');
  const port = Number(process.env['MCP_PORT'] ?? 8598);
  const host = process.env['MCP_HOST'] ?? '127.0.0.1';

  const transports = new Map<string, StreamableHTTPServerTransport>();

  createServer((req, res) => {
    void (async () => {
      try {
        const existing = req.headers['mcp-session-id'];
        const sid = Array.isArray(existing) ? existing[0] : existing;

        if (sid) {
          const transport = transports.get(sid);
          if (!transport) {
            // Unknown session: 404 is what the spec asks for, and it tells a
            // client to re-initialize rather than retry a dead id forever.
            res.writeHead(404, { 'Content-Type': 'application/json' });
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                error: { code: -32001, message: 'Unknown or expired session' },
                id: null,
              }),
            );
            return;
          }
          await transport.handleRequest(req, res);
          return;
        }

        if (req.method !== 'POST') {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              jsonrpc: '2.0',
              error: { code: -32000, message: 'Expected an initialize request' },
              id: null,
            }),
          );
          return;
        }

        const transport = new StreamableHTTPServerTransport({
          sessionIdGenerator: () => randomUUID(),
          onsessioninitialized: (id) => {
            transports.set(id, transport);
          },
          onsessionclosed: (id) => {
            transports.delete(id);
            // Drop any approved-but-unsubmitted reports with the session that
            // approved them, rather than leaving photo bytes pinned in memory.
            confirmations.clear(id);
          },
        });

        // The SDK is not compiled with exactOptionalPropertyTypes, so its
        // `onclose?: () => void` does not structurally satisfy the stricter
        // Transport this repo infers. Behaviourally identical; the cast is
        // scoped to this call rather than relaxing the setting repo-wide.
        const server = buildServer();
        await server.connect(transport as unknown as Parameters<typeof server.connect>[0]);
        await transport.handleRequest(req, res);
      } catch (err) {
        process.stderr.write(
          `request failed: ${err instanceof Error ? err.message : String(err)}\n`,
        );
        if (!res.headersSent) res.writeHead(500).end();
      }
    })();
  }).listen(port, host, () => {
    process.stderr.write(`naminharua MCP on http://${host}:${port}/\n`);
    warnAboutPhotoRoot();
  });
}

function warnAboutPhotoRoot(): void {
  if (!photoRootSetting()) {
    process.stderr.write(
      'note: NMR_PHOTO_DIR is unset, so photo attachments are disabled. Set it to the ' +
        'directory holding report photos to enable them.\n',
    );
  }
}

// Only run when invoked directly, so tests can import buildServer() without
// the server grabbing stdio out from under the test runner.
const entry = process.argv[1];
if (entry && resolve(entry) === fileURLToPath(import.meta.url)) {
  main().catch((err: unknown) => {
    process.stderr.write(`error: ${err instanceof Error ? err.message : String(err)}\n`);
    process.exit(1);
  });
}
