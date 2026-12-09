import { createHash } from 'node:crypto';
import { inspect } from 'node:util';

const REDACTED = '[REDACTED]';

/**
 * Who is calling, for one HTTP request: the TMDb account that approved the sign-in, opened from
 * our sealed access token. The server holds no per-user TMDb credentials: tools call TMDb with
 * the server's own read token. Every way of turning this into text is redacted.
 */
export class PopcornSession {
  readonly #accountId: string;

  constructor(accountId: string) {
    if (accountId.length === 0) throw new Error('Account id is required');
    this.#accountId = accountId;
    Object.freeze(this);
  }

  /** The TMDb v4 account id that signed in. Don't log it. */
  get accountId(): string {
    return this.#accountId;
  }

  /** Opaque, stable key for per-account limits. */
  get accountKey(): string {
    return accountKey(this.#accountId);
  }

  toJSON(): Record<string, string> {
    return { accountId: REDACTED };
  }

  toString(): string {
    return `PopcornSession(${REDACTED})`;
  }

  [inspect.custom](): string {
    return this.toString();
  }
}

export function accountKey(accountId: string): string {
  return createHash('sha256')
    .update(`popcorn-mcp/account/${accountId}`)
    .digest('base64url')
    .slice(0, 22);
}
