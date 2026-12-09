/**
 * Why a TMDb call failed, coarsely:
 * - `auth`: TMDb refused the server's read token (401). An operator problem, not the user's.
 * - `not_found`: no such movie, show or person (404).
 * - `rate_limited`: TMDb's burst limit (429), after one retry.
 * - `invalid`: the request is malformed; the message is ours and safe to show.
 * - `upstream`: TMDb failed, timed out or answered something unexpected.
 */
export type TmdbErrorKind = 'auth' | 'not_found' | 'rate_limited' | 'invalid' | 'upstream';

export class TmdbError extends Error {
  readonly kind: TmdbErrorKind;

  constructor(kind: TmdbErrorKind, message: string) {
    super(message);
    this.name = 'TmdbError';
    this.kind = kind;
  }
}

export function isTmdbError(error: unknown, kind?: TmdbErrorKind): error is TmdbError {
  return error instanceof TmdbError && (kind === undefined || error.kind === kind);
}
