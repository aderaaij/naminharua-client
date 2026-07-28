import { NmrError, NmrAuthError } from './types.ts';

export const ORIGIN = 'https://naminharualx.cm-lisboa.pt';
export const APP_BASE = `${ORIGIN}/gopiv2`;
export const API_BASE = `${APP_BASE}/naminharuav2`;

/**
 * Minimal single-origin cookie jar.
 *
 * The portal uses one cookie (JSESSIONID) on one host, so there is no need
 * for domain/path matching. Tomcat rotates the session id on login, so the
 * jar must be writable after the login POST, not just seeded once.
 */
export class CookieJar {
  private cookies = new Map<string, string>();

  get size(): number {
    return this.cookies.size;
  }

  setFromResponse(res: Response): void {
    for (const raw of res.headers.getSetCookie()) {
      const pair = raw.split(';', 1)[0];
      if (!pair) continue;
      const eq = pair.indexOf('=');
      if (eq < 1) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      // An empty value with an expiry in the past is a deletion.
      if (value === '') this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  header(): string | undefined {
    if (this.cookies.size === 0) return undefined;
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  toJSON(): Record<string, string> {
    return Object.fromEntries(this.cookies);
  }

  static fromJSON(obj: Record<string, string>): CookieJar {
    const jar = new CookieJar();
    for (const [k, v] of Object.entries(obj)) jar.cookies.set(k, v);
    return jar;
  }
}

/**
 * The portal is an AngularJS app; requests that do not look like they came
 * from it are more likely to trip a filter. Mirror the browser's headers.
 */
const BROWSER_HEADERS: Record<string, string> = {
  Accept: 'application/json, text/plain, */*',
  'Accept-Language': 'pt-PT,pt;q=0.9,en;q=0.8',
  Referer: `${APP_BASE}/naminharua/index.jsp`,
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 ' +
    '(KHTML, like Gecko) Chrome/150.0.0.0 Safari/537.36',
};

export type RequestBody = string | FormData | URLSearchParams | Uint8Array;

export interface RequestOptions {
  method?: string;
  /** Query parameters. Undefined and null values are dropped. */
  query?: Record<string, string | number | undefined | null>;
  body?: RequestBody;
  headers?: Record<string, string>;
  redirect?: 'follow' | 'manual' | 'error';
  /** Absolute URL, bypassing API_BASE. */
  absolute?: boolean;
}

export function buildUrl(
  path: string,
  query?: RequestOptions['query'],
  absolute = false,
): string {
  const url = new URL(absolute ? path : `${API_BASE}${path}`);
  for (const [k, v] of Object.entries(query ?? {})) {
    if (v === undefined || v === null) continue;
    url.searchParams.set(k, String(v));
  }
  return url.toString();
}

/**
 * One HTTP call with the jar applied. Throws on non-2xx, mapping 401/403 to
 * NmrAuthError so callers can distinguish "log in again" from "real failure".
 */
export async function request(
  jar: CookieJar,
  path: string,
  opts: RequestOptions = {},
): Promise<Response> {
  const url = buildUrl(path, opts.query, opts.absolute);
  const headers: Record<string, string> = { ...BROWSER_HEADERS, ...opts.headers };
  const cookie = jar.header();
  if (cookie) headers['Cookie'] = cookie;

  const init: RequestInit = { method: opts.method ?? 'GET', headers };
  if (opts.body !== undefined) init.body = opts.body;
  if (opts.redirect !== undefined) init.redirect = opts.redirect;

  const res = await fetch(url, init);
  jar.setFromResponse(res);

  if (res.status === 401 || res.status === 403) {
    throw new NmrAuthError(
      `Not authenticated (${res.status}). The session cookie is missing or expired — run \`nmr login\`.`,
      res.status,
      await safeText(res),
      url,
    );
  }
  if (!res.ok && !(opts.redirect === 'manual' && isRedirect(res.status))) {
    throw new NmrError(
      `${init.method} ${stripOrigin(url)} failed with ${res.status}`,
      res.status,
      await safeText(res),
      url,
    );
  }
  return res;
}

export async function requestJson<T>(
  jar: CookieJar,
  path: string,
  opts: RequestOptions = {},
): Promise<T> {
  const res = await request(jar, path, opts);
  const text = await res.text();
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new NmrError(
      `Expected JSON from ${stripOrigin(buildUrl(path, opts.query, opts.absolute))} ` +
        `but got ${res.headers.get('content-type') ?? 'no content-type'}. ` +
        `The API shape may have changed.`,
      res.status,
      text.slice(0, 500),
      buildUrl(path, opts.query, opts.absolute),
    );
  }
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

function stripOrigin(url: string): string {
  return url.startsWith(ORIGIN) ? url.slice(ORIGIN.length) : url;
}

async function safeText(res: Response): Promise<string> {
  try {
    return (await res.text()).slice(0, 2000);
  } catch {
    return '';
  }
}
