/**
 * The submit gate.
 *
 * `report_occurrence` files a real work order with Lisbon City Council. A
 * council worker reads it and is dispatched; there is no undo and no delete
 * endpoint. The CLI guards this with `--confirm` plus a TTY prompt. MCP has no
 * TTY, so the guard has to live in the protocol: the first call resolves
 * everything and hands back a token, and only a second call carrying that
 * token submits.
 *
 * A `confirm: true` boolean would be weaker. A model that has decided to file
 * simply passes `true` on the first call and nothing has been confirmed by
 * anyone. A token it cannot predict forces a round trip, which puts the
 * resolved address, the freguesia and any nearby duplicates into the
 * transcript before anything is sent.
 *
 * Be clear about what this does and does not buy. It makes an *accidental*
 * single-call submission impossible, and it guarantees the resolved payload is
 * visible before the irreversible step. It cannot by itself force a human to
 * look: a model may call both tools in one turn. See `mcp.ts`, which
 * additionally asks the client to prompt the user via MCP elicitation whenever
 * the client supports it.
 */
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import type { PreparedReport } from '../core/submit.ts';

/**
 * How long an approved report stays submittable.
 *
 * Long enough to read a preview and decide, short enough that a token found in
 * an old transcript is inert.
 */
export const TOKEN_TTL_MS = 10 * 60 * 1000;

/**
 * Cap on simultaneously pending reports per session. Prevents an agent that
 * loops on `report_occurrence` from pinning every resolved payload — photo
 * bytes included — in memory.
 */
const MAX_PENDING = 8;

export interface PendingReport {
  token: string;
  /** Hash of the exact payload this token approves. Shown so it can be eyeballed. */
  payloadHash: string;
  prepared: PreparedReport;
  expiresAt: number;
}

/**
 * Fingerprint the resolved payload, photos included.
 *
 * Bound to the token so an approved report cannot be mutated between approval
 * and submission. The stored `prepared` is what actually gets filed — this
 * hash is the visible half of that guarantee, not the mechanism.
 */
export function hashPayload(prepared: PreparedReport): string {
  const h = createHash('sha256');
  h.update(JSON.stringify(prepared.obj));
  for (const photo of prepared.photos) {
    h.update('\0');
    h.update(photo.filename);
    h.update(String(photo.bytes.length));
    h.update(createHash('sha256').update(photo.bytes).digest());
  }
  return h.digest('hex').slice(0, 16);
}

export class ConfirmationExpiredError extends Error {}
export class ConfirmationUnknownError extends Error {}

/**
 * Pending approvals, keyed by MCP session.
 *
 * Session-keyed rather than global because a token minted in one session must
 * not be redeemable from another — over streamable HTTP a single process
 * serves several clients, and a token is an authorisation to spend public
 * money.
 */
export class ConfirmationStore {
  private sessions = new Map<string, Map<string, PendingReport>>();

  // Declared as a field rather than a constructor parameter property: this
  // repo runs src/ directly under Node, whose strip-only TypeScript mode
  // rejects parameter properties even though tsc accepts them.
  private readonly ttlMs: number;

  constructor(ttlMs: number = TOKEN_TTL_MS) {
    this.ttlMs = ttlMs;
  }

  /** Resolve a report and hold it for approval. Submits nothing. */
  issue(sessionId: string, prepared: PreparedReport): PendingReport {
    const pending = this.forSession(sessionId);
    this.sweep(pending);

    // Oldest-first eviction: a stale approval is worth less than a fresh one,
    // and dropping it only costs the caller another resolve.
    while (pending.size >= MAX_PENDING) {
      const oldest = [...pending.values()].sort((a, b) => a.expiresAt - b.expiresAt)[0];
      if (!oldest) break;
      pending.delete(oldest.token);
    }

    const entry: PendingReport = {
      // 32 bytes from the CSPRNG: not guessable, and not derivable from
      // anything the model can see in the preview.
      token: randomBytes(32).toString('base64url'),
      payloadHash: hashPayload(prepared),
      prepared,
      expiresAt: Date.now() + this.ttlMs,
    };
    pending.set(entry.token, entry);
    return entry;
  }

  /**
   * Exchange a token for the payload it approved.
   *
   * Single-use. A model that retries after a lost or timed-out response would
   * otherwise file the same work order twice, which is precisely the waste
   * this gate exists to prevent — the retry fails instead, and the caller can
   * check `get_occurrence_status` to see whether the first attempt landed.
   */
  redeem(sessionId: string, token: string): PreparedReport {
    const pending = this.forSession(sessionId);

    // Look up before sweeping, so an expired token can be told apart from one
    // that never existed. Sweeping first would collapse both into the generic
    // "unknown token" message and lose the more actionable explanation.
    const entry = this.lookup(pending, token);
    if (!entry) {
      this.sweep(pending);
      throw new ConfirmationUnknownError(
        'That confirmation token is not valid for this session. It may already have been ' +
          'used (each token submits at most once), it may have expired, or it may never ' +
          'have been issued. Call report_occurrence again WITHOUT a token to re-resolve ' +
          'the report and get a fresh one — and check `get_occurrence_status` first if a ' +
          'previous submission may already have gone through.',
      );
    }
    if (entry.expiresAt <= Date.now()) {
      pending.delete(entry.token);
      this.sweep(pending);
      throw new ConfirmationExpiredError(
        `That confirmation token expired (tokens are valid for ${Math.round(
          this.ttlMs / 60000,
        )} minutes). Call report_occurrence again without a token to re-resolve the ` +
          'report and show the user a fresh preview to approve.',
      );
    }

    pending.delete(entry.token);
    this.sweep(pending);
    return entry.prepared;
  }

  /** Pending count for a session. Exposed for tests. */
  size(sessionId: string): number {
    const pending = this.forSession(sessionId);
    this.sweep(pending);
    return pending.size;
  }

  /** Drop everything held for a session. Called when a transport closes. */
  clear(sessionId: string): void {
    this.sessions.delete(sessionId);
  }

  /**
   * Constant-time lookup.
   *
   * A plain `Map.get` leaks whether a guess shares a prefix with a live token
   * through timing. The window is small and the tokens are 256-bit, so this is
   * belt and braces — but the thing being guarded is a government work order.
   */
  private lookup(
    pending: Map<string, PendingReport>,
    token: string,
  ): PendingReport | undefined {
    const candidate = Buffer.from(token);
    let found: PendingReport | undefined;
    for (const entry of pending.values()) {
      const known = Buffer.from(entry.token);
      if (known.length !== candidate.length) continue;
      if (timingSafeEqual(known, candidate)) found = entry;
    }
    return found;
  }

  private forSession(sessionId: string): Map<string, PendingReport> {
    let pending = this.sessions.get(sessionId);
    if (!pending) {
      pending = new Map();
      this.sessions.set(sessionId, pending);
    }
    return pending;
  }

  private sweep(pending: Map<string, PendingReport>): void {
    const now = Date.now();
    for (const [token, entry] of pending) {
      if (entry.expiresAt <= now) pending.delete(token);
    }
  }
}
