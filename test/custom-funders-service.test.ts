import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { IssueLite } from '../src/core/contracts';
import { SAMPLE_PROGRAMME, type SampleTask } from '../src/core/sample';

// The real store and service, with the Forge edges faked. The one thing modelled on purpose: Forge key-value storage is
// separate for Jira and for Confluence (two installations), while issue and page properties are shared. Report CI and
// Rovo run on the Confluence side, so a funder added in Jira must reach them through the epic's property.

const EPIC = 'READ-1';
const SITE = 'https://reading-buddies.atlassian.net';
const NOW_ISO = '2026-12-09T06:30:00.000Z';
const NOW_JIRA = '2026-12-09T12:00:00.000+0530';

const world = vi.hoisted(() => ({
  product: 'jira' as 'jira' | 'confluence',
  kv: { jira: new Map<string, unknown>(), confluence: new Map<string, unknown>() },
  issueProps: new Map<string, unknown>(),
  pageProps: new Map<string, unknown>(),
  pages: new Map<string, { title: string; adf: unknown }>(),
  issues: [] as unknown[],
  nextPage: 100,
  failIssuePropWrites: false,
}));

vi.mock('@forge/kvs', () => ({
  kvs: {
    get: async (k: string) => (world.kv[world.product].has(k) ? structuredClone(world.kv[world.product].get(k)) : undefined),
    set: async (k: string, v: unknown) => void world.kv[world.product].set(k, structuredClone(v)),
  },
}));
vi.mock('../src/adapters/jira', () => ({
  siteBaseUrl: async () => SITE,
  currentUser: async () => ({ accountId: 'acct-me', displayName: 'Tendai', timeZone: 'Asia/Kolkata' }),
  userDisplayName: async () => null,
  findFieldId: async () => 'customfield_10042',
  listNumberFields: async () => [],
  fetchEpicTree: async () => world.issues,
  getEpic: async (key: string) => ({ key, summary: 'Reading Buddies', projectKey: 'READ', labels: [], issueType: 'Epic' }),
  getIssueProperty: async (key: string, p: string) => (world.issueProps.has(`${key}|${p}`) ? structuredClone(world.issueProps.get(`${key}|${p}`)) : null),
  setIssueProperty: async (key: string, p: string, v: unknown) => {
    if (world.failIssuePropWrites) throw new Error('no edit permission');
    world.issueProps.set(`${key}|${p}`, structuredClone(v));
  },
}));
vi.mock('../src/adapters/confluence', () => ({
  listSpaces: async () => [{ id: '9', key: 'LIT', name: 'Literacy', type: 'global' }],
  upsertPage: async (i: { pageId?: string | null; title: string; adf: unknown }) => {
    const id = i.pageId ?? String(world.nextPage++);
    world.pages.set(id, { title: i.title, adf: structuredClone(i.adf) });
    return { pageId: id, url: `${SITE}/wiki/spaces/LIT/pages/${id}`, title: i.title, version: 1, created: !i.pageId };
  },
  getPageAdf: async (id: string) => ({ adf: structuredClone(world.pages.get(id)?.adf), title: world.pages.get(id)?.title ?? '', version: 1, url: '', spaceId: '9' }),
  getPageProperty: async (id: string) => (world.pageProps.has(id) ? structuredClone(world.pageProps.get(id)) : null),
  setPageProperty: async (id: string, _k: string, v: unknown) => void world.pageProps.set(id, structuredClone(v)),
}));

import * as service from '../src/service';
import { build, missing, resolveFunder } from '../src/actions';
import { handlers } from '../src/index';
import { MAX_CUSTOM_FUNDERS } from '../src/core/customFunders';
import { getCustomFunders, getFunderSnapshot } from '../src/adapters/store';

function toIssues(tasks: SampleTask[], startAt: number): IssueLite[] {
  return tasks.map((t, i) => ({
    id: String(10000 + startAt + i),
    key: `READ-${startAt + i}`,
    summary: t.summary,
    type: 'Task',
    status: t.statusCategory === 'done' ? 'Done' : 'To Do',
    statusCategory: t.statusCategory,
    created: NOW_JIRA,
    resolved: t.statusCategory === 'done' ? NOW_JIRA : null,
    labels: t.labels,
    assigneeAccountId: t.assigneeRole ? 'acct-me' : null,
    assigneeName: t.assigneeRole ? 'Tendai' : null,
    parentKey: EPIC,
    fields: { Participants: t.participants },
  }));
}

const FUNDER = {
  name: 'Hope Trust annual return',
  measures: [
    { metricId: 'children_enrolled', label: 'Young readers we supported' },
    { metricId: 'sessions_delivered' },
    { metricId: 'reading_level_gains' },
  ],
  questions: ['Tell us about one child whose reading grew this year.'],
};
const PERIOD = { kind: 'grantToDate' as const, start: '2026-12-08' };

async function addFunder(input: unknown = FUNDER): Promise<string> {
  const r = await service.createFunder(input);
  return r.funder.id;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW_ISO));
  world.product = 'jira';
  world.kv.jira.clear();
  world.kv.confluence.clear();
  world.issueProps.clear();
  world.pageProps.clear();
  world.pages.clear();
  world.nextPage = 100;
  world.failIssuePropWrites = false;
  world.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
});
afterEach(() => vi.useRealTimers());

describe('create, list, delete', () => {
  it('starts empty, offers every library measure, and lists what was added', async () => {
    const empty = await service.listFunders();
    expect(empty.funders).toEqual([]);
    expect(empty.max).toBe(MAX_CUSTOM_FUNDERS);
    expect(empty.measureOptions.map((o) => o.id)).toContain('children_enrolled');
    expect(empty.measureOptions.find((o) => o.id === 'work_open')?.universal).toBe(true);
    expect(empty.measureOptions.find((o) => o.id === 'children_enrolled')?.universal).toBe(false);

    const id = await addFunder();
    expect(id).toMatch(/^custom_[a-z0-9]{8}$/);
    const list = await service.listFunders();
    expect(list.funders).toHaveLength(1);
    expect(list.funders[0]).toMatchObject({
      id,
      name: 'Hope Trust annual return',
      measureCount: 3,
      questionCount: 1,
      measures: ['Young readers we supported', 'Sessions delivered', 'Reading-level gains'],
      usedOn: [],
    });
  });

  it('refuses invalid input with a plain message for every problem, and stores nothing', async () => {
    const err = await service.createFunder({ name: '', measures: [{ metricId: 'nope' }], questions: ['q'.repeat(500)] }).catch((e) => e);
    expect(err.code).toBe('invalid_input');
    expect(err.message).toBe('Give the funder a name.');
    expect(err.hint).toContain('not one Cairn can count');
    expect(err.hint).toContain('300 characters');
    expect(await getCustomFunders()).toEqual([]);
  });

  it('refuses a name already taken, by a built-in funder or an earlier one', async () => {
    await addFunder();
    await expect(service.createFunder({ ...FUNDER })).rejects.toMatchObject({ message: 'You already added a funder with that name.' });
    await expect(service.createFunder({ ...FUNDER, name: 'City Council' })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('stops at the cap with a clear message', async () => {
    for (let i = 0; i < MAX_CUSTOM_FUNDERS; i++) await addFunder({ ...FUNDER, name: `Funder ${i}` });
    const err = await service.createFunder({ ...FUNDER, name: 'One too many' }).catch((e) => e);
    expect(err.message).toBe('Funder limit reached');
    expect(err.hint).toMatch(/up to 10 funders/);
    expect((await service.listFunders()).funders).toHaveLength(MAX_CUSTOM_FUNDERS);
  });

  it('removes a funder nobody uses; a second removal says it is gone', async () => {
    const id = await addFunder();
    expect(await service.deleteFunder(id)).toMatchObject({ removed: id, name: 'Hope Trust annual return' });
    expect((await service.listFunders()).funders).toEqual([]);
    await expect(service.deleteFunder(id)).rejects.toMatchObject({ code: 'not_found' });
  });

  it('only removes funders the user added', async () => {
    for (const bad of ['generic', 'community_foundation', '', null, undefined, 42, { id: 'x' }, 'custom_../etc']) {
      await expect(service.deleteFunder(bad)).rejects.toMatchObject({ code: 'invalid_input' });
    }
  });

  it('refuses to remove a funder an epic still uses, and names the epic', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    const err = await service.deleteFunder(id).catch((e) => e);
    expect(err.code).toBe('conflict');
    expect(err.hint).toContain(EPIC);
    expect((await service.listFunders()).funders[0]?.usedOn).toEqual([EPIC]);
    // after the epic stops using it, it can go
    await service.setupGrant(EPIC, { funderIds: ['generic'], period: PERIOD });
    await expect(service.deleteFunder(id)).resolves.toMatchObject({ removed: id });
  });

  it('the resolvers wrap it all as { ok, ... } and { ok: false, error }', async () => {
    const created = (await handlers.createFunder!({ payload: FUNDER })) as { funder: { id: string } };
    expect(created.funder.id).toMatch(/^custom_/);
    expect((await handlers.listFunders!({})) as { funders: unknown[] }).toMatchObject({ funders: [{ id: created.funder.id }] });
    await expect(handlers.createFunder!({ payload: { name: 'x' } })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(handlers.deleteFunder!({ payload: {} })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(handlers.deleteFunder!({ payload: { funderId: created.funder.id } })).resolves.toMatchObject({ removed: created.funder.id });
  });
});

describe('a custom funder on an epic', () => {
  it('shows up in the funder picker next to the built-in ones, then in the epic once chosen', async () => {
    const id = await addFunder();
    const before = await service.getState(EPIC);
    expect(before.profiles.map((p) => p.id)).toEqual(['generic', 'community_foundation', 'city_council', id]);
    expect(before.profiles[3]).toMatchObject({ custom: true, shortName: 'Hope Trust annual return', measureCount: 3, questionCount: 1 });
    expect(before.profiles[0]).toEqual({ id: 'generic', name: 'Progress summary', shortName: 'Progress summary' });

    await service.setupGrant(EPIC, { funderIds: ['community_foundation', id], period: PERIOD });
    const after = await service.getState(EPIC);
    expect(after.grant?.funderIds).toEqual(['community_foundation', id]);
    expect(after.readiness[id]).toMatchObject({ requiredTotal: 3, requiredOk: 2 });
    expect(after.readiness[id]?.missing.map((x) => x.metricId)).toEqual(['reading_level_gains']);
  });

  it('keeps the epic usable when the site list can not be read', async () => {
    world.kv.jira.set('funders:custom', 'garbage');
    const state = await service.getState(EPIC);
    expect(state.profiles.map((p) => p.id)).toEqual(['generic', 'community_foundation', 'city_council']);
  });

  it('builds a report named for the funder, fills in 214 and keeps the red line, then refreshes the same page', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    const r = await service.buildReport(EPIC, id, '9');
    expect(r.created).toBe(true);
    expect(r.model.title).toMatch(/^Reading Buddies: Hope Trust annual return report, /);
    const rows = r.model.sections.flatMap((s) => s.rows);
    expect(rows.find((x) => x.result.metricId === 'children_enrolled')?.result.value).toBe(214);
    expect(r.model.readiness.missing.map((x) => x.metricId)).toEqual(['reading_level_gains']);
    const again = await service.buildReport(EPIC, id);
    expect(again.created).toBe(false);
    expect(again.pageId).toBe(r.pageId);
  });

  it('lists what is missing, files the gap task, and drafts story facts from the funder wording', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    const w = await service.whatsMissing(EPIC, id);
    expect(w.funders[0]).toMatchObject({ funderId: id, shortName: 'Hope Trust annual return' });
    expect(w.funders[0]?.missing.map((x) => x.metricId)).toEqual(['reading_level_gains']);
    const facts = await service.narrativeFacts(EPIC, id);
    expect(facts.prompts).toEqual([{ heading: 'Tell us about one child whose reading grew this year.', prompt: 'Tell us about one child whose reading grew this year.' }]);
    expect(facts.figures.find((f) => f.metricId === 'children_enrolled')?.label).toBe('Young readers we supported');
    await expect(service.createGapTask(EPIC, id, 'books_distributed')).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('Measures editor and Run proof see the custom funder measures', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    const ms = await service.getMeasures(EPIC);
    expect(ms.measures.map((x) => x.id).sort()).toEqual(['children_enrolled', 'reading_level_gains', 'sessions_delivered']);
    await expect(service.previewMeasure(EPIC, 'books_distributed', undefined)).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('a set-up for an unknown or tampered funder id is refused', async () => {
    for (const funderIds of [['custom_zzzzzzzz'], ['custom_ab12cd34', 'generic'], ['__proto__'], ['custom_../x']]) {
      await expect(service.setupGrant(EPIC, { funderIds, period: PERIOD })).rejects.toMatchObject({ code: 'unknown_funder' });
    }
    expect(world.issueProps.size).toBe(0);
  });
});

describe('Report CI and Rovo on the Confluence side, where the site list does not exist', () => {
  it('the epic carries its own copy of the funder, in a property Confluence can read', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    const prop = world.issueProps.get(`${EPIC}|cairn.funder.${id}`) as { value: { id: string; name: string } };
    expect(prop.value).toMatchObject({ id, name: 'Hope Trust annual return' });
    expect(new TextEncoder().encode(JSON.stringify(prop)).length).toBeLessThan(32_000);
  });

  it('Report CI passes the untouched page and fails a typed-over figure, from a Confluence-only installation', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    const built = await service.buildReport(EPIC, id, '9');

    world.product = 'confluence'; // the byline runs here: empty KVS, shared properties
    expect(await getCustomFunders()).toEqual([]);
    const pass = await service.ciCheck(built.pageId);
    expect(pass.status).toBe('pass');
    expect(pass.binding).toMatchObject({ epicKey: EPIC, funderId: id });

    const page = world.pages.get(built.pageId)!;
    const doc = JSON.parse(JSON.stringify(page.adf));
    let edited = false;
    const walk = (n: any) => {
      if (n?.type === 'text' && !edited && n.marks?.some((mk: any) => mk.type === 'link' && String(mk.attrs?.href).includes('cairnMetric=children_enrolled'))) {
        n.text = n.text.replace(/[\d,.]+/, '250');
        edited = true;
      }
      (n?.content ?? []).forEach(walk);
    };
    walk(doc);
    expect(edited).toBe(true);
    world.pages.set(built.pageId, { ...page, adf: doc });
    const fail = await service.ciCheck(built.pageId);
    expect(fail.status).toBe('fail');
    expect(fail.mismatches).toBe(1);
    expect(fail.rows.filter((r) => r.status === 'mismatch').map((r) => r.metricId)).toEqual(['children_enrolled']);
  });

  it('Rovo (Confluence side) builds the report and calls the funder by name, not by id', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id, 'generic'], period: PERIOD });
    await service.buildReport(EPIC, id, '9'); // built once from the Jira panel, which is where a space gets chosen
    world.product = 'confluence';
    const names = await service.funderShortNames(EPIC, [id, 'generic']);
    expect(names).toEqual({ [id]: 'Hope Trust annual return', generic: 'Progress summary' });
    expect(resolveFunder('hope trust annual return', [id, 'generic'], names)).toEqual({ id });
    expect(resolveFunder('', [id, 'generic'], names)).toMatchObject({ ask: expect.stringContaining('Hope Trust annual return (') });
    const text = await build({ epicKey: EPIC, funderId: 'Hope Trust annual return' });
    expect(text).toMatch(/^(Built|Refreshed) .Reading Buddies: Hope Trust annual return report/);
    expect(text).toContain('Young readers we supported: 214 children');
    expect(await missing({ epicKey: EPIC, funderId: 'Hope Trust annual return' })).toContain('Reading-level gains');
  });

  it('a report still builds after its funder is removed from the site list (the epic keeps its copy)', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    world.kv.jira.delete('funders:custom'); // the site list is gone (or removed behind our back)
    expect((await service.buildReport(EPIC, id, '9')).created).toBe(true);
    // and the funder still shows in the epic's own picker so editing the set-up does not silently drop it
    const state = await service.getState(EPIC);
    expect(state.profiles.map((p) => p.id)).toContain(id);
    await expect(service.setupGrant(EPIC, { funderIds: [id], period: PERIOD })).resolves.toBeTruthy();
  });

  it('when the epic copy cannot be read, Report CI says what to do instead of crashing', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    const built = await service.buildReport(EPIC, id, '9');
    world.issueProps.delete(`${EPIC}|cairn.funder.${id}`);
    world.product = 'confluence';
    const err = await service.ciCheck(built.pageId).catch((e) => e);
    expect(err.code).toBe('unknown_funder');
    expect(err.hint).toMatch(/choose the funder again and save/);
  });

  it('a hand-edited epic property is re-checked before it is used', async () => {
    const id = await addFunder();
    await service.setupGrant(EPIC, { funderIds: [id], period: PERIOD });
    const key = `${EPIC}|cairn.funder.${id}`;
    const rec = world.issueProps.get(key) as { cairnAt: number; value: any };
    rec.value.sections[0].items.push({ kind: 'metric', metricId: '__proto__', required: true });
    rec.value.name = 'Hope\u202e Trust';
    world.issueProps.set(key, { ...rec, cairnAt: Date.now() + 1000 });
    world.product = 'confluence';
    expect(await getFunderSnapshot(EPIC, id)).toBeNull();
  });
});
