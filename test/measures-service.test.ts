import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import Ajv from 'ajv-draft-04';
import schema from '@atlaskit/adf-schema/dist/json-schema/v1/full.json';
import type { GrantConfig, IssueLite, MetricSource, StatusCategory } from '../src/core/contracts';
import { SAMPLE_GAP_FILL, SAMPLE_PROGRAMME, type SampleTask } from '../src/core/sample';
import { METRIC_LIBRARY } from '../src/core/profiles';
import { describeMeasureSource } from '../src/core/measures';

const SITE = 'https://reading-buddies.atlassian.net';
const EPIC = 'READ-1';
const NOW_ISO = '2026-12-09T06:30:00.000Z';
const NOW_JIRA = '2026-12-09T12:00:00.000+0530';

const db = {
  kv: new Map<string, unknown>(),
  issues: [] as IssueLite[],
  pages: new Map<string, { title: string; adf: unknown }>(),
  nextPage: 100,
};

const m = vi.hoisted(() => ({
  fetchEpicTree: vi.fn(),
  findFieldId: vi.fn(),
  listNumberFields: vi.fn(),
  getEpic: vi.fn(),
  upsertPage: vi.fn(),
  getPageAdf: vi.fn(),
  listSpaces: vi.fn(),
}));

vi.mock('../src/adapters/jira', () => ({
  siteBaseUrl: async () => SITE,
  currentUser: async () => ({ accountId: 'acct-me', displayName: 'Tendai', timeZone: 'Asia/Kolkata' }),
  userDisplayName: async () => null,
  findFieldId: m.findFieldId,
  listNumberFields: m.listNumberFields,
  fetchEpicTree: m.fetchEpicTree,
  getEpic: m.getEpic,
  createTask: vi.fn(),
  createEpic: vi.fn(),
  transitionToCategory: vi.fn(),
  ensureParticipantsField: vi.fn(),
  findEpicByLabel: vi.fn(),
  getIssueBrief: vi.fn(),
  canAdminister: vi.fn(),
  listCreatableProjects: vi.fn(),
}));
vi.mock('../src/adapters/confluence', () => ({
  listSpaces: m.listSpaces,
  upsertPage: m.upsertPage,
  getPageAdf: m.getPageAdf,
}));
vi.mock('../src/adapters/store', () => ({
  getGrant: async (k: string) => db.kv.get(`grant:${k}`) ?? null,
  getCustomFunders: async () => (await import('../src/core/customFunders')).parseStoredLibrary(structuredClone(db.kv.get('funders:custom'))),
  saveCustomFunders: async (list: unknown) => void db.kv.set('funders:custom', structuredClone(list)),
  getFunderSnapshot: async (e: string, f: string) => (await import('../src/core/customFunders')).parseStoredFunder(structuredClone(db.kv.get(`funder:${e}:${f}`))),
  saveFunderSnapshot: async (e: string, p: { id: string }) => void db.kv.set(`funder:${e}:${p.id}`, structuredClone(p)),
  saveGrant: async (g: GrantConfig) => void db.kv.set(`grant:${g.epicKey}`, structuredClone(g)),
  getReportLink: async (e: string, f: string) => db.kv.get(`link:${e}:${f}`) ?? null,
  saveReportLink: async (e: string, f: string, l: unknown) => void db.kv.set(`link:${e}:${f}`, l),
  getPageBinding: async (p: string) => db.kv.get(`bind:${p}`) ?? null,
  savePageBinding: async (p: string, b: unknown) => void db.kv.set(`bind:${p}`, b),
  getGrantsIndex: async () => [],
  upsertGrantIndex: async () => undefined,
  removeFromGrantsIndex: async () => undefined,
  getCurrentSampleJobId: async () => null,
  getJob: async () => null,
  getSettings: async () => (db.kv.get('settings') as object) ?? {},
  saveSettings: async (patch: object) => {
    const next = { ...((db.kv.get('settings') as object) ?? {}), ...patch };
    db.kv.set('settings', next);
    return next;
  },
}));

import * as service from '../src/service';
import { resolver } from '../src/index';

const validateAdf = new Ajv({ strict: false, allErrors: true }).compile(schema as object);

function toIssues(tasks: SampleTask[], startAt: number): IssueLite[] {
  return tasks.map((t, i) => {
    const n = startAt + i;
    return {
      id: String(10000 + n),
      key: `READ-${n}`,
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
    };
  });
}

let seq = 500;
function foreign(over: Partial<IssueLite>): IssueLite {
  seq += 1;
  return {
    id: String(seq),
    key: `READ-${seq}`,
    summary: `Foreign ${seq}`,
    type: 'Task',
    status: 'Done',
    statusCategory: 'done',
    created: NOW_JIRA,
    resolved: NOW_JIRA,
    labels: [],
    assigneeAccountId: null,
    assigneeName: null,
    parentKey: EPIC,
    fields: {},
    ...over,
  };
}

const SETUP = {
  programmeName: 'Reading Buddies',
  funderIds: ['community_foundation', 'city_council', 'generic'],
  period: { kind: 'grantToDate' as const, start: '2026-12-08' },
};
const BOOKS_FOR_SESSIONS: MetricSource = { kind: 'count', filter: { labelsAny: ['book-drop'], statusCategories: ['done'] }, windowOn: 'resolved' };

const grantOf = () => db.kv.get(`grant:${EPIC}`) as GrantConfig;
const valueOf = async (funder: string, metricId: string) => {
  const model = await service.computeLedger(EPIC, funder);
  return model.sections.flatMap((s) => s.rows).find((r) => r.result.metricId === metricId)!.result;
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW_ISO));
  db.kv.clear();
  db.pages.clear();
  db.nextPage = 100;
  db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
  for (const fn of Object.values(m)) fn.mockReset();
  m.fetchEpicTree.mockImplementation(async () => db.issues);
  m.findFieldId.mockResolvedValue('customfield_10042');
  m.listNumberFields.mockResolvedValue([]);
  m.getEpic.mockImplementation(async (key: string) => ({ key, summary: 'Reading Buddies', projectKey: 'READ', labels: [], issueType: 'Epic' }));
  m.listSpaces.mockResolvedValue([{ id: '9', key: 'LIT', name: 'Literacy', type: 'global' }]);
  m.upsertPage.mockImplementation(async (i: { pageId?: string | null; title: string; adf: unknown }) => {
    const created = !i.pageId;
    const id = i.pageId ?? String(db.nextPage++);
    db.pages.set(id, { title: i.title, adf: i.adf });
    return { pageId: id, url: `${SITE}/wiki/spaces/LIT/pages/${id}`, title: i.title, version: 1, created };
  });
  m.getPageAdf.mockImplementation(async (id: string) => ({ adf: db.pages.get(id)?.adf, title: db.pages.get(id)?.title ?? '', version: 1, url: '', spaceId: '9' }));
});

afterEach(() => vi.useRealTimers());

describe('getMeasures', () => {
  it('lists every measure of the set-up funders with status, value, definition and evidence', async () => {
    await service.setupGrant(EPIC, SETUP);
    const r = await service.getMeasures(EPIC);
    const ids = r.measures.map((x) => x.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(expect.arrayContaining(['children_enrolled', 'sessions_delivered', 'reading_level_gains', 'work_completed', 'contributors']));

    const enrolled = r.measures.find((x) => x.id === 'children_enrolled')!;
    expect(enrolled).toMatchObject({ label: 'Children enrolled', unit: 'children', required: true, status: 'ok', value: 214, isCustom: false });
    expect(enrolled.describe).toBe('Sum of Participants across items labeled enrolment, counted by the date they were created.');
    expect(enrolled.evidenceJql).toContain('labels in ("enrolment")');
    expect(enrolled.evidenceUrl).toContain(`${SITE}/issues/?jql=`);
    expect(enrolled.source).toEqual(METRIC_LIBRARY.children_enrolled!.source);

    const gains = r.measures.find((x) => x.id === 'reading_level_gains')!;
    expect(gains).toMatchObject({ status: 'missing', value: null, reason: 'noData', required: true });

    // Required by at least one funder counts as required.
    expect(r.measures.find((x) => x.id === 'books_distributed')!.required).toBe(false);
    expect(r.measures.find((x) => x.id === 'volunteer_tutors')!.required).toBe(true);
    expect(r.measures.every((x) => !x.isCustom)).toBe(true);
    expect(r.periodLabel).toBeTruthy();
  });

  it('returns what is on the board, direct children only', async () => {
    db.issues = [...db.issues, foreign({ labels: ['only-on-a-subtask'], parentKey: 'READ-5', type: 'Sub-task' })];
    await service.setupGrant(EPIC, SETUP);
    const { scan } = await service.getMeasures(EPIC);
    expect(scan.labels.map((l) => l.label)).toContain('session');
    expect(scan.labels.map((l) => l.label)).not.toContain('only-on-a-subtask');
    expect(scan.types.map((t) => t.type)).not.toContain('Sub-task');
    expect(scan.numericFields).toEqual([{ field: 'Participants', count: expect.any(Number) }]);
    expect(scan.labels[0]!.count).toBeGreaterThanOrEqual(scan.labels[scan.labels.length - 1]!.count);
  });

  it('suggests mappings on a board that uses none of the default labels, never offering cairn-gap', async () => {
    db.issues = [
      ...Array.from({ length: 5 }, () => foreign({ type: 'Session', labels: ['tutoring', 'cairn-gap'], assigneeAccountId: 'u1', fields: { Pupils: 4 } })),
      ...Array.from({ length: 3 }, () => foreign({ type: 'Task', labels: ['volunteer-signup'], assigneeAccountId: 'u2' })),
    ];
    await service.setupGrant(EPIC, SETUP);
    const r = await service.getMeasures(EPIC);
    const sessions = r.measures.find((x) => x.id === 'sessions_delivered')!;
    expect(sessions.status).toBe('missing');
    expect(sessions.suggestions[0]!.source).toMatchObject({ kind: 'count', filter: { types: ['Session'] } });
    expect(sessions.suggestions[0]!.matches).toBe(5);
    const onboarded = r.measures.find((x) => x.id === 'volunteers_onboarded')!;
    expect(onboarded.suggestions[0]!.source).toMatchObject({ filter: { labelsAny: ['volunteer-signup'] } });
    for (const row of r.measures) {
      for (const s of row.suggestions) {
        expect(JSON.stringify(s.source)).not.toContain('cairn-gap');
        expect(s.matches).toBeGreaterThan(0);
      }
    }
  });

  it('keeps quiet about measures that already work: no suggestions on the sample board', async () => {
    await service.setupGrant(EPIC, SETUP);
    const r = await service.getMeasures(EPIC);
    for (const row of r.measures.filter((x) => x.status === 'ok')) expect(row.suggestions).toEqual([]);
    // The red hero line gets no chip either: nothing on the board is an honest reading-level gain.
    expect(r.measures.find((x) => x.id === 'reading_level_gains')!.suggestions).toEqual([]);
  });

  it('refuses an epic that has no set-up', async () => {
    await expect(service.getMeasures(EPIC)).rejects.toMatchObject({ code: 'no_grant' });
  });
});

describe('previewMeasure', () => {
  beforeEach(async () => {
    await service.setupGrant(EPIC, SETUP);
  });

  it('evaluates without saving, with a count, sample keys and the JQL', async () => {
    const before = JSON.stringify(grantOf());
    const p = await service.previewMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS);
    const books = (await valueOf('community_foundation', 'books_distributed')).value;
    expect(p.status).toBe('ok');
    expect(p.value).toBe(books);
    expect(p.count).toBe(books);
    expect(p.sampleKeys.length).toBeLessThanOrEqual(5);
    expect(p.sampleKeys.length).toBe(Math.min(5, books!));
    expect(p.evidenceJql).toContain('labels in ("book-drop")');
    expect(p.evidenceUrl).toContain('/issues/?jql=');
    expect(p.describe).toBe('Done items labeled book-drop, counted by the date they were resolved.');
    expect(JSON.stringify(grantOf())).toBe(before); // nothing saved
  });

  it('says missing with zero matches instead of reporting 0', async () => {
    const p = await service.previewMeasure(EPIC, 'sessions_delivered', { kind: 'count', filter: { labelsAny: ['no-such-label'] }, windowOn: 'none' });
    expect(p).toMatchObject({ status: 'missing', value: null, reason: 'noData', count: 0, sampleKeys: [] });
  });

  it('previews a number field and a manual choice', async () => {
    const f = await service.previewMeasure(EPIC, 'children_enrolled', { kind: 'field', field: 'Participants', agg: 'max', filter: { labelsAny: ['enrolment'] }, windowOn: 'created' });
    expect(f.status).toBe('ok');
    expect(f.value).toBeGreaterThan(0);
    const manual = await service.previewMeasure(EPIC, 'sessions_delivered', { kind: 'manual' });
    expect(manual).toMatchObject({ status: 'missing', reason: 'noValue', count: 0 });
  });

  it('rejects an invalid source with a plain message, and an unknown measure', async () => {
    await expect(service.previewMeasure(EPIC, 'sessions_delivered', { kind: 'count', filter: {}, windowOn: 'none' })).rejects.toMatchObject({
      code: 'invalid_input',
      message: expect.stringMatching(/at least one condition/),
    });
    await expect(service.previewMeasure(EPIC, 'sessions_delivered', 'junk')).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(service.previewMeasure(EPIC, 'sessions_delivered', { kind: 'field', field: 'Nope', filter: {}, windowOn: 'none' })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    await expect(service.previewMeasure(EPIC, 'not_a_measure', BOOKS_FOR_SESSIONS)).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('does not accept a measure that is in the library but on none of this grant\'s funders', async () => {
    await service.setupGrant(EPIC, { ...SETUP, funderIds: ['generic'] });
    await expect(service.previewMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS)).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('needs a set-up grant', async () => {
    db.kv.clear();
    await expect(service.previewMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS)).rejects.toMatchObject({ code: 'no_grant' });
  });
});

describe('number fields other than Participants', () => {
  beforeEach(async () => {
    await service.setupGrant(EPIC, SETUP);
    m.listNumberFields.mockResolvedValue([{ id: 'customfield_20001', name: 'Pupils' }]);
  });

  it('the editor fetches every number field so the scan can list it', async () => {
    await service.getMeasures(EPIC);
    const [, ids, aliases] = m.fetchEpicTree.mock.calls.at(-1)!;
    expect(ids).toContain('customfield_20001');
    expect(aliases).toMatchObject({ customfield_20001: 'Pupils' });
  });

  it('a saved measure that sums Pupils keeps fetching it on every later read', async () => {
    db.issues = db.issues.map((i, n) => (i.labels.includes('enrolment') ? { ...i, fields: { ...i.fields, Pupils: n + 1 } } : i));
    await service.setMeasure(EPIC, 'children_enrolled', { kind: 'field', field: 'Pupils', agg: 'sum', filter: { labelsAny: ['enrolment'] }, windowOn: 'created' });
    m.fetchEpicTree.mockClear();
    await service.computeLedger(EPIC, 'community_foundation');
    const [, ids, aliases] = m.fetchEpicTree.mock.calls.at(-1)!;
    expect(ids).toContain('customfield_20001');
    expect(aliases).toMatchObject({ customfield_20001: 'Pupils' });
  });

  it('a measure that sums no extra field does not ask Jira for the field list', async () => {
    m.listNumberFields.mockClear();
    await service.computeLedger(EPIC, 'community_foundation');
    expect(m.listNumberFields).not.toHaveBeenCalled();
  });
});

describe('setMeasure and resetMeasure', () => {
  beforeEach(async () => {
    await service.setupGrant(EPIC, SETUP);
  });

  it('saves the new source on the grant, keeps id, label and unit, and the ledger follows it', async () => {
    const saved = await service.setMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS);
    const books = (await valueOf('community_foundation', 'books_distributed')).value;
    expect(saved).toMatchObject({ status: 'ok', value: books, isCustom: true, note: 'Refresh the report to update the page.' });

    const def = grantOf().metrics.sessions_delivered!;
    expect(def).toMatchObject({ id: 'sessions_delivered', label: 'Sessions delivered', unit: 'sessions', source: BOOKS_FOR_SESSIONS });
    expect(def.description).toBe(describeMeasureSource(BOOKS_FOR_SESSIONS));

    expect((await valueOf('community_foundation', 'sessions_delivered')).value).toBe(books);
    const rows = (await service.getMeasures(EPIC)).measures;
    expect(rows.find((x) => x.id === 'sessions_delivered')).toMatchObject({ isCustom: true, value: books });
    expect(rows.find((x) => x.id === 'books_distributed')!.isCustom).toBe(false);
  });

  it('validates on save and leaves the grant alone when it fails', async () => {
    const before = JSON.stringify(grantOf());
    await expect(service.setMeasure(EPIC, 'sessions_delivered', { kind: 'count', filter: { labelsAny: ['two words'] }, windowOn: 'none' })).rejects.toMatchObject({
      code: 'invalid_input',
    });
    expect(JSON.stringify(grantOf())).toBe(before);
  });

  it('saves a number field and a manual choice', async () => {
    await service.setMeasure(EPIC, 'children_enrolled', { kind: 'field', field: 'Participants', agg: 'avg', filter: { labelsAny: ['enrolment'] }, windowOn: 'created' });
    expect(grantOf().metrics.children_enrolled!.source).toMatchObject({ kind: 'field', agg: 'avg' });
    await service.setMeasure(EPIC, 'books_distributed', { kind: 'manual' });
    expect(grantOf().metrics.books_distributed!.source).toEqual({ kind: 'manual' });
    expect((await valueOf('community_foundation', 'books_distributed')).reason).toBe('noValue');
  });

  it('stores a typed-in value with who entered it, and the report line says it is not from Jira', async () => {
    const saved = await service.setMeasure(EPIC, 'books_distributed', { kind: 'manual' }, { value: '1,250', note: 'school sign-in sheets', evidenceUrl: 'https://example.org/sheet' });
    expect(saved).toMatchObject({ status: 'ok', value: 1250 });
    expect(grantOf().manual.books_distributed).toMatchObject({ value: 1250, enteredBy: 'Tendai', ownerAccountId: 'acct-me', evidenceUrl: 'https://example.org/sheet', note: 'school sign-in sheets' });
    const row = await valueOf('community_foundation', 'books_distributed');
    expect(row.evidence.note).toMatch(/^Entered by hand by Tendai on \d{4}-\d{2}-\d{2}, not counted from Jira: school sign-in sheets$/);
    expect(row.evidence.jql).toBeNull();
  });

  it('rejects a typed value that is not a number or a link that is not a web address', async () => {
    await expect(service.setMeasure(EPIC, 'books_distributed', { kind: 'manual' }, { value: 'lots' })).rejects.toMatchObject({ code: 'invalid_input' });
    await expect(service.setMeasure(EPIC, 'books_distributed', { kind: 'manual' }, { value: 5, evidenceUrl: 'javascript:alert(1)' })).rejects.toMatchObject({ code: 'invalid_input' });
    expect(grantOf().manual.books_distributed).toBeUndefined();
  });

  it('ignores a typed value when the measure is not entered by hand', async () => {
    await service.setMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS, { value: 99 });
    expect(grantOf().manual.sessions_delivered).toBeUndefined();
  });

  it('saving the library rule again stores the library definition and is not custom', async () => {
    await service.setMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS);
    const back = await service.setMeasure(EPIC, 'sessions_delivered', METRIC_LIBRARY.sessions_delivered!.source);
    expect(back.isCustom).toBe(false);
    expect(grantOf().metrics.sessions_delivered).toEqual(METRIC_LIBRARY.sessions_delivered);
  });

  it('can save a library default that has no filter (people involved)', async () => {
    const r = await service.setMeasure(EPIC, 'contributors', METRIC_LIBRARY.contributors!.source);
    expect(r.isCustom).toBe(false);
  });

  it('resetMeasure restores the library definition', async () => {
    const original = (await valueOf('community_foundation', 'sessions_delivered')).value;
    await service.setMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS);
    const r = await service.resetMeasure(EPIC, 'sessions_delivered');
    expect(r).toMatchObject({ isCustom: false, value: original });
    expect(grantOf().metrics.sessions_delivered).toEqual(METRIC_LIBRARY.sessions_delivered);
    expect(grantOf().metrics.sessions_delivered).not.toBe(METRIC_LIBRARY.sessions_delivered); // a copy
    await expect(service.resetMeasure(EPIC, 'nope')).rejects.toMatchObject({ code: 'invalid_input' });
  });

  it('a custom mapping survives re-saving the set-up', async () => {
    await service.setMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS);
    await service.setupGrant(EPIC, { ...SETUP, funderIds: ['community_foundation'] });
    expect(grantOf().metrics.sessions_delivered!.source).toEqual(BOOKS_FOR_SESSIONS);
  });

  it('the gap task text follows the custom mapping', async () => {
    await service.setMeasure(EPIC, 'reading_level_gains', { kind: 'count', filter: { labelsAny: ['reading-gain'], statusCategories: ['done'] }, windowOn: 'resolved' });
    const rows = (await service.whatsMissing(EPIC, 'community_foundation')).funders[0]!.missing;
    expect(rows.find((x) => x.metricId === 'reading_level_gains')!.suggestion).toMatch(/labeled reading-gain/);
  });

  it('reports which built reports now need a refresh', async () => {
    expect((await service.setMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS)).reportsToRefresh).toEqual([]);
    await service.buildReport(EPIC, 'community_foundation', '9');
    const r = await service.setMeasure(EPIC, 'volunteer_tutors', { kind: 'distinctAssignees', filter: { labelsAny: ['session'] }, windowOn: 'none' });
    expect(r.reportsToRefresh).toEqual(['community_foundation']);
  });
});

describe('Report CI after a measure changes', () => {
  it('flags the page as out of date until the report is refreshed, and stays valid ADF throughout', async () => {
    await service.setupGrant(EPIC, SETUP);
    const built = await service.buildReport(EPIC, 'community_foundation', '9');
    expect((await service.ciCheck(built.pageId)).status).toBe('pass');

    await service.setMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS);
    const drift = await service.ciCheck(built.pageId);
    expect(drift.status).toBe('fail');
    expect(drift.rows.find((r) => r.metricId === 'sessions_delivered')!.status).toBe('mismatch');

    const rebuilt = await service.buildReport(EPIC, 'community_foundation');
    expect(rebuilt.pageId).toBe(built.pageId);
    expect(validateAdf(db.pages.get(built.pageId)!.adf), JSON.stringify(validateAdf.errors?.slice(0, 3))).toBe(true);
    expect((await service.ciCheck(built.pageId)).status).toBe('pass');
  });

  it('keeps the evidence link of a custom measure pointed at its own Jira search', async () => {
    await service.setupGrant(EPIC, SETUP);
    await service.setMeasure(EPIC, 'sessions_delivered', BOOKS_FOR_SESSIONS);
    const built = await service.buildReport(EPIC, 'community_foundation', '9');
    const json = JSON.stringify(db.pages.get(built.pageId)!.adf);
    expect(json).toContain(encodeURIComponent('labels in ("book-drop")'));
    expect(validateAdf(db.pages.get(built.pageId)!.adf)).toBe(true);
  });

  it('a hero-path fix: mapping a missing line to the board turns it green', async () => {
    db.issues = [...db.issues, ...toIssues(SAMPLE_GAP_FILL.slice(0, 1), 300).map((i) => ({ ...i, labels: ['reading-gain'], statusCategory: 'done' as StatusCategory, resolved: NOW_JIRA }))];
    await service.setupGrant(EPIC, SETUP);
    expect((await valueOf('community_foundation', 'reading_level_gains')).status).toBe('missing');
    await service.setMeasure(EPIC, 'reading_level_gains', { kind: 'count', filter: { labelsAny: ['reading-gain'], statusCategories: ['done'] }, windowOn: 'resolved' });
    expect(await valueOf('community_foundation', 'reading_level_gains')).toMatchObject({ status: 'ok', value: 1 });
  });
});

describe('resolver entries', () => {
  const call = (functionKey: string, payload: Record<string, unknown> = {}, extension: Record<string, unknown> = { issue: { key: EPIC } }) =>
    (resolver as any)({ call: { functionKey, payload }, context: { extension } }) as Promise<any>;

  beforeEach(async () => {
    await service.setupGrant(EPIC, SETUP);
  });

  it('getMeasures reads the epic from the panel context', async () => {
    const r = await call('getMeasures');
    expect(r.ok).toBe(true);
    expect(r.measures.length).toBeGreaterThan(5);
    expect(r.scan.labels.length).toBeGreaterThan(0);
  });

  it('previewMeasure, setMeasure and resetMeasure round trip', async () => {
    const p = await call('previewMeasure', { metricId: 'sessions_delivered', source: BOOKS_FOR_SESSIONS });
    expect(p).toMatchObject({ ok: true, status: 'ok' });
    const s = await call('setMeasure', { metricId: 'sessions_delivered', source: BOOKS_FOR_SESSIONS });
    expect(s).toMatchObject({ ok: true, isCustom: true });
    const r = await call('resetMeasure', { metricId: 'sessions_delivered' });
    expect(r).toMatchObject({ ok: true, isCustom: false });
  });

  it('answers a bad request with an error body, not an exception', async () => {
    const noId = await call('setMeasure', { source: BOOKS_FOR_SESSIONS });
    expect(noId).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    const bad = await call('setMeasure', { metricId: 'sessions_delivered', source: { kind: 'count', filter: {}, windowOn: 'none' } });
    expect(bad).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(bad.error.message).toMatch(/condition/);
    const noEpic = await call('getMeasures', {}, {});
    expect(noEpic).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
  });
});
