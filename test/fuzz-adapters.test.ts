/**
 * Break-it pass on the Jira and Confluence adapters: paging that repeats, loops or never ends, malformed pages and
 * rows, and partial failures halfway through a multi-call operation.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';

const h = vi.hoisted(() => ({ jira: vi.fn(), confluence: vi.fn() }));
vi.mock('@forge/api', () => ({
  asUser: vi.fn(),
  asApp: vi.fn(),
  assumeTrustedRoute: (v: string) => ({ value: v }),
  route: (t: TemplateStringsArray, ...p: unknown[]) => ({ value: t.reduce((a, s, i) => a + s + (i < p.length ? encodeURIComponent(String(p[i])) : ''), '') }),
}));
vi.mock('../src/adapters/http', async (orig) => ({ ...(await orig<typeof import('../src/adapters/http')>()), jira: h.jira, confluence: h.confluence }));

import { CairnError } from '../src/adapters/errors';
import { createIssue, ensureParticipantsField, fetchEpicTree, findFieldId, listNumberFields, runJqlKeys } from '../src/adapters/jira';
import { listSpaces, upsertPage, getPageAdf } from '../src/adapters/confluence';

beforeEach(() => {
  h.jira.mockReset();
  h.confluence.mockReset();
});

const issue = (n: number, extra: Record<string, unknown> = {}) => ({
  id: String(n),
  key: `FZ-${n}`,
  fields: { summary: `s${n}`, issuetype: { name: 'Task' }, status: { name: 'To Do', statusCategory: { key: 'new' } }, created: '2026-08-01T10:00:00.000+0000', labels: [], subtasks: [], ...extra },
});

type SearchBody = { jql: string; nextPageToken?: string };
type Page = { issues?: unknown; nextPageToken?: unknown; isLast?: unknown };

/** A fake search endpoint: `pages(token, jql)` decides each response; every call is recorded. */
function fakeSearch(pages: (token: string | undefined, jql: string, call: number) => Page | Error) {
  const calls: SearchBody[] = [];
  h.jira.mockImplementation(async (path: unknown, init: { json?: SearchBody } | undefined) => {
    const p = typeof path === 'string' ? path : (path as { value: string }).value;
    if (!p.startsWith('/rest/api/3/search/jql')) throw new CairnError('not_found', 404, `unexpected ${p}`, 'x');
    const body = init!.json!;
    calls.push(body);
    const out = pages(body.nextPageToken, body.jql, calls.length - 1);
    if (out instanceof Error) throw out;
    return out;
  });
  return calls;
}

describe('fuzz: search paging terminates and never double counts', () => {
  it('REGRESSION a page that is returned again under a new token adds its issues once (it used to double every count)', async () => {
    const page = { issues: [issue(2), issue(3), issue(4)] };
    const calls = fakeSearch((token, jql) => (jql.startsWith('parent =') ? { ...page, nextPageToken: token === undefined ? 't1' : token === 't1' ? 't2' : undefined } : { issues: [] }));
    const tree = await fetchEpicTree('FZ-1');
    expect(tree.map((i) => i.key)).toEqual(['FZ-2', 'FZ-3', 'FZ-4']);
    expect(calls.length).toBeLessThan(10);
  });

  it('REGRESSION the same nextPageToken forever stops at the first repeat, not after 50 pages of duplicates', async () => {
    const calls = fakeSearch((_t, jql) => (jql.startsWith('parent =') ? { issues: [issue(2), issue(3)], nextPageToken: 'same', isLast: false } : { issues: [] }));
    const tree = await fetchEpicTree('FZ-1');
    expect(tree.map((i) => i.key)).toEqual(['FZ-2', 'FZ-3']);
    expect(calls.filter((c) => c.jql.startsWith('parent = FZ-1')).length).toBeLessThanOrEqual(3);
  });

  it('REGRESSION a token that always comes with an empty page stops after a few empty pages (it used to make 50 calls)', async () => {
    let n = 0;
    const calls = fakeSearch((_t, jql) => (jql.startsWith('parent =') ? { issues: [], nextPageToken: `t${n++}`, isLast: false } : { issues: [] }));
    await fetchEpicTree('FZ-1');
    expect(calls.filter((c) => c.jql.startsWith('parent = FZ-1')).length).toBeLessThanOrEqual(4);
  });

  it('an empty page in the middle of a real run does not end the run early (permission filtering can thin a page)', async () => {
    const calls = fakeSearch((token, jql) => {
      if (!jql.startsWith('parent = FZ-1')) return { issues: [] };
      if (token === undefined) return { issues: [issue(2)], nextPageToken: 'a' };
      if (token === 'a') return { issues: [], nextPageToken: 'b' };
      if (token === 'b') return { issues: [issue(3)], isLast: true };
      return new Error('unexpected');
    });
    expect((await fetchEpicTree('FZ-1')).map((i) => i.key)).toEqual(['FZ-2', 'FZ-3']);
    expect(calls.length).toBeGreaterThanOrEqual(3);
  });

  it('REGRESSION an epic with more than 50 pages x 250 rows (12,500 issues) is refused with a clear error, never counted from a partial list', async () => {
    let n = 0;
    const calls = fakeSearch((_t, jql) => (jql.startsWith('parent =') ? { issues: Array.from({ length: 250 }, () => issue(++n + 1)), nextPageToken: `t${n}` } : { issues: [] }));
    const err = await fetchEpicTree('FZ-1').catch((e) => e);
    expect(err).toMatchObject({ name: 'CairnError', code: 'upstream' });
    expect(String(err.hint)).toContain('more than 12500');
    expect(calls.filter((c) => c.jql.startsWith('parent = FZ-1')).length).toBe(50);
  });

  it('malformed pages (issues not an array, null rows, rows without a key, numbers, strings) are skipped, not thrown on', async () => {
    for (const issues of [null, undefined, 'x', 5, {}, [null], [undefined, 7, 'k', [], {}], [{ key: 5 }], [{ id: '1' }], [issue(2), null, issue(3), { key: null }]]) {
      h.jira.mockReset();
      fakeSearch((_t, jql) => (jql.startsWith('parent =') ? { issues } : { issues: [] }));
      const tree = await fetchEpicTree('FZ-1').catch((e) => e);
      expect(Array.isArray(tree), JSON.stringify(issues)).toBe(true);
      for (const i of tree) expect(typeof i.key).toBe('string');
    }
  });

  it('a malformed token (a number, an object, an empty string) ends the run cleanly', async () => {
    for (const nextPageToken of [5, {}, '', null, [], false]) {
      h.jira.mockReset();
      const calls = fakeSearch((_t, jql) => (jql.startsWith('parent =') ? { issues: [issue(2)], nextPageToken } : { issues: [] }));
      const tree = await fetchEpicTree('FZ-1');
      expect(tree.map((i) => i.key), JSON.stringify(nextPageToken)).toEqual(['FZ-2']);
      expect(calls.filter((c) => c.jql.startsWith('parent = FZ-1')).length).toBe(1);
    }
  });

  it('property: whatever the pages look like, a search ends within 50 calls with unique keys', async () => {
    const arbPage = fc.record({
      issues: fc.oneof(fc.array(fc.integer({ min: 2, max: 30 }).map((n) => issue(n)), { maxLength: 8 }), fc.constant(undefined), fc.constant(null)),
      nextPageToken: fc.oneof(fc.constantFrom('a', 'b', 'c'), fc.constant(undefined), fc.constant('')),
      isLast: fc.oneof(fc.boolean(), fc.constant(undefined)),
    });
    await fc.assert(
      fc.asyncProperty(fc.array(arbPage, { minLength: 1, maxLength: 12 }), async (script) => {
        h.jira.mockReset();
        const calls = fakeSearch((_t, jql, call) => (jql.startsWith('parent = FZ-1') ? (script[Math.min(call, script.length - 1)] as Page) : { issues: [] }));
        const keys = await runJqlKeys('parent = FZ-1');
        expect(calls.length).toBeLessThanOrEqual(50);
        expect(new Set(keys).size).toBe(keys.length);
      }),
      { numRuns: 300 },
    );
  });

  it('REGRESSION every search call is marked idempotent so the HTTP layer may retry a 502/503/504 on it', async () => {
    const seen: unknown[] = [];
    h.jira.mockImplementation(async (_p: unknown, init: { idempotent?: boolean } | undefined) => {
      seen.push(init?.idempotent);
      return { issues: [] };
    });
    await fetchEpicTree('FZ-1');
    await runJqlKeys('parent = FZ-1');
    expect(seen.length).toBeGreaterThan(1);
    expect(seen.every((v) => v === true)).toBe(true);
  });

  it('PARTIAL FAILURE a search page that fails after earlier pages succeeded fails the whole read (no half tree is returned as complete)', async () => {
    fakeSearch((token, jql) => {
      if (!jql.startsWith('parent = FZ-1')) return { issues: [] };
      if (token === undefined) return { issues: [issue(2)], nextPageToken: 'a' };
      return new CairnError('upstream', 503, 'Jira POST /rest/api/3/search/jql -> 503', 'try again');
    });
    await expect(fetchEpicTree('FZ-1')).rejects.toMatchObject({ code: 'upstream' });
  });

  it('PARTIAL FAILURE the subtask lookup failing fails the read, and a team-managed site without "Epic Link" (400) is fine', async () => {
    fakeSearch((_t, jql) => {
      if (jql.startsWith('parent = FZ-1')) return { issues: [issue(2, { subtasks: [{ key: 'FZ-9' }] })] };
      return new CairnError('forbidden', 403, 'nope', 'x');
    });
    await expect(fetchEpicTree('FZ-1')).rejects.toMatchObject({ code: 'forbidden' });
    h.jira.mockReset();
    fakeSearch((_t, jql) => {
      if (jql.startsWith('parent = FZ-1')) return { issues: [] };
      if (jql.startsWith('"Epic Link"')) return new CairnError('bad_request', 400, 'Field "Epic Link" does not exist', 'x');
      return { issues: [] };
    });
    expect(await fetchEpicTree('FZ-1')).toEqual([]);
  });

  it('a subtask that is also a direct child, and a self-reference to the epic, are not counted twice', async () => {
    fakeSearch((_t, jql) => {
      if (jql.startsWith('parent = FZ-1')) return { issues: [issue(2, { subtasks: [{ key: 'FZ-3' }] }), issue(3)] };
      if (jql.startsWith('parent in')) return { issues: [issue(3), issue(1), issue(4)] };
      return { issues: [] };
    });
    const keys = (await fetchEpicTree('FZ-1')).map((i) => i.key);
    expect(keys).toEqual(['FZ-2', 'FZ-3', 'FZ-4']);
  });

  it('hostile field values (objects, arrays, nested nulls, huge strings) become tidy IssueLite values, never throw', async () => {
    const weird = [null, undefined, {}, [], [null, {}, 'a', 3], { value: 'x' }, { name: 5 }, 'x'.repeat(100_000), true, NaN, { nested: { deep: [1] } }];
    for (const v of weird) {
      h.jira.mockReset();
      fakeSearch((_t, jql) => (jql.startsWith('parent = FZ-1') ? { issues: [issue(2, { customfield_1: v, labels: v, assignee: v, parent: v, status: v, issuetype: v, created: v })] } : { issues: [] }));
      const tree = await fetchEpicTree('FZ-1', ['customfield_1'], { customfield_1: 'Participants' });
      expect(tree).toHaveLength(1);
    }
  });

  it('REGRESSION a malformed field list (values not an array, entries without a name) is skipped, not thrown on', async () => {
    for (const values of [null, 'x', {}, [null], [{}], [{ id: 'customfield_1' }], [{ id: 'customfield_1', name: 7, schema: { type: 'number' } }]]) {
      h.jira.mockReset();
      h.jira.mockResolvedValue({ values, isLast: true });
      expect(await findFieldId('Participants'), JSON.stringify(values)).toBeNull();
      expect(await listNumberFields(), JSON.stringify(values)).toEqual([]);
    }
  });

  it('field search that says isLast=false forever with an empty page stops', async () => {
    h.jira.mockResolvedValue({ values: [], isLast: false });
    expect(await findFieldId('Participants')).toBeNull();
    expect(h.jira.mock.calls.length).toBe(1);
  });

  it('field search that never says it is last stops at its page cap (10 pages)', async () => {
    h.jira.mockResolvedValue({ values: [{ id: 'customfield_9', name: 'Other', schema: { type: 'number', customId: 9 } }], isLast: false });
    expect(await listNumberFields()).toEqual([{ id: 'customfield_9', name: 'Other' }]);
    expect(h.jira.mock.calls.length).toBeLessThanOrEqual(10);
  });
});

describe('fuzz: creating things', () => {
  it('REGRESSION a create that answers 200 with no key is an upstream error, not "undefined" used as an issue key', async () => {
    for (const body of [null, {}, { id: '5' }, { key: '' }, { key: 5 }]) {
      h.jira.mockResolvedValue(body);
      await expect(createIssue({ projectKey: 'FZ', issueType: 'Task', summary: 's' }), JSON.stringify(body)).rejects.toMatchObject({ code: 'upstream' });
    }
  });

  it('a 400 that names neither the assignee nor the field is rethrown, not retried blind', async () => {
    h.jira.mockRejectedValue(new CairnError('bad_request', 400, 'Jira POST /rest/api/3/issue -> 400: Summary is required', 'x'));
    await expect(createIssue({ projectKey: 'FZ', issueType: 'Task', summary: 's', assigneeAccountId: 'a', participants: { fieldId: 'customfield_1', value: 3 } })).rejects.toMatchObject({ code: 'bad_request' });
    expect(h.jira).toHaveBeenCalledTimes(1);
  });

  it('PARTIAL FAILURE the retry after dropping the assignee failing too surfaces the second error', async () => {
    h.jira.mockRejectedValueOnce(new CairnError('bad_request', 400, 'Jira POST -> 400: assignee: invalid', 'x')).mockRejectedValueOnce(new CairnError('forbidden', 403, 'no create permission', 'x'));
    await expect(createIssue({ projectKey: 'FZ', issueType: 'Task', summary: 's', assigneeAccountId: 'a' })).rejects.toMatchObject({ code: 'forbidden' });
  });

  it('summaries of any length and any characters are cut to 250 and sent, and a hostile project key never reaches the wire', async () => {
    h.jira.mockResolvedValue({ key: 'FZ-2', id: '2' });
    await createIssue({ projectKey: 'FZ', issueType: 'Task', summary: '😀'.repeat(1000) });
    expect(h.jira.mock.calls[0]![1].json.fields.summary.length).toBeLessThanOrEqual(250);
    for (const bad of ['FZ"; DROP', 'a b', '', '../x', 'FZ\nX']) {
      await expect(createIssue({ projectKey: bad, issueType: 'Task', summary: 's' })).rejects.toMatchObject({ code: 'invalid_input' });
    }
  });

  it('ensureParticipantsField never throws on any failure of any call', async () => {
    const errs = [new CairnError('forbidden', 403, 'f', 'x'), new CairnError('upstream', 503, 'u', 'x'), new CairnError('network', 0, 'n', 'x'), new Error('boom'), new TypeError('x')];
    for (const e of errs) {
      for (let failAt = 0; failAt < 4; failAt++) {
        let call = 0;
        h.jira.mockReset();
        h.jira.mockImplementation(async () => {
          if (call++ >= failAt) throw e;
          return { values: [] };
        });
        await expect(ensureParticipantsField()).resolves.toBeNull();
      }
    }
    h.jira.mockReset();
    h.jira.mockResolvedValue(null);
    await expect(ensureParticipantsField()).resolves.toBeNull();
  });
});

describe('permissions: a refused user is never retried as the app', () => {
  it('REGRESSION a 403 on creating the Participants field is not retried with the app permissions', async () => {
    const asUsed: string[] = [];
    h.jira.mockImplementation(async (path: unknown, init: { method?: string } | undefined, as?: string) => {
      const p = typeof path === 'string' ? path : (path as { value: string }).value;
      if (p.startsWith('/rest/api/3/field') && init?.method === 'POST') {
        asUsed.push(as ?? 'user');
        throw new CairnError('forbidden', 403, 'no', 'x');
      }
      return { values: [], isLast: true };
    });
    await expect(ensureParticipantsField()).resolves.toBeNull();
    expect(asUsed).toEqual(['user']);
  });
});

describe('fuzz: Confluence paging and pages', () => {
  const space = (n: number, type = 'global') => ({ id: String(n), key: `S${n}`, name: `Space ${n}`, type });

  it('REGRESSION a next link that points back at the page just read lists each space once and stops (it used to list 5 copies)', async () => {
    const calls: string[] = [];
    h.confluence.mockImplementation(async (p: { value: string }) => {
      calls.push(p.value);
      return { results: [space(1), space(2)], _links: { next: '/wiki/api/v2/spaces?cursor=same' } };
    });
    const out = await listSpaces();
    expect(out.map((s) => s.id)).toEqual(['1', '2']);
    expect(calls.length).toBeLessThanOrEqual(3);
  });

  it('a link that leaves /wiki/, malformed results and non-space rows are ignored; knowledge bases and system spaces are hidden', async () => {
    for (const results of [null, 'x', {}, [null, 3, 'x'], [{ id: 1, key: 'A', type: 'knowledge_base' }, { id: 2, key: 'B', type: 'system' }, { id: 3, key: 'C', type: 'personal' }]]) {
      h.confluence.mockReset();
      h.confluence.mockResolvedValue({ results, _links: { next: 'https://evil.example/wiki/x' } });
      const out = await listSpaces();
      expect(h.confluence).toHaveBeenCalledTimes(1);
      expect(Array.isArray(out)).toBe(true);
      expect(out.every((s) => s.type !== 'knowledge_base' && s.type !== 'system')).toBe(true);
    }
  });

  it('a long honest run of next links stops at 5 pages (500 spaces)', async () => {
    let n = 0;
    h.confluence.mockImplementation(async () => ({ results: Array.from({ length: 100 }, () => space(++n)), _links: { next: `/wiki/api/v2/spaces?cursor=${n}` } }));
    const out = await listSpaces();
    expect(out).toHaveLength(500);
    expect(h.confluence).toHaveBeenCalledTimes(5);
  });

  it('REGRESSION a page create that answers without an id is an upstream error, not a page called "undefined"', async () => {
    for (const body of [null, {}, { title: 'x' }, { id: null }, { id: {} }]) {
      h.confluence.mockReset();
      h.confluence.mockResolvedValue(body);
      await expect(upsertPage({ spaceId: '9', title: 'T', adf: { type: 'doc', version: 1, content: [] } }), JSON.stringify(body)).rejects.toMatchObject({ code: 'upstream' });
    }
  });

  it('PARTIAL FAILURE: the update (PUT) failing after the version read leaves the old page alone and never creates a stray page', async () => {
    const methods: string[] = [];
    h.confluence.mockImplementation(async (_p: unknown, init?: { method?: string }) => {
      methods.push(init?.method ?? 'GET');
      if ((init?.method ?? 'GET') === 'GET') return { id: '5', status: 'current', spaceId: '9', title: 'T', version: { number: 3 } };
      throw new CairnError('upstream', 503, 'Confluence PUT -> 503', 'x');
    });
    await expect(upsertPage({ spaceId: '9', title: 'T', adf: {}, pageId: '5' })).rejects.toMatchObject({ code: 'upstream' });
    expect(methods).toEqual(['GET', 'PUT']);
  });

  it('page ids that are not digits never reach the wire', async () => {
    for (const bad of ['5/../6', '5?x=1', '5 ', 'abc', '', '١٢٣', '5\n6']) {
      await expect(getPageAdf(bad), JSON.stringify(bad)).rejects.toMatchObject({ code: 'invalid_input' });
      // An empty id means "no page yet" (it creates one), so it is not an invalid id for upsert.
      if (bad !== '') await expect(upsertPage({ spaceId: '9', title: 'T', adf: {}, pageId: bad }), JSON.stringify(bad)).rejects.toMatchObject({ code: 'invalid_input' });
    }
    expect(h.confluence).not.toHaveBeenCalled();
  });

  it('getPageAdf: a body that is truncated JSON, a JSON string of a string, an object, or missing reads as "no ADF", never throws', async () => {
    for (const body of [null, {}, { body: {} }, { body: { atlas_doc_format: { value: '{"type":"doc"' } } }, { body: { atlas_doc_format: { value: 'null' } } }, { body: { atlas_doc_format: { value: { type: 'doc', content: [] } } } }, { body: { value: 7 } }]) {
      h.confluence.mockReset();
      h.confluence.mockResolvedValue({ ...(body ?? {}), id: '5', spaceId: '9', title: 'T', version: { number: 2 }, _links: { base: 'https://x.atlassian.net/wiki', webui: '/spaces/S/pages/5' } });
      const page = await getPageAdf('5');
      expect(page.title).toBe('T');
    }
  });
});
