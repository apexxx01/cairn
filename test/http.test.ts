import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ requestJira: vi.fn(), requestConfluence: vi.fn(), asUser: vi.fn(), asApp: vi.fn() }));
vi.mock('@forge/api', () => ({
  asUser: h.asUser,
  asApp: h.asApp,
  assumeTrustedRoute: (v: string) => ({ value: v }),
  route: (t: TemplateStringsArray, ...p: unknown[]) => ({ value: t.reduce((a, s, i) => a + s + (i < p.length ? String(p[i]) : ''), '') }),
}));

import { confluence, jira, runAsApp, CairnError } from '../src/adapters/http';

const res = (status: number, body: unknown, headers: Record<string, string> = {}) => ({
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

describe('http wrapper', () => {
  it('returns parsed JSON and sends JSON bodies with headers', async () => {
    h.requestJira.mockResolvedValue(res(200, { ok: 1 }));
    expect(await jira('/rest/api/3/myself', { json: { a: 1 } })).toEqual({ ok: 1 });
    const init = h.requestJira.mock.calls[0]![1];
    expect(init).toMatchObject({ method: 'POST', body: '{"a":1}', headers: { 'Content-Type': 'application/json' } });
    expect(h.asUser).toHaveBeenCalled();
  });

  it('uses the app identity when asked, and falls back to it when there is no user context', async () => {
    h.requestJira.mockResolvedValue(res(204, null));
    expect(await jira('/x', {}, 'app')).toBeNull();
    expect(h.asApp).toHaveBeenCalledTimes(1);
    h.asUser.mockImplementation(() => {
      throw new Error('no user');
    });
    await jira('/x');
    expect(h.asApp).toHaveBeenCalledTimes(2);
  });

  it('gives a space-picking hint for a Confluence write 403 and never retries a 403 as the app', async () => {
    h.requestConfluence.mockResolvedValue(res(403, { errors: [{ title: 'Forbidden' }] }));
    const err = await confluence('/wiki/api/v2/pages', { method: 'POST', json: {} }).catch((e) => e);
    expect(err).toBeInstanceOf(CairnError);
    expect(err).toMatchObject({ code: 'forbidden', status: 403, hint: "Cairn can't write to this space. Pick a space you can edit." });
    expect(h.asApp).not.toHaveBeenCalled();
  });

  it('retries a 429 and then succeeds', async () => {
    h.requestJira.mockResolvedValueOnce(res(429, '', { 'retry-after': '0' })).mockResolvedValueOnce(res(200, { v: 1 }));
    expect(await jira('/x')).toEqual({ v: 1 });
    expect(h.requestJira).toHaveBeenCalledTimes(2);
  });

  it('the background worker waits out a longer run of 429s than an interactive call', async () => {
    const throttled = () => res(429, '', { 'retry-after': '0' });
    h.requestJira.mockResolvedValue(throttled());
    await expect(jira('/x')).rejects.toMatchObject({ code: 'rate_limited' });
    expect(h.requestJira).toHaveBeenCalledTimes(3); // 1 try + 2 retries
    h.requestJira.mockReset();
    h.requestJira
      .mockResolvedValueOnce(throttled())
      .mockResolvedValueOnce(throttled())
      .mockResolvedValueOnce(throttled())
      .mockResolvedValueOnce(throttled())
      .mockResolvedValueOnce(res(200, { v: 2 }));
    expect(await runAsApp(() => jira('/x'))).toEqual({ v: 2 });
    expect(h.requestJira).toHaveBeenCalledTimes(5);
  });

  it('names the route and the actor when Atlassian asks for authentication', async () => {
    const e = new Error('Authentication Required');
    e.name = 'NeedsAuthenticationError';
    h.requestJira.mockRejectedValue(e);
    const err = await jira('/rest/api/3/screens/1/tabs').catch((x) => x);
    expect(err).toMatchObject({ code: 'unauthorized', status: 401 });
    expect(err.message).toContain('/rest/api/3/screens/1/tabs');
    expect(err.message).toContain('as user');
  });

  it('maps 404 and surfaces Jira error messages', async () => {
    h.requestJira.mockResolvedValue(res(400, { errorMessages: [], errors: { customfield_1: 'not on screen' } }));
    const err = await jira('/x').catch((e) => e);
    expect(err).toMatchObject({ code: 'bad_request', status: 400 });
    expect(err.message).toContain('customfield_1: not on screen');
    h.requestJira.mockResolvedValue(res(404, ''));
    expect(await jira('/x').catch((e) => e)).toMatchObject({ code: 'not_found' });
  });

  it('runAsApp makes every user call inside it use the app (queue consumers have no user), and only inside it', async () => {
    h.requestJira.mockResolvedValue(res(200, { ok: 1 }));
    await runAsApp(async () => {
      await jira('/x');
      await Promise.resolve();
      await jira('/y', {}, 'user');
    });
    expect(h.asApp).toHaveBeenCalledTimes(2);
    expect(h.asUser).not.toHaveBeenCalled();
    await jira('/z'); // back outside: a user call again
    expect(h.asUser).toHaveBeenCalledTimes(1);
  });
});
