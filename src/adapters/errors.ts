/**
 * Typed error every adapter and the service throws. Pure (no Forge imports) so it can be used anywhere.
 * `message` is for logs and developers; `hint` is the sentence a human sees.
 */
export type CairnErrorCode =
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'rate_limited'
  | 'bad_request'
  | 'upstream'
  | 'network'
  | 'invalid_input'
  | 'invalid_period'
  | 'no_grant'
  | 'no_space'
  | 'unknown_funder'
  | 'not_sample'
  | 'not_a_cairn_page'
  | 'internal';

export class CairnError extends Error {
  readonly code: CairnErrorCode;
  readonly status: number;
  readonly hint: string;

  constructor(code: CairnErrorCode, status: number, message: string, hint: string) {
    super(message);
    this.name = 'CairnError';
    this.code = code;
    this.status = status;
    this.hint = hint;
  }
}

export function isCairnError(e: unknown): e is CairnError {
  return e instanceof CairnError || (typeof e === 'object' && e !== null && (e as { name?: unknown }).name === 'CairnError');
}

const ISSUE_KEY = /^[A-Za-z][A-Za-z0-9_]*-\d+$/;
const PROJECT_KEY = /^[A-Za-z][A-Za-z0-9_]*$/;

/** Validates (and upper-cases) an issue key. Keys reach JQL, so anything odd is rejected here. */
export function assertIssueKey(key: unknown): string {
  if (typeof key !== 'string' || !ISSUE_KEY.test(key.trim())) {
    throw new CairnError('invalid_input', 400, `Not an issue key: ${String(key)}`, 'Use a Jira issue key like READ-1.');
  }
  return key.trim().toUpperCase();
}

export function assertProjectKey(key: unknown): string {
  if (typeof key !== 'string' || !PROJECT_KEY.test(key.trim())) {
    throw new CairnError('invalid_input', 400, `Not a project key: ${String(key)}`, 'Use a Jira project key like READ.');
  }
  return key.trim().toUpperCase();
}
