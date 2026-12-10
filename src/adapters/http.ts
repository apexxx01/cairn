/**
 * Thin wrapper over @forge/api product requests.
 *
 * - `as: 'user'` (default) runs with the viewing user's permissions; `as: 'app'` with the app's own.
 *   If a user context is not available at all (asUser() itself throws, e.g. a scheduled run) the call
 *   falls back to the app. An HTTP 401/403 is NEVER retried as the app: that would escalate permissions.
 * - Non-2xx responses throw CairnError with a human hint. 429 is retried (twice, short waits), and so is a 502/503/504 on a GET.
 * - Callers build dynamic paths with the `route` tag from @forge/api (it escapes interpolations).
 *   A plain string is treated as a trusted, already-encoded static path.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { asApp, asUser, assumeTrustedRoute, type Route } from '@forge/api';
import { CairnError, type CairnErrorCode } from './errors';

export { CairnError, isCairnError, type CairnErrorCode } from './errors';

export type As = 'user' | 'app';

/**
 * Async event consumers have no user context (asUser() is unavailable there), so everything the consumer
 * calls must run as the app. `runAsApp` makes every `as: 'user'` call inside it use the app instead, for
 * this async call chain only (an AsyncLocalStorage scope, so a warm container never leaks it into a resolver).
 */
const actorScope = new AsyncLocalStorage<As>();
export function runAsApp<T>(fn: () => Promise<T>): Promise<T> {
  return actorScope.run('app', fn);
}
type Product = 'jira' | 'confluence';

export interface HttpInit {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Serialised to JSON with the right headers. */
  json?: unknown;
  headers?: Record<string, string>;
  /** A POST that only reads (Jira's search endpoint): safe to repeat after a 502/503/504, like a GET. */
  idempotent?: boolean;
}

// Interactive calls (a resolver has 25 s) retry briefly. The background worker (up to 900 s) can afford to
// wait out a real Jira rate limit, so it retries more and waits as long as Jira's Retry-After asks.
const MAX_RETRIES = 2;
const MAX_WAIT_MS = 3000;
const APP_MAX_RETRIES = 6;
const APP_MAX_WAIT_MS = 30_000;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Best human-readable detail out of a Jira or Confluence error body. */
export function errorDetail(text: string): string {
  if (!text) return '';
  try {
    const body = JSON.parse(text) as Record<string, unknown>;
    const msgs: string[] = [];
    if (Array.isArray(body.errorMessages)) msgs.push(...body.errorMessages.map(String));
    if (body.errors && typeof body.errors === 'object' && !Array.isArray(body.errors)) {
      for (const [k, v] of Object.entries(body.errors as Record<string, unknown>)) msgs.push(`${k}: ${String(v)}`);
    } else if (Array.isArray(body.errors)) {
      for (const e of body.errors as Array<Record<string, unknown>>) {
        const t = e.detail ?? e.title ?? e.message;
        if (t) msgs.push(String(t));
      }
    }
    if (typeof body.message === 'string') msgs.push(body.message);
    if (msgs.length > 0) return msgs.join('; ').slice(0, 400);
  } catch {
    /* not JSON */
  }
  return text.slice(0, 200);
}

export function errorFor(product: Product, method: string, status: number, detail: string, path: string): CairnError {
  const where = product === 'jira' ? 'Jira' : 'Confluence';
  const write = method !== 'GET';
  const msg = `${where} ${method} ${path} -> ${status}${detail ? `: ${detail}` : ''}`;
  let code: CairnErrorCode;
  let hint: string;
  if (status === 401) {
    code = 'unauthorized';
    hint = "Cairn isn't authorised on this site yet. Reload the page and approve access if asked.";
  } else if (status === 403) {
    code = 'forbidden';
    if (product === 'confluence') {
      hint = write
        ? "Cairn can't write to this space. Pick a space you can edit."
        : "You don't have access to that Confluence page or space.";
    } else {
      hint = write
        ? "You don't have permission to do that in this Jira project. Ask a project admin."
        : "You don't have access to that Jira issue or project.";
    }
  } else if (status === 404) {
    code = 'not_found';
    hint =
      product === 'confluence'
        ? "That Confluence page or space wasn't found. It may have been deleted."
        : "That Jira issue or project wasn't found. Check the key.";
  } else if (status === 409) {
    code = 'conflict';
    hint = 'Someone changed this at the same moment. Try again.';
  } else if (status === 429) {
    code = 'rate_limited';
    hint = 'Atlassian is rate-limiting requests. Wait a minute and try again.';
  } else if (status >= 500) {
    code = 'upstream';
    hint = 'Atlassian had a problem. Try again in a moment.';
  } else {
    code = 'bad_request';
    hint = `${where} rejected the request${detail ? `: ${detail}` : '.'}`;
  }
  return new CairnError(code, status, msg, hint);
}

function toRoute(path: Route | string): Route {
  return typeof path === 'string' ? assumeTrustedRoute(path) : path;
}

async function send<T>(product: Product, path: Route | string, init: HttpInit, requestedAs: As): Promise<T> {
  const as: As = actorScope.getStore() === 'app' ? 'app' : requestedAs;
  const route = toRoute(path);
  const method = init.method ?? (init.json !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = { Accept: 'application/json', ...(init.headers ?? {}) };
  const requestInit: { method: string; headers: Record<string, string>; body?: string } = { method, headers };
  if (init.json !== undefined) {
    headers['Content-Type'] = 'application/json';
    requestInit.body = JSON.stringify(init.json);
  }

  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      let api;
      if (as === 'user') {
        try {
          api = asUser();
        } catch {
          api = asApp(); // no user context (e.g. scheduled run)
        }
      } else {
        api = asApp();
      }
      res = product === 'jira' ? await api.requestJira(route, requestInit) : await api.requestConfluence(route, requestInit);
    } catch (e) {
      const m = e instanceof Error ? e.message : String(e);
      const name = e instanceof Error ? e.name : '';
      if (name === 'NeedsAuthenticationError' || /authentication required/i.test(m)) {
        throw new CairnError('unauthorized', 401, `${product} ${method} ${route.value.split('?')[0]}: ${m} (as ${as})`, "Cairn isn't authorised on this site yet. Reload the page and approve access if asked.");
      }
      throw new CairnError('network', 0, `${product} ${method} ${route.value.split('?')[0]} failed: ${m} (as ${as})`, "Couldn't reach Atlassian. Try again in a moment.");
    }

    const patient = actorScope.getStore() === 'app';
    // 429 means "not processed", so any method may retry. A 502/503/504 may or may not have been processed, so only a
    // read (a GET, or a POST marked idempotent, like search) retries: repeating a POST could create a second issue or page.
    const retryable = res.status === 429 || ((method === 'GET' || init.idempotent === true) && (res.status === 502 || res.status === 503 || res.status === 504));
    if (retryable && attempt < (patient ? APP_MAX_RETRIES : MAX_RETRIES)) {
      const raw = res.headers.get('retry-after');
      const ra = raw === null || raw.trim() === '' ? NaN : Number(raw);
      const base = Number.isFinite(ra) && ra >= 0 ? ra * 1000 : patient ? 1000 * 2 ** attempt : 500 * (attempt + 1);
      const jitter = patient ? Math.floor(Math.random() * 500) : 0;
      await sleep(Math.min(patient ? APP_MAX_WAIT_MS : MAX_WAIT_MS, base) + jitter);
      continue;
    }

    let text: string;
    try {
      text = await res.text();
    } catch (e) {
      // The connection dropped mid-body: report it like any other network failure instead of leaking a raw error.
      throw new CairnError('network', 0, `${product} ${method} ${route.value.split('?')[0]} failed reading the response: ${e instanceof Error ? e.message : String(e)}`, "Couldn't reach Atlassian. Try again in a moment.");
    }
    if (!res.ok) throw errorFor(product, method, res.status, errorDetail(text), route.value.split('?')[0] ?? '');
    if (res.status === 204 || text.trim() === '') return null as T;
    try {
      return JSON.parse(text) as T;
    } catch {
      throw new CairnError('upstream', res.status, `${product} returned non-JSON for ${route.value}`, 'Atlassian sent an unexpected response. Try again.');
    }
  }
}

export function jira<T = any>(path: Route | string, init: HttpInit = {}, as: As = 'user'): Promise<T> {
  return send<T>('jira', path, init, as);
}

export function confluence<T = any>(path: Route | string, init: HttpInit = {}, as: As = 'user'): Promise<T> {
  return send<T>('confluence', path, init, as);
}
