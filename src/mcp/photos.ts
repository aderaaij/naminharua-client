/**
 * Where the MCP server is allowed to read photos from.
 *
 * The CLI takes whatever path a human types, which is fine — they picked it.
 * The MCP tool takes a path a *model* chose, and hands the bytes to a
 * government server. That is a different threat model: a prompt-injected or
 * simply confused model can point `photo_paths` anywhere the process can read.
 *
 * `loadPhoto` already rejects unknown extensions, so `~/.ssh/id_rsa` will not
 * upload. That is not enough on its own — a `.png` anywhere on the disk still
 * would. So reads are confined to one directory, named by NMR_PHOTO_DIR, and
 * refused entirely when it is unset. Fail closed: a report filed without its
 * evidence is recoverable, a file posted to a council's servers is not.
 */
import { open, readdir, realpath, stat } from 'node:fs/promises';
import { extname, isAbsolute, join, resolve, sep } from 'node:path';
import type { LatLng } from '../core/types.ts';
import { readJpegGps } from './exif.ts';

export function photoRootSetting(): string | undefined {
  const raw = process.env['NMR_PHOTO_DIR']?.trim();
  return raw ? resolve(raw) : undefined;
}

export class PhotoPathError extends Error {}

/**
 * Resolve a caller-supplied photo path against the allowed root.
 *
 * Both sides are resolved through `realpath` before comparison, so a symlink
 * inside the root pointing out of it is caught — checking the literal string
 * would not catch that, and `..` traversal is only the obvious half of the
 * problem.
 */
export async function resolvePhotoPath(path: string): Promise<string> {
  const root = photoRootSetting();
  if (!root) {
    throw new PhotoPathError(
      'Photo attachments are disabled: NMR_PHOTO_DIR is not set. This server only reads ' +
        'images from one directory, so that a mistaken path cannot upload an unrelated ' +
        'file to the council. Set NMR_PHOTO_DIR to the folder holding the photos (e.g. ' +
        'NMR_PHOTO_DIR=~/Pictures/nmr) and restart, or file the report without photos.',
    );
  }

  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    throw new PhotoPathError(
      `NMR_PHOTO_DIR points at "${root}", which does not exist or is not readable. ` +
        'Fix the setting or file the report without photos.',
    );
  }

  // A relative path is interpreted against the root rather than the process
  // working directory — the caller has no idea what the cwd is, and guessing
  // would resolve somewhere neither of us intended.
  const requested = isAbsolute(path) ? path : resolve(realRoot, path);

  let real: string;
  try {
    real = await realpath(requested);
  } catch {
    throw new PhotoPathError(
      `Cannot read "${path}": no such file, or it is not readable. Photo paths are ` +
        `resolved inside ${realRoot}. Check the filename, or file the report without ` +
        'photos rather than filing one with no evidence attached.',
    );
  }

  if (real !== realRoot && !real.startsWith(realRoot + sep)) {
    throw new PhotoPathError(
      `Refusing to attach "${path}": it resolves outside ${realRoot}, which is the only ` +
        'directory this server reads photos from. Move the image into that directory ' +
        'first, or file the report without photos.',
    );
  }

  return real;
}

/* ------------------------------------------------------------------ listing */

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.gif', '.webp', '.heic']);

/**
 * How much of each file to read when looking for EXIF.
 *
 * A single APP1 segment cannot exceed 65533 bytes and sits near the start of
 * the file, so this is comfortably enough. Reading whole files would mean
 * pulling tens of megabytes off the NAS just to answer "what photos are
 * there?".
 */
const EXIF_SNIFF_BYTES = 192 * 1024;

export interface PhotoEntry {
  filename: string;
  bytes: number;
  modified: string;
  format: string;
  /** Only JPEG has ever been confirmed against the portal. */
  portal_verified: boolean;
  gps?: LatLng;
  note?: string;
}

async function sniffGps(path: string): Promise<LatLng | null> {
  let handle;
  try {
    handle = await open(path, 'r');
    const buf = Buffer.alloc(EXIF_SNIFF_BYTES);
    const { bytesRead } = await handle.read(buf, 0, EXIF_SNIFF_BYTES, 0);
    return readJpegGps(buf.subarray(0, bytesRead));
  } catch {
    return null;
  } finally {
    await handle?.close();
  }
}

/**
 * What is sitting in the photo directory, newest first.
 *
 * Exists so the caller can say "the one I just took" instead of transcribing a
 * filename off a phone. Non-recursive on purpose: a drop folder should be a
 * flat drop folder, and walking subtrees would make what gets attached depend
 * on directory layout nobody is looking at.
 */
export async function listPhotos(limit = 25): Promise<PhotoEntry[]> {
  const root = photoRootSetting();
  if (!root) {
    throw new PhotoPathError(
      'NMR_PHOTO_DIR is not set, so there is no photo directory to list. Set it to the ' +
        'folder your phone drops photos into.',
    );
  }

  let realRoot: string;
  try {
    realRoot = await realpath(root);
  } catch {
    throw new PhotoPathError(
      `NMR_PHOTO_DIR points at "${root}", which does not exist or is not readable.`,
    );
  }

  const names = await readdir(realRoot);
  const entries: PhotoEntry[] = [];

  for (const name of names) {
    const ext = extname(name).toLowerCase();
    if (!IMAGE_EXTENSIONS.has(ext)) continue;

    const full = join(realRoot, name);
    let info;
    try {
      info = await stat(full);
    } catch {
      continue;
    }
    if (!info.isFile()) continue;

    const isJpeg = ext === '.jpg' || ext === '.jpeg';
    const gps = isJpeg ? await sniffGps(full) : null;

    entries.push({
      filename: name,
      bytes: info.size,
      modified: info.mtime.toISOString(),
      format: ext.slice(1),
      portal_verified: isJpeg,
      ...(gps ? { gps } : {}),
      ...(ext === '.heic'
        ? {
            note:
              'HEIC. The portal has only ever been observed accepting JPEG, and council ' +
              'staff may not be able to open a HEIC even if it uploads. Convert it to ' +
              'JPEG before attaching, or set the iPhone camera to "Most Compatible".',
          }
        : !isJpeg
          ? { note: `${ext.slice(1)} is not a format confirmed against the portal; JPEG is.` }
          : !gps
            ? { note: 'No GPS in this photo — you will need to supply coordinates yourself.' }
            : {}),
    });
  }

  entries.sort((a, b) => b.modified.localeCompare(a.modified));
  return entries.slice(0, limit);
}
