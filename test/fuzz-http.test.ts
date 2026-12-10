/**
 * Break-it pass on the HTTP wrapper: odd status codes, malformed bodies, Retry-After in every shape, a body that dies
 * mid-read, and the rule that only reads and 429s are ever retried.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';

const h = vi.hoisted(() => ({ requestJira: vi.fn(), requestConfluence: vi.fn(), asUser: vi.fn(), asApp: vi.fn() }));
vi.mock('@forge/api', () => ({
  asUser: h.asUser,
  asApp: h.asApp,
  assumeTrustedRoute: (v: string) => ({ value: v }),
  route: (t: TemplateStringsArray, ...p: unknown[]) => ({ value: t.reduce((a, s, i) => a + s + (i < p.length ? String(p[i]) : ''), '') }),
}));

import { confluence, errorDetail, isCairnError, jira, runAsApp } from '../src/adapters/http';

type Headers = Record<string, string>;
const res = (status: number, body: unknown, headers: Headers = {}) => ({
  ok: status >= 200 && status < 300,
  status,
  headers: { get: (k: string) => headers[k.toLowerCase()] ?? null },
  text: async () => (body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
});

beforeEach(() => {
  for (const f of Object.values(h)) f.mockReset();
  h.asUser.mockReturnValue({ requestJira: h.requestJira, requestConfluence: h.requestConfluence });
  h.asApp.mockReturnValue({ requestJira: h.requestJira, requestConfluence: h.requestConfluence });
});
afterEach(() => {
  vi.useRealTimers();
});

/** Run a call to completion under fake timers so backoff sleeps cost nothing. */
async function settle<T>(p: Promise<T>): Promise<T | Error> {
  const wrapped = p.catch((e) => e as Error);
  await vi.runAllTimersAsync();
  return wrapped;
}

describe('fuzz: retries', () => {
  it('REGRESSION a GET that meets a 502, 503 or 504 is retried and then succeeds (it used to fail on the first blip)', async () => {
    vi.useFakeTimers();
    for (const status of [502, 503, 504]) {
      h.requestJira.mockReset();
      h.requestJira.mockResolvedValueOnce(res(status, '<html>bad gateway</html>')).mockResolvedValueOnce(res(200, { ok: status }));
      expect(await settle(jira('/rest/api/3/myself'))).toEqual({ ok: status });
      expect(h.requestJira).toHaveBeenCalledTimes(2);
    }
  });

  it('a GET that keeps getting 503 gives up after the retry budget with an upstream error carrying the hint', async () => {
    vi.useFakeTimers();
    h.requestJira.mockResolvedValue(res(503, { message: 'Service Unavailable' }, { 'retry-after': '1' }));
    const err = (await settle(jira('/x'))) as Error;
    expect(isCairnError(err) && err.code).toBe('upstream');
    expect(h.requestJira).toHaveBeenCalledTimes(3); // 1 try + 2 retries
  });

  it('a POST, PUT or DELETE is NEVER retried on a 5xx (a repeat could create a second issue or page)', async () => {
    vi.useFakeTimers();
    for (const method of ['POST', 'PUT', 'DELETE'] as const) {
      for (const status of [500, 502, 503, 504]) {
        h.requestJira.mockReset();
        h.requestJira.mockResolvedValue(res(status, ''));
        const err = (await settle(jira('/x', { method, json: method === 'DELETE' ? undefined : { a: 1 } }))) as Error;
        expect(isCairnError(err) && err.code, `${method} ${status}`).toBe('upstream');
        expect(h.requestJira, `${method} ${status}`).toHaveBeenCalledTimes(1);
      }
    }
  });

  it('REGRESSION a read-only POST marked idempotent (Jira search) retries a 503 like a GET, and an unmarked POST still does not', async () => {
    vi.useFakeTimers();
    h.requestJira.mockResolvedValueOnce(res(503, '', { 'retry-after': '0' })).mockResolvedValueOnce(res(200, { issues: [] }));
    expect(await settle(jira('/rest/api/3/search/jql', { method: 'POST', json: { jql: 'x' }, idempotent: true }))).toEqual({ issues: [] });
    expect(h.requestJira).toHaveBeenCalledTimes(2);
    h.requestJira.mockReset();
    h.requestJira.mockResolvedValue(res(503, ''));
    const err = await settle(jira('/rest/api/3/issue', { method: 'POST', json: {} }));
    expect(isCairnError(err) && err.code).toBe('upstream');
    expect(h.requestJira).toHaveBeenCalledTimes(1);
  });

  it('a 500 or 501 on a GET is not retried (not a transient gateway problem)', async () => {
    h.requestJira.mockResolvedValue(res(500, ''));
    await expect(jira('/x')).rejects.toMatchObject({ code: 'upstream' });
    expect(h.requestJira).toHaveBeenCalledTimes(1);
  });

  it('a 429 is retried for every method, because a 429 means the request was not processed', async () => {
    vi.useFakeTimers();
    for (const method of ['GET', 'POST', 'PUT', 'DELETE'] as const) {
      h.requestJira.mockReset();
      h.requestJira.mockResolvedValueOnce(res(429, '', { 'retry-after': '1' })).mockResolvedValueOnce(res(200, { m: method }));
      expect(await settle(jira('/x', { method, json: method === 'GET' || method === 'DELETE' ? undefined : {} }))).toEqual({ m: method });
    }
  });

  it('Retry-After in every shape (seconds, 0, float, huge, negative, blank, garbage, a date) never hangs or throws a raw error', async () => {
    vi.useFakeTimers();
    for (const ra of ['1', '0', '1.5', '99999999', '-5', '', '   ', 'soon', 'Wed, 21 Oct 2026 07:28:00 GMT', 'NaN', 'Infinity', '1e9', '0x10']) {
      h.requestJira.mockReset();
      h.requestJira.mockResolvedValueOnce(res(429, '', { 'retry-after': ra })).mockResolvedValueOnce(res(200, { ra }));
      const t = Date.now();
      const out = await settle(jira('/x'));
      expect(out, JSON.stringify(ra)).toEqual({ ra });
      // Fake clock: interactive calls never wait longer than the 3 s cap, plus no jitter.
      expect(Date.now() - t, JSON.stringify(ra)).toBeLessThanOrEqual(3000);
    }
  });

  it('the background worker never waits longer than its 30 s cap per retry, however large Retry-After is', async () => {
    vi.useFakeTimers();
    h.requestJira.mockResolvedValueOnce(res(429, '', { 'retry-after': '86400' })).mockResolvedValueOnce(res(200, { done: 1 }));
    const t = Date.now();
    expect(await settle(runAsApp(() => jira('/x')))).toEqual({ done: 1 });
    expect(Date.now() - t).toBeLessThanOrEqual(30_500);
  });
});

describe('fuzz: malformed responses', () => {
  it('REGRESSION a body that dies while being read is a network CairnError, not a raw TypeError/abort', async () => {
    h.requestJira.mockResolvedValue({ ok: true, status: 200, headers: { get: () => null }, text: async () => { throw new TypeError('terminated'); } });
    const err = await jira('/x').catch((e) => e);
    expect(isCairnError(err)).toBe(true);
    expect(err).toMatchObject({ code: 'network' });
    // The same on an error response.
    h.requestJira.mockResolvedValue({ ok: false, status: 502, headers: { get: () => null }, text: async () => { throw new Error('socket hang up'); } });
    vi.useFakeTimers();
    const err2 = await settle(jira('/x'));
    expect(isCairnError(err2) && err2.code).toBe('network');
  });

  it('a 2xx with a non-JSON, truncated or HTML body is an upstream CairnError that names the route', async () => {
    for (const body of ['<html>maintenance</html>', '{"issues":[', 'OK', '{', '\u0000', 'undefined', '{"a":1}{"b":2}']) {
      h.requestJira.mockResolvedValue(res(200, body));
      const err = await jira('/rest/api/3/search/jql').catch((e) => e);
      expect(isCairnError(err), body).toBe(true);
      expect(err, body).toMatchObject({ code: 'upstream' });
      expect(err.message).toContain('/rest/api/3/search/jql');
    }
  });

  it('JSON that is valid but not an object ("null", "0", "false", "[]", a string) is returned as is, never thrown on', async () => {
    for (const [body, want] of [['null', null], ['0', 0], ['false', false], ['[]', []], ['"x"', 'x']] as const) {
      h.requestJira.mockResolvedValue(res(200, body));
      expect(await jira('/x')).toEqual(want);
    }
  });

  it('204, 200 with an empty or whitespace body, and a body of only spaces all read as null', async () => {
    for (const [status, body] of [[204, null], [200, ''], [200, '   \n'], [201, '']] as const) {
      h.requestJira.mockResolvedValue(res(status, body));
      expect(await jira('/x')).toBeNull();
    }
  });

  it('error bodies of every shape (JSON null, number, array, nested, HTML, 1 MB) give a CairnError with a bounded message', async () => {
    const bodies = ['null', '123', '[]', '{"errors":null}', '{"errors":[null]}', '{"errorMessages":"x"}', '{"errors":{"a":{"b":1}}}', '<html>' + 'x'.repeat(1_000_000) + '</html>', '{"message":' + '1'.repeat(10) + '}', '\u0000\u0001', '{"errors":[{"detail":{"x":1}}]}'];
    for (const body of bodies) {
      for (const status of [400, 401, 403, 404, 409, 422]) {
        h.requestJira.mockResolvedValue(res(status, body));
        const err = await jira('/x').catch((e) => e);
        expect(isCairnError(err), `${status} ${body.slice(0, 30)}`).toBe(true);
        expect(err.message.length).toBeLessThan(800);
        expect(err.hint.length).toBeGreaterThan(0);
      }
    }
  });

  it('property: errorDetail never throws and never returns more than 400 characters, whatever the text', () => {
    fc.assert(
      fc.property(fc.oneof(fc.fullUnicodeString({ maxLength: 600 }), fc.json().map((j) => j), fc.constantFrom('null', '[]', '{}', '{"errors":null}', '{"errors":"x"}', '{"errorMessages":null}')), (text) => {
        const d = errorDetail(text);
        expect(typeof d).toBe('string');
        expect(d.length).toBeLessThanOrEqual(400);
      }),
      { numRuns: 1000 },
    );
  });

  it('property: any status code and body either returns parsed JSON (2xx) or throws a CairnError, never anything else', async () => {
    vi.useFakeTimers();
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 100, max: 599 }), fc.oneof(fc.string({ maxLength: 60 }), fc.constantFrom('{}', 'null', '[1]', '{"errors":{"a":"b"}}')), fc.constantFrom<'GET' | 'POST'>('GET', 'POST'), async (status, body, method) => {
        // 1xx, 3xx are not responses a fetch hands back as final; keep to what Forge can return.
        if (status < 200) return;
        h.requestJira.mockReset();
        h.requestJira.mockResolvedValue(res(status, body, { 'retry-after': '0' }));
        const out = await settle(jira('/x', { method, json: method === 'POST' ? {} : undefined }));
        if (out instanceof Error) expect(isCairnError(out), `${status} ${method}`).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('a rejected request (network down, DNS, abort) is a network CairnError that names the actor', async () => {
    for (const e of [new Error('ECONNRESET'), new TypeError('fetch failed'), 'a plain string', undefined, { message: 'object' }]) {
      h.requestJira.mockRejectedValue(e);
      const err = await jira('/x').catch((x) => x);
      expect(isCairnError(err)).toBe(true);
      expect(err).toMatchObject({ code: 'network' });
      expect(err.message).toContain('as user');
    }
  });

  it('Confluence calls get the same treatment (GET 503 retried, POST 503 not)', async () => {
    vi.useFakeTimers();
    h.requestConfluence.mockResolvedValueOnce(res(503, '', { 'retry-after': '0' })).mockResolvedValueOnce(res(200, { id: '1' }));
    expect(await settle(confluence('/wiki/api/v2/pages/1'))).toEqual({ id: '1' });
    h.requestConfluence.mockReset();
    h.requestConfluence.mockResolvedValue(res(503, ''));
    const err = await settle(confluence('/wiki/api/v2/pages', { method: 'POST', json: {} }));
    expect(isCairnError(err) && err.code).toBe('upstream');
    expect(h.requestConfluence).toHaveBeenCalledTimes(1);
  });

  it('401 and 403 are never retried and never escalate from the user to the app', async () => {
    for (const status of [401, 403]) {
      h.requestJira.mockReset();
      h.asApp.mockClear();
      h.requestJira.mockResolvedValue(res(status, { errorMessages: ['nope'] }));
      await expect(jira('/x')).rejects.toMatchObject({ status });
      expect(h.requestJira).toHaveBeenCalledTimes(1);
      expect(h.asApp).not.toHaveBeenCalled();
    }
  });
});
