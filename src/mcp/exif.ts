/**
 * Minimal JPEG EXIF GPS reader.
 *
 * A photo of a problem usually already knows where it was taken, so reading
 * the coordinate off the file beats asking a human to transcribe one. But note
 * what this is *for*: it seeds `find_nearby_occurrences` / `report_occurrence`
 * with a starting coordinate that the caller then confirms against a resolved
 * address. It is not an authority on where the problem is.
 *
 * Two reasons for that caution, one from this repo and one from the format:
 *
 *  - Photo GPS is where the photographer stood, not where the problem is.
 *    Standing in the road to photograph a pavement resolves to the street
 *    rather than the building, which is the unverified `idtipo: "8"` submit
 *    shape. See README § Gotchas.
 *  - A misparse here would file a report against the wrong address, which is
 *    exactly the class of failure `verifyProjection` exists to prevent. So
 *    everything below is bounds-checked and returns null rather than guessing:
 *    a missing coordinate is a prompt for the human, a wrong one is a wasted
 *    work order.
 *
 * Only the four GPS tags actually needed are decoded. This is deliberately not
 * a general EXIF library.
 */
import type { LatLng } from '../core/types.ts';

/** EXIF tags. IFD0 carries the pointer; the rest live in the GPS sub-IFD. */
const TAG_GPS_IFD_POINTER = 0x8825;
const TAG_GPS_LAT_REF = 0x0001;
const TAG_GPS_LAT = 0x0002;
const TAG_GPS_LNG_REF = 0x0003;
const TAG_GPS_LNG = 0x0004;

const TYPE_RATIONAL = 5;

interface Cursor {
  view: DataView;
  /** All EXIF offsets are relative to the start of the TIFF header. */
  tiff: number;
  little: boolean;
}

function u16(c: Cursor, offset: number): number | null {
  if (offset < 0 || offset + 2 > c.view.byteLength) return null;
  return c.view.getUint16(offset, c.little);
}

function u32(c: Cursor, offset: number): number | null {
  if (offset < 0 || offset + 4 > c.view.byteLength) return null;
  return c.view.getUint32(offset, c.little);
}

/** A RATIONAL is two uint32s: numerator then denominator. */
function rational(c: Cursor, offset: number): number | null {
  const num = u32(c, offset);
  const den = u32(c, offset + 4);
  if (num === null || den === null || den === 0) return null;
  return num / den;
}

/**
 * Locate the EXIF TIFF header inside a JPEG.
 *
 * Walks the segment chain rather than assuming APP1 comes first — a JFIF APP0
 * segment very often precedes it. Stops at SOS, after which the bytes are
 * entropy-coded image data and no longer segment-structured.
 */
function findTiffHeader(bytes: Uint8Array): number | null {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return null;

  let pos = 2;
  while (pos + 4 <= bytes.length) {
    if (bytes[pos] !== 0xff) return null;
    const marker = bytes[pos + 1];
    if (marker === undefined) return null;

    // Padding and standalone markers carry no length field.
    if (marker === 0xff || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      pos += 2;
      continue;
    }
    // Start of scan / end of image: metadata is behind us.
    if (marker === 0xda || marker === 0xd9) return null;

    const hi = bytes[pos + 2];
    const lo = bytes[pos + 3];
    if (hi === undefined || lo === undefined) return null;
    const segLen = (hi << 8) | lo;
    if (segLen < 2 || pos + 2 + segLen > bytes.length) return null;

    if (marker === 0xe1 && segLen >= 8) {
      // APP1 payload begins "Exif\0\0", then the TIFF header.
      const tag = bytes.subarray(pos + 4, pos + 10);
      if (
        tag.length === 6 &&
        tag[0] === 0x45 && // E
        tag[1] === 0x78 && // x
        tag[2] === 0x69 && // i
        tag[3] === 0x66 && // f
        tag[4] === 0x00 &&
        tag[5] === 0x00
      ) {
        return pos + 10;
      }
    }

    pos += 2 + segLen;
  }
  return null;
}

/** Find one tag in an IFD. Returns the entry's offset, or null. */
function findEntry(c: Cursor, ifdOffset: number, tag: number): number | null {
  const count = u16(c, ifdOffset);
  if (count === null) return null;
  for (let i = 0; i < count; i++) {
    const entry = ifdOffset + 2 + i * 12;
    if (entry + 12 > c.view.byteLength) return null;
    if (u16(c, entry) === tag) return entry;
  }
  return null;
}

/**
 * Decode a GPSLatitude/GPSLongitude entry: three RATIONALs — degrees, minutes,
 * seconds. 24 bytes cannot fit in the 4-byte value field, so the field always
 * holds an offset.
 */
function degrees(c: Cursor, entryOffset: number): number | null {
  if (u16(c, entryOffset + 2) !== TYPE_RATIONAL) return null;
  if (u32(c, entryOffset + 4) !== 3) return null;

  const valueOffset = u32(c, entryOffset + 8);
  if (valueOffset === null) return null;
  const base = c.tiff + valueOffset;

  const d = rational(c, base);
  const m = rational(c, base + 8);
  const s = rational(c, base + 16);
  if (d === null || m === null || s === null) return null;

  return d + m / 60 + s / 3600;
}

/**
 * Decode a hemisphere reference: a 2-byte ASCII string, so it is stored inline
 * in the value field rather than at an offset.
 */
function hemisphere(c: Cursor, entryOffset: number): string | null {
  if (entryOffset + 9 > c.view.byteLength) return null;
  const ch = c.view.getUint8(entryOffset + 8);
  return String.fromCharCode(ch).toUpperCase();
}

/**
 * Read the GPS coordinate from a JPEG, or null if it has none.
 *
 * Never throws: a photo with no EXIF, truncated EXIF, or EXIF this does not
 * understand is simply a photo whose location we do not know.
 */
export function readJpegGps(bytes: Uint8Array): LatLng | null {
  const tiff = findTiffHeader(bytes);
  if (tiff === null) return null;
  if (tiff + 8 > bytes.length) return null;

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // "II" little-endian (Intel) or "MM" big-endian (Motorola). Apple writes MM.
  const b0 = bytes[tiff];
  const b1 = bytes[tiff + 1];
  let little: boolean;
  if (b0 === 0x49 && b1 === 0x49) little = true;
  else if (b0 === 0x4d && b1 === 0x4d) little = false;
  else return null;

  const c: Cursor = { view, tiff, little };
  if (u16(c, tiff + 2) !== 42) return null;

  const ifd0 = u32(c, tiff + 4);
  if (ifd0 === null) return null;

  const gpsPointer = findEntry(c, tiff + ifd0, TAG_GPS_IFD_POINTER);
  if (gpsPointer === null) return null;
  const gpsOffset = u32(c, gpsPointer + 8);
  if (gpsOffset === null) return null;
  const gpsIfd = tiff + gpsOffset;

  const latEntry = findEntry(c, gpsIfd, TAG_GPS_LAT);
  const lngEntry = findEntry(c, gpsIfd, TAG_GPS_LNG);
  const latRefEntry = findEntry(c, gpsIfd, TAG_GPS_LAT_REF);
  const lngRefEntry = findEntry(c, gpsIfd, TAG_GPS_LNG_REF);
  if (latEntry === null || lngEntry === null) return null;

  const latAbs = degrees(c, latEntry);
  const lngAbs = degrees(c, lngEntry);
  if (latAbs === null || lngAbs === null) return null;

  // Without a hemisphere the sign is unknown, and guessing north-east would
  // silently move a Lisbon coordinate into the Atlantic or beyond. Refuse.
  const latRef = latRefEntry === null ? null : hemisphere(c, latRefEntry);
  const lngRef = lngRefEntry === null ? null : hemisphere(c, lngRefEntry);
  if (latRef === null || lngRef === null) return null;
  if (!'NS'.includes(latRef) || !'EW'.includes(lngRef)) return null;

  const lat = latRef === 'S' ? -latAbs : latAbs;
  const lng = lngRef === 'W' ? -lngAbs : lngAbs;

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;

  // Six decimal places is ~0.1 m — well past what a phone GPS resolves, and it
  // keeps the value readable in a preview.
  return { lat: Number(lat.toFixed(6)), lng: Number(lng.toFixed(6)) };
}
