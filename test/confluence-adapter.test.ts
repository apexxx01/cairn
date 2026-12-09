import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ confluence: vi.fn() }));
vi.mock('@forge/api', () => ({
  asUser: vi.fn(),
  asApp: vi.fn(),
  assumeTrustedRoute: (v: string) => ({ value: v }),
  route: (t: TemplateStringsArray, ...p: unknown[]) => ({ value: t.reduce((a, s, i) => a + s + (i < p.length ? encodeURIComponent(String(p[i])) : ''), '') }),
}));
vi.mock('../src/adapters/http', async (orig) => ({ ...(await orig<typeof import('../src/adapters/http')>()), confluence: h.confluence }));
vi.mock('../src/adapters/jira', () => ({ siteBaseUrl: async () => 'https://x.atlassian.net' }));

import { CairnError } from '../src/adapters/errors';
import { upsertPage } from '../src/adapters/confluence';

const SPACE = '9';
const clash = () => new CairnError('bad_request', 400, 'Confluence PUT /wiki/api/v2/pages/5 -> 400: A page with this title already exists', 'x');

type Call = { url: string; method: string; title?: string };
let calls: Call[];

/** Fake Confluence: one page (id 5, title `pageTitle`) plus titles other pages already hold. */
function fake(opts: { pageTitle: string; taken: string[] }) {
  calls = [];
  h.confluence.mockImplementation(async (p: { value?: string } | string, init?: { method?: string; json?: { title?: string } }) => {
    const url = typeof p === 'string' ? p : String(p.value);
    const method = init?.method ?? 'GET';
    calls.push({ url, method, title: init?.json?.title });
    if (method === 'GET') return { id: '5', status: 'current', spaceId: SPACE, title: opts.pageTitle, version: { number: 3 } };
    if (opts.taken.includes(String(init?.json?.title))) throw clash();
    return { id: '5', title: init?.json?.title, version: { number: 4 }, _links: { base: 'https://x.atlassian.net/wiki', webui: '/spaces/EO/pages/5' } };
  });
}
const puts = () => calls.filter((c) => c.method === 'PUT').map((c) => c.title);

beforeEach(() => {
  h.confluence.mockReset();
});

describe('upsertPage: refreshing a page whose title was suffixed to avoid a clash', () => {
  it('keeps "Title (2)" instead of writing the plain title back over another page\'s name', async () => {
    fake({ pageTitle: 'Report (2)', taken: ['Report'] });
    const r = await upsertPage({ spaceId: SPACE, title: 'Report', adf: {}, pageId: '5' });
    expect(puts()).toEqual(['Report (2)']);
    expect(r.title).toBe('Report (2)');
    expect(r.created).toBe(false);
  });

  it('walks to the next suffix if even that is taken', async () => {
    fake({ pageTitle: 'Report', taken: ['Report', 'Report (2)'] });
    const r = await upsertPage({ spaceId: SPACE, title: 'Report', adf: {}, pageId: '5' });
    expect(puts()).toEqual(['Report', 'Report (2)', 'Report (3)']);
    expect(r.title).toBe('Report (3)');
  });

  it('uses the new plain title when the period changed and nothing clashes', async () => {
    fake({ pageTitle: 'Report, Q3', taken: [] });
    const r = await upsertPage({ spaceId: SPACE, title: 'Report, Q4', adf: {}, pageId: '5' });
    expect(puts()).toEqual(['Report, Q4']);
    expect(r.title).toBe('Report, Q4');
  });

  it('gives up with the clash error, not a vague conflict, when every candidate is taken', async () => {
    fake({ pageTitle: 'Report', taken: ['Report', 'Report (2)', 'Report (3)', 'Report (4)'] });
    await expect(upsertPage({ spaceId: SPACE, title: 'Report', adf: {}, pageId: '5' })).rejects.toThrow(/already exists/);
  });
});

describe('upsertPage: create', () => {
  it('adds a suffix when the title is taken', async () => {
    const titles: string[] = [];
    h.confluence.mockImplementation(async (_p: unknown, init?: { json?: { title?: string } }) => {
      titles.push(String(init?.json?.title));
      if (titles.length === 1) throw clash();
      return { id: '7', title: init?.json?.title, version: { number: 1 }, _links: { base: 'https://x.atlassian.net/wiki', webui: '/spaces/EO/pages/7' } };
    });
    const r = await upsertPage({ spaceId: SPACE, title: 'Report', adf: {} });
    expect(titles).toEqual(['Report', 'Report (2)']);
    expect(r.created).toBe(true);
  });
});
