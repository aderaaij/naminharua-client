import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { APP_BASE, CookieJar, request, requestJson } from './http.ts';
import { NmrAuthError, type Utilizador } from './types.ts';

export function cacheDir(): string {
  return resolve(process.env['NMR_CACHE_DIR'] ?? '.cache');
}

function sessionPath(): string {
  return join(cacheDir(), 'session.json');
}

interface StoredSession {
  cookies: Record<string, string>;
  savedAt: string;
  user?: Pick<Utilizador, 'email' | 'nome'>;
}

/**
 * An authenticated handle on the portal. Everything in core/ takes one of
 * these rather than reaching for credentials itself.
 */
export class Session {
  readonly jar: CookieJar;
  private savedAt: Date;

  private constructor(jar: CookieJar, savedAt: Date) {
    this.jar = jar;
    this.savedAt = savedAt;
  }

  /** Age of the stored cookie. Useful for reasoning about session lifetime. */
  get age(): number {
    return Date.now() - this.savedAt.getTime();
  }

  static empty(): Session {
    return new Session(new CookieJar(), new Date());
  }

  static async load(): Promise<Session | null> {
    let raw: string;
    try {
      raw = await readFile(sessionPath(), 'utf8');
    } catch {
      return null;
    }
    try {
      const stored = JSON.parse(raw) as StoredSession;
      if (!stored.cookies || Object.keys(stored.cookies).length === 0) return null;
      return new Session(CookieJar.fromJSON(stored.cookies), new Date(stored.savedAt));
    } catch {
      return null;
    }
  }

  async save(user?: Utilizador): Promise<void> {
    const path = sessionPath();
    await mkdir(dirname(path), { recursive: true });
    const stored: StoredSession = {
      cookies: this.jar.toJSON(),
      savedAt: new Date().toISOString(),
      ...(user ? { user: { email: user.email, nome: user.nome } } : {}),
    };
    // 0600: this file is a bearer credential.
    await writeFile(path, JSON.stringify(stored, null, 2), { mode: 0o600 });
    this.savedAt = new Date();
  }

  /** The auth smoke test. Returns the user, or throws NmrAuthError. */
  async whoami(): Promise<Utilizador> {
    return requestJson<Utilizador>(this.jar, '/utilizador');
  }

  async isValid(): Promise<boolean> {
    try {
      await this.whoami();
      return true;
    } catch (err) {
      if (err instanceof NmrAuthError) return false;
      throw err;
    }
  }
}

export interface Credentials {
  username: string;
  password: string;
}

export function credentialsFromEnv(): Credentials {
  const username = process.env['NMR_USERNAME'];
  const password = process.env['NMR_PASSWORD'];
  if (!username || !password) {
    throw new Error(
      'Missing credentials. Copy .env.example to .env and set NMR_USERNAME and ' +
        'NMR_PASSWORD (the native email/password account, not Google/Apple SSO).',
    );
  }
  return { username, password };
}

/**
 * Log in and return a fresh session.
 *
 * The portal posts a plain form to /gopiv2/login.jsp with provider=AD. Tomcat
 * issues JSESSIONID on the landing page and rotates it on successful auth, so
 * we seed the jar with a GET first and let the POST overwrite it.
 *
 * login.jsp answers 200-with-the-form-again on bad credentials rather than an
 * error status, so success is decided by /utilizador, not by the POST.
 */
export async function login(creds: Credentials): Promise<Session> {
  const session = Session.empty();

  // Seed a session id.
  await request(session.jar, `${APP_BASE}/`, { absolute: true, redirect: 'manual' });

  const form = new URLSearchParams({
    username: creds.username,
    password: creds.password,
    provider: 'AD',
  });

  await request(session.jar, `${APP_BASE}/login.jsp`, {
    absolute: true,
    method: 'POST',
    body: form.toString(),
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Origin: 'https://naminharualx.cm-lisboa.pt',
      Referer: `${APP_BASE}/`,
    },
    // Do not follow the post-login redirect; we only want the cookie.
    redirect: 'manual',
  });

  let user: Utilizador;
  try {
    user = await session.whoami();
  } catch (err) {
    if (err instanceof NmrAuthError) {
      throw new NmrAuthError(
        'Login failed — the portal did not establish a session. Check NMR_USERNAME ' +
          'and NMR_PASSWORD. Note that Google/Apple SSO accounts will not work here; ' +
          'this client only implements the native (provider=AD) login.',
        err.status,
        err.body,
        err.url,
      );
    }
    throw err;
  }

  await session.save(user);
  return session;
}

/**
 * The entry point every command uses: reuse a stored session if it still
 * works, otherwise log in again. Keeps request volume down — the portal is a
 * municipal service, not a load-test target.
 */
export async function getSession(): Promise<Session> {
  const stored = await Session.load();
  if (stored && (await stored.isValid())) return stored;
  return login(credentialsFromEnv());
}
