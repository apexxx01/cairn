import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ jira: vi.fn() }));
vi.mock('@forge/api', () => ({
  asUser: vi.fn(),
  asApp: vi.fn(),
  assumeTrustedRoute: (v: string) => ({ value: v }),
  route: (t: TemplateStringsArray, ...p: unknown[]) => ({ value: t.reduce((a, s, i) => a + s + (i < p.length ? encodeURIComponent(String(p[i])) : ''), '') }),
}));
vi.mock('../src/adapters/http', async (orig) => ({ ...(await orig<typeof import('../src/adapters/http')>()), jira: h.jira }));

import { CairnError } from '../src/adapters/errors';
import {
  addFieldToProjectScreens,
  canAdminister,
  createIssue,
  createProject,
  fetchEpicTree,
  findFieldId,
  findProjectByName,
  getProjectByKey,
  listCreatableProjects,
  listSampleItems,
} from '../src/adapters/jira';

const path = (call: unknown[]): string => String((call[0] as { value?: string } | string) && ((call[0] as { value?: string }).value ?? call[0]));

beforeEach(() => {
  h.jira.mockReset();
});

/** Route a fake Jira by path prefix. */
function fakeJira(table: Record<string, unknown | ((init: any) => unknown)>) {
  h.jira.mockImplementation(async (p: { value?: string } | string, init: any) => {
    const url = typeof p === 'string' ? p : String(p.value);
    for (const [prefix, v] of Object.entries(table)) {
      if (url.startsWith(prefix)) {
        const out = typeof v === 'function' ? (v as (i: any) => unknown)(init) : v;
        if (out instanceof Error) throw out;
        return out;
      }
    }
    throw new CairnError('not_found', 404, `unexpected ${url}`, 'x');
  });
}

describe('createIssue: hidden identity', () => {
  it('sends issue properties alongside the fields', async () => {
    h.jira.mockResolvedValue({ key: 'RBC-2', id: '2' });
    await createIssue({ projectKey: 'RBC', issueType: 'Task', summary: 's', properties: [{ key: 'cairn.sample', value: { n: 3 } }] });
    const body = h.jira.mock.calls[0]![1].json;
    expect(body.properties).toEqual([{ key: 'cairn.sample', value: { n: 3 } }]);
    expect(body.fields.summary).toBe('s');
  });

  it('sends no properties key when there are none', async () => {
    h.jira.mockResolvedValue({ key: 'RBC-2', id: '2' });
    await createIssue({ projectKey: 'RBC', issueType: 'Task', summary: 's' });
    expect(h.jira.mock.calls[0]![1].json).not.toHaveProperty('properties');
  });
});

describe('listSampleItems', () => {
  it('asks for the cairn.sample property and reads n and the status category back', async () => {
    h.jira.mockResolvedValue({
      issues: [
        { key: 'RBC-2', properties: { 'cairn.sample': { n: 0, id: 'cairn-sample-0' } }, fields: { summary: 'One', status: { statusCategory: { key: 'done' } } } },
        { key: 'RBC-3', properties: {}, fields: { summary: 'Two', status: { statusCategory: { key: 'new' } } } },
      ],
      isLast: true,
    });
    const items = await listSampleItems('rbc-1');
    expect(h.jira.mock.calls[0]![1].json).toMatchObject({ jql: 'parent = RBC-1 ORDER BY key ASC', properties: ['cairn.sample'] });
    expect(items).toEqual([
      { key: 'RBC-2', n: 0, summary: 'One', statusCategory: 'done' },
      { key: 'RBC-3', n: null, summary: 'Two', statusCategory: 'new' },
    ]);
  });
});

describe('projects', () => {
  it('finds a project by exact name only', async () => {
    h.jira.mockResolvedValue({ values: [{ id: '1', key: 'RBCX', name: 'Reading Buddies (Cairn sample) copy' }, { id: '2', key: 'RBC2', name: 'reading buddies (cairn sample)', simplified: false }] });
    expect(await findProjectByName('Reading Buddies (Cairn sample)')).toMatchObject({ key: 'RBC2', teamManaged: false });
    h.jira.mockResolvedValue({ values: [] });
    expect(await findProjectByName('x')).toBeNull();
  });

  it('getProjectByKey is null on 404 and rethrows anything else', async () => {
    h.jira.mockRejectedValueOnce(new CairnError('not_found', 404, 'x', 'x'));
    expect(await getProjectByKey('RBC')).toBeNull();
    h.jira.mockRejectedValueOnce(new CairnError('upstream', 500, 'x', 'x'));
    await expect(getProjectByKey('RBC')).rejects.toMatchObject({ code: 'upstream' });
  });

  it('createProject posts a company-managed template with the lead and the project lead as default assignee', async () => {
    h.jira.mockResolvedValue({ id: 10010, key: 'RBC' });
    const r = await createProject({ key: 'rbc', name: 'N', projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', leadAccountId: 'acct' });
    expect(r).toEqual({ id: '10010', key: 'RBC' });
    expect(h.jira.mock.calls[0]![1]).toMatchObject({
      method: 'POST',
      json: { key: 'RBC', projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', leadAccountId: 'acct', assigneeType: 'PROJECT_LEAD' },
    });
  });

  it('canAdminister and listCreatableProjects never throw', async () => {
    h.jira.mockResolvedValueOnce({ permissions: { ADMINISTER: { havePermission: true } } });
    expect(await canAdminister()).toBe(true);
    h.jira.mockRejectedValueOnce(new Error('boom'));
    expect(await canAdminister()).toBe(false);
    h.jira.mockResolvedValueOnce({ values: [{ key: 'READ', name: 'Reading Club' }] });
    expect(await listCreatableProjects()).toEqual([{ key: 'READ', name: 'Reading Club' }]);
    h.jira.mockRejectedValueOnce(new Error('boom'));
    expect(await listCreatableProjects()).toEqual([]);
  });
});

describe('findFieldId', () => {
  it('searches fields by name (GET /field omits API-created fields), prefers a number field, then the oldest', async () => {
    h.jira.mockResolvedValue({
      isLast: true,
      values: [
        { id: 'customfield_10843', name: 'Participants', schema: { type: 'number', customId: 10843 } },
        { id: 'customfield_10027', name: 'Request participants', schema: { type: 'array', customId: 10027 } },
        { id: 'customfield_10840', name: 'participants', schema: { type: 'number', customId: 10840 } },
        { id: 'customfield_10900', name: 'Participants', schema: { type: 'string', customId: 10900 } },
      ],
    });
    expect(await findFieldId('Participants')).toBe('customfield_10840');
    expect(path(h.jira.mock.calls[0]!)).toContain('/rest/api/3/field/search?query=Participants&type=custom');
  });

  it('returns null when nothing has that exact name', async () => {
    h.jira.mockResolvedValue({ isLast: true, values: [{ id: 'customfield_10027', name: 'Request participants', schema: { type: 'array', customId: 10027 } }] });
    expect(await findFieldId('Participants')).toBeNull();
  });
});

describe('fetchEpicTree', () => {
  const raw = (key: string, subtasks?: string[], parent?: string) => ({
    id: key.replace(/\D/g, ''),
    key,
    fields: {
      summary: key,
      status: { name: 'Done', statusCategory: { key: 'done' } },
      issuetype: { name: subtasks === undefined && parent ? 'Sub-task' : 'Task' },
      created: '2026-12-01T00:00:00.000+0000',
      labels: [],
      ...(subtasks ? { subtasks: subtasks.map((k) => ({ key: k })) } : {}),
      ...(parent ? { parent: { key: parent } } : {}),
    },
  });
  const queries = () => h.jira.mock.calls.map((c) => String((c[1] as any).json.jql));

  it('needs no second round of queries when no child has sub-tasks', async () => {
    h.jira.mockResolvedValue({ isLast: true, issues: [raw('E-2', []), raw('E-3', [])].map((r) => ({ ...r, fields: { ...r.fields, subtasks: [] } })) });
    const tree = await fetchEpicTree('E-1');
    expect(tree.map((i) => i.key)).toEqual(['E-2', 'E-3']);
    expect(queries()).toHaveLength(1);
    expect(queries()[0]).toContain('parent = E-1');
  });

  it('asks about sub-tasks only for the children that have some, and returns them after the direct children', async () => {
    h.jira.mockImplementation(async (_p: unknown, init: any) => {
      const jql = String(init.json.jql);
      if (jql.startsWith('parent = E-1')) {
        return { isLast: true, issues: [{ ...raw('E-2'), fields: { ...raw('E-2').fields, subtasks: [{ key: 'E-9' }] } }, { ...raw('E-3'), fields: { ...raw('E-3').fields, subtasks: [] } }] };
      }
      return { isLast: true, issues: [raw('E-9', undefined, 'E-2')] };
    });
    const tree = await fetchEpicTree('E-1');
    expect(tree.map((i) => i.key)).toEqual(['E-2', 'E-3', 'E-9']);
    expect(tree[2]!.parentKey).toBe('E-2');
    const second = queries()[1]!;
    expect(second).toContain('parent in (E-2)');
    expect(second).not.toContain('E-3');
  });

  it('if Jira leaves the subtasks field out, falls back to asking about every child', async () => {
    h.jira.mockImplementation(async (_p: unknown, init: any) => {
      const jql = String(init.json.jql);
      return jql.startsWith('parent = E-1') ? { isLast: true, issues: [raw('E-2'), raw('E-3')] } : { isLast: true, issues: [] };
    });
    await fetchEpicTree('E-1');
    expect(queries()[1]).toContain('parent in (E-2, E-3)');
  });

  it('follows nextPageToken across pages', async () => {
    h.jira.mockImplementation(async (_p: unknown, init: any) => {
      const body = init.json;
      if (!String(body.jql).startsWith('parent = E-1')) return { isLast: true, issues: [] };
      return body.nextPageToken
        ? { isLast: true, issues: [{ ...raw('E-3'), fields: { ...raw('E-3').fields, subtasks: [] } }] }
        : { isLast: false, nextPageToken: 'tok', issues: [{ ...raw('E-2'), fields: { ...raw('E-2').fields, subtasks: [] } }] };
    });
    const tree = await fetchEpicTree('E-1');
    expect(tree.map((i) => i.key)).toEqual(['E-2', 'E-3']);
  });
});

describe('addFieldToProjectScreens', () => {
  const tabs: Record<string, Array<{ id: number }>> = { '1': [{ id: 11 }], '2': [{ id: 21 }], '3': [{ id: 31 }] };
  const base = () => ({
    '/rest/api/3/project/RBC': { id: '10010', key: 'RBC', name: 'RBC' },
    '/rest/api/3/issuetypescreenscheme/project': { values: [{ issueTypeScreenScheme: { id: '7' } }] },
    '/rest/api/3/issuetypescreenscheme/mapping': { values: [{ screenSchemeId: '5' }, { screenSchemeId: '5' }] },
    '/rest/api/3/screenscheme': { values: [{ screens: { create: 1, edit: 2, view: 9, default: 3 } }] },
  });

  it('adds the field to the create, edit and default screens (not view), and reports how many', async () => {
    const posted: string[] = [];
    h.jira.mockImplementation(async (p: any, init: any) => {
      const url = String(p.value ?? p);
      if (/\/screens\/\d+\/tabs$/.test(url)) return tabs[url.split('/screens/')[1]!.split('/')[0]!];
      if (/\/tabs\/\d+\/fields$/.test(url)) {
        if (init?.method === 'POST') {
          posted.push(url);
          return { id: 'customfield_10042' };
        }
        return [];
      }
      for (const [prefix, v] of Object.entries(base())) if (url.startsWith(prefix)) return v;
      throw new CairnError('not_found', 404, url, 'x');
    });
    const r = await addFieldToProjectScreens('RBC', 'customfield_10042');
    expect(r).toEqual({ ok: true, added: 3 });
    expect(posted.sort()).toEqual(['/rest/api/3/screens/1/tabs/11/fields', '/rest/api/3/screens/2/tabs/21/fields', '/rest/api/3/screens/3/tabs/31/fields']);
    expect(h.jira.mock.calls.every((c) => !/screens\/9\//.test(path(c)))).toBe(true);
    // Verified live: Jira only serves GET at /issuetypescreenscheme/mapping?issueTypeScreenSchemeId=..., the
    // /issuetypescreenscheme/{id}/mapping path is PUT-only and fails for an app with "Authentication Required".
    expect(h.jira.mock.calls.map(path)).toContain('/rest/api/3/issuetypescreenscheme/mapping?issueTypeScreenSchemeId=7&maxResults=100');
  });

  it('is idempotent: a screen that already has the field is left alone', async () => {
    h.jira.mockImplementation(async (p: any, init: any) => {
      const url = String(p.value ?? p);
      if (/\/screens\/\d+\/tabs$/.test(url)) return tabs[url.split('/screens/')[1]!.split('/')[0]!];
      if (/\/tabs\/\d+\/fields$/.test(url)) {
        if (init?.method === 'POST') throw new Error('should not post');
        return [{ id: 'customfield_10042' }];
      }
      for (const [prefix, v] of Object.entries(base())) if (url.startsWith(prefix)) return v;
      throw new CairnError('not_found', 404, url, 'x');
    });
    expect(await addFieldToProjectScreens('RBC', 'customfield_10042')).toEqual({ ok: true, added: 0 });
  });

  it('says team-managed when the project has no issue type screen scheme', async () => {
    fakeJira({
      '/rest/api/3/project/RBC': { id: '10010', key: 'RBC', name: 'RBC', simplified: true },
      '/rest/api/3/issuetypescreenscheme/project': { values: [] },
    });
    expect(await addFieldToProjectScreens('RBC', 'f')).toMatchObject({ ok: false, reason: 'team-managed' });
  });

  it('never throws: a non-admin gets reason forbidden, anything else reason error', async () => {
    fakeJira({
      '/rest/api/3/project/RBC': { id: '10010', key: 'RBC', name: 'RBC' },
      '/rest/api/3/issuetypescreenscheme/project': new CairnError('forbidden', 403, 'no', 'no'),
    });
    expect(await addFieldToProjectScreens('RBC', 'f')).toMatchObject({ ok: false, reason: 'forbidden' });
    fakeJira({
      '/rest/api/3/project/RBC': { id: '10010', key: 'RBC', name: 'RBC' },
      '/rest/api/3/issuetypescreenscheme/project': new CairnError('upstream', 500, 'down', 'x'),
    });
    expect(await addFieldToProjectScreens('RBC', 'f')).toMatchObject({ ok: false, reason: 'error' });
    h.jira.mockRejectedValue(new CairnError('not_found', 404, 'x', 'x'));
    expect(await addFieldToProjectScreens('RBC', 'f')).toMatchObject({ ok: false, reason: 'error' });
  });
});
