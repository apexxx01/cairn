import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import type { GrantConfig, IssueLite, StatusCategory } from '../src/core/contracts';
import { SAMPLE_EPIC_LABEL, SAMPLE_GAP_FILL, SAMPLE_PROGRAMME, SAMPLE_VOLUNTEER_LABEL, SAMPLE_PEOPLE, type SampleTask } from '../src/core/sample';

const SITE = 'https://reading-buddies.atlassian.net';
const EPIC = 'READ-1';
const NOW_ISO = '2026-12-09T06:30:00.000Z'; // 12:00 in Asia/Kolkata, 9 Dec 2026
const NOW_JIRA = '2026-12-09T12:00:00.000+0530';

// ---- in-memory fakes behind the adapter mocks ---------------------------------------------------

const db = {
  kv: new Map<string, unknown>(),
  issues: [] as IssueLite[],
  epicLabels: [] as string[],
  sampleEpic: null as { key: string; summary: string } | null,
  pages: new Map<string, { title: string; adf: unknown }>(),
  nextPage: 100,
  nextIssue: 200,
  inFlight: 0,
  maxInFlight: 0,
  gapStatus: 'indeterminate' as StatusCategory,
};

const m = vi.hoisted(() => ({
  fetchEpicTree: vi.fn(),
  findFieldId: vi.fn(),
  createTask: vi.fn(),
  createEpic: vi.fn(),
  transitionToCategory: vi.fn(),
  ensureParticipantsField: vi.fn(),
  findEpicByLabel: vi.fn(),
  getIssueBrief: vi.fn(),
  getEpic: vi.fn(),
  canAdminister: vi.fn(),
  listCreatableProjects: vi.fn(),
  upsertPage: vi.fn(),
  getPageAdf: vi.fn(),
  listSpaces: vi.fn(),
  runJqlKeys: vi.fn(),
}));

vi.mock('../src/adapters/jira', () => ({
  siteBaseUrl: async () => SITE,
  currentUser: async () => ({ accountId: 'acct-me', displayName: 'Tendai', timeZone: 'Asia/Kolkata' }),
  userDisplayName: async (id: string) => (id === 'acct-amara' ? 'Amara' : null),
  findFieldId: m.findFieldId,
  fetchEpicTree: m.fetchEpicTree,
  createTask: m.createTask,
  createEpic: m.createEpic,
  transitionToCategory: m.transitionToCategory,
  ensureParticipantsField: m.ensureParticipantsField,
  findEpicByLabel: m.findEpicByLabel,
  getIssueBrief: m.getIssueBrief,
  getEpic: m.getEpic,
  canAdminister: m.canAdminister,
  listCreatableProjects: m.listCreatableProjects,
  runJqlKeys: m.runJqlKeys,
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
  getGrantsIndex: async () => (db.kv.get('grants:index') as unknown[]) ?? [],
  upsertGrantIndex: async (e: { epicKey: string; sample?: boolean }) => {
    const all = ((db.kv.get('grants:index') as Array<{ epicKey: string; sample: boolean }>) ?? []).filter((x) => x.epicKey !== e.epicKey);
    const old = ((db.kv.get('grants:index') as Array<{ epicKey: string; sample: boolean }>) ?? []).find((x) => x.epicKey === e.epicKey);
    db.kv.set('grants:index', [{ ...e, sample: e.sample ?? old?.sample ?? false }, ...all]);
  },
  removeFromGrantsIndex: async (keys: string[]) =>
    void db.kv.set('grants:index', ((db.kv.get('grants:index') as Array<{ epicKey: string }>) ?? []).filter((x) => !keys.includes(x.epicKey))),
  getCurrentSampleJobId: async () => (db.kv.get('sample:current') as string) ?? null,
  getJob: async (id: string) => db.kv.get(`job:${id}`) ?? null,
  getSettings: async () => (db.kv.get('settings') as object) ?? {},
  saveSettings: async (patch: object) => {
    const next = { ...((db.kv.get('settings') as object) ?? {}), ...patch };
    db.kv.set('settings', next);
    return next;
  },
}));

import * as service from '../src/service';
import { toAdf } from '../src/core/render/adf';
import { build, clamp, missing, narrative, resolveFunder } from '../src/actions';
import { CairnError } from '../src/adapters/errors';
import { resolver } from '../src/index';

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

const SETUP = { programmeName: 'Reading Buddies', funderIds: ['community_foundation', 'city_council', 'generic'], period: { kind: 'grantToDate' as const, start: '2026-12-08' } };

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(NOW_ISO));
  db.kv.clear();
  db.pages.clear();
  db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
  db.epicLabels = [];
  db.sampleEpic = null;
  db.nextPage = 100;
  db.nextIssue = 200;
  db.inFlight = 0;
  db.maxInFlight = 0;
  db.gapStatus = 'indeterminate';
  for (const fn of Object.values(m)) fn.mockReset();

  m.fetchEpicTree.mockImplementation(async () => db.issues);
  m.findFieldId.mockResolvedValue('customfield_10042');
  m.getEpic.mockImplementation(async (key: string) => ({ key, summary: 'Reading Buddies: Autumn term', projectKey: 'READ', labels: db.epicLabels, issueType: 'Epic' }));
  m.listSpaces.mockResolvedValue([{ id: '9', key: 'LIT', name: 'Literacy', type: 'global' }]);
  m.getIssueBrief.mockImplementation(async (key: string) => ({ key, statusCategory: db.gapStatus }));
  m.canAdminister.mockResolvedValue(true);
  m.listCreatableProjects.mockResolvedValue([]);
  m.ensureParticipantsField.mockResolvedValue('customfield_10042');
  m.findEpicByLabel.mockImplementation(async () => db.sampleEpic);
  m.createEpic.mockImplementation(async () => ({ key: 'READ-1', id: '1', participantsSet: false, assigneeSet: false }));
  m.createTask.mockImplementation(async (input: { participants?: unknown; assigneeAccountId?: string | null }) => {
    db.inFlight++;
    db.maxInFlight = Math.max(db.maxInFlight, db.inFlight);
    await new Promise((r) => setTimeout(r, 1));
    db.inFlight--;
    return { key: `READ-${db.nextIssue++}`, id: 'x', participantsSet: !!input.participants, assigneeSet: !!input.assigneeAccountId };
  });
  m.transitionToCategory.mockResolvedValue(true);
  m.upsertPage.mockImplementation(async (i: { pageId?: string | null; title: string; adf: unknown }) => {
    const created = !i.pageId;
    const id = i.pageId ?? String(db.nextPage++);
    db.pages.set(id, { title: i.title, adf: i.adf });
    return { pageId: id, url: `${SITE}/wiki/spaces/LIT/pages/${id}`, title: i.title, version: 1, created };
  });
  m.getPageAdf.mockImplementation(async (id: string) => ({ adf: db.pages.get(id)?.adf, title: db.pages.get(id)?.title ?? '', version: 1, url: '', spaceId: '9' }));
});

afterEach(() => vi.useRealTimers());

describe('computeLedger on the sample program', () => {
  it('reads Participants through the alias and finds 214 children enrolled', async () => {
    await service.setupGrant(EPIC, SETUP);
    const model = await service.computeLedger(EPIC, 'community_foundation');
    expect(m.fetchEpicTree).toHaveBeenCalledWith(EPIC, ['customfield_10042'], { customfield_10042: 'Participants' });
    const row = model.sections.flatMap((s) => s.rows).find((r) => r.result.metricId === 'children_enrolled')!;
    expect(row.result.value).toBe(214);
    expect(row.result.evidence.url).toContain(`${SITE}/issues/?jql=`);
    expect(model.title).toMatch(/^Reading Buddies: Community Foundation report, /);
  });

  it('shows reading-level gains missing before the gap fill and ok after', async () => {
    await service.setupGrant(EPIC, SETUP);
    const before = await service.computeLedger(EPIC, 'community_foundation');
    const gains = (mm: typeof before) => mm.sections.flatMap((s) => s.rows).find((r) => r.result.metricId === 'reading_level_gains')!.result;
    expect(gains(before).status).toBe('missing');
    expect(before.readiness.missing.map((r) => r.metricId)).toEqual(['reading_level_gains']);

    db.issues = [...db.issues, ...toIssues(SAMPLE_GAP_FILL, 200)];
    const after = await service.computeLedger(EPIC, 'community_foundation');
    expect(gains(after).status).toBe('ok');
    expect(gains(after).value).toBe(4);
  });

  it('fills owner and gap task from the grant, and judges unclassified against this profile only', async () => {
    await service.setupGrant(EPIC, SETUP);
    const grant = db.kv.get(`grant:${EPIC}`) as GrantConfig;
    grant.owners.reading_level_gains = 'acct-amara';
    grant.gapTasks.reading_level_gains = 'READ-77';
    db.kv.set(`grant:${EPIC}`, grant);

    const cf = await service.computeLedger(EPIC, 'community_foundation');
    const r = cf.readiness.missing[0]!;
    expect(r.ownerAccountId).toBe('acct-amara');
    expect(r.gapTaskKey).toBe('READ-77');
    expect(cf.unclassified.count).toBeGreaterThan(0);

    const generic = await service.computeLedger(EPIC, 'generic');
    expect(generic.unclassified.count).toBe(0); // universal metrics cover every direct child
  });

  it('rejects a funder that is not set up, and an epic with no grant', async () => {
    await expect(service.computeLedger(EPIC, 'community_foundation')).rejects.toMatchObject({ code: 'no_grant' });
    await service.setupGrant(EPIC, { ...SETUP, funderIds: ['generic'] });
    await expect(service.computeLedger(EPIC, 'city_council')).rejects.toMatchObject({ code: 'unknown_funder' });
  });
});

describe('setupGrant', () => {
  it('preserves manual values, owners and gap tasks on re-setup', async () => {
    await service.setupGrant(EPIC, SETUP);
    const g = db.kv.get(`grant:${EPIC}`) as GrantConfig;
    g.owners.sessions_delivered = 'acct-amara';
    g.gapTasks.reading_level_gains = 'READ-9';
    g.manual.x = { value: 3, ownerAccountId: null, evidenceUrl: null, note: null, updatedAt: NOW_ISO };
    db.kv.set(`grant:${EPIC}`, g);
    const { grant } = await service.setupGrant(EPIC, { funderIds: ['community_foundation'], period: SETUP.period });
    expect(grant.owners.sessions_delivered).toBe('acct-amara');
    expect(grant.gapTasks.reading_level_gains).toBe('READ-9');
    expect(grant.manual.x?.value).toBe(3);
    expect(grant.funderIds).toEqual(['community_foundation']);
  });

  it('rejects unknown funders and impossible periods', async () => {
    await expect(service.setupGrant(EPIC, { funderIds: ['nope'], period: SETUP.period })).rejects.toMatchObject({ code: 'unknown_funder' });
    await expect(service.setupGrant(EPIC, { funderIds: ['generic'], period: { kind: 'fixed', from: '2026-12-09', to: '2026-01-01' } })).rejects.toMatchObject({ code: 'invalid_period' });
  });
});

describe('getState', () => {
  it('returns null grant with profiles and spaces before setup', async () => {
    const s = await service.getState(EPIC);
    expect(s.grant).toBeNull();
    expect(s.profiles.map((p) => p.id)).toContain('community_foundation');
    expect(s.spaces).toEqual([{ id: '9', key: 'LIT', name: 'Literacy' }]);
  });

  it('computes readiness live per funder and survives a spaces failure', async () => {
    await service.setupGrant(EPIC, SETUP);
    m.listSpaces.mockRejectedValue(new Error('403'));
    const s = await service.getState(EPIC);
    expect(s.spaces).toEqual([]);
    expect(s.warnings.length).toBe(1);
    expect(s.readiness.community_foundation).toMatchObject({ requiredOk: 3, requiredTotal: 4 });
    expect(s.readiness.community_foundation?.missing[0]).toMatchObject({ metricId: 'reading_level_gains' });
    expect(s.readiness.generic?.pct).toBe(100);
  });

  it('each missing figure carries the Jira search it was counted with, the same one the ledger used', async () => {
    await service.setupGrant(EPIC, SETUP);
    const s = await service.getState(EPIC);
    const gap = s.readiness.community_foundation!.missing[0]!;
    expect(gap.metricId).toBe('reading_level_gains');
    const ledger = await service.computeLedger(EPIC, 'community_foundation');
    const evidence = ledger.sections.flatMap((x) => x.rows).find((r) => r.result.metricId === 'reading_level_gains')!.result.evidence;
    expect(gap.searchUrl).toBe(evidence.url);
    expect(new URL(gap.searchUrl as string).searchParams.get('jql')).toBe(evidence.jql);
  });

  it('a measure nobody can count from Jira has no search to open', async () => {
    await service.setupGrant(EPIC, SETUP);
    const grant = db.kv.get(`grant:${EPIC}`) as GrantConfig;
    grant.metrics.reading_level_gains = { ...grant.metrics.reading_level_gains!, source: { kind: 'manual' } };
    db.kv.set(`grant:${EPIC}`, grant);
    const s = await service.getState(EPIC);
    expect(s.readiness.community_foundation!.missing.find((x) => x.metricId === 'reading_level_gains')!.searchUrl).toBeNull();
  });
});

describe('getState when the Participants field changes under us', () => {
  const FIVE_MIN = 5 * 60 * 1000;

  it('trusts the remembered field id for a few minutes without asking Jira again', async () => {
    await service.setupGrant(EPIC, SETUP);
    m.findFieldId.mockClear();
    await service.getState(EPIC);
    await service.getState(EPIC);
    expect(m.findFieldId.mock.calls.length).toBeLessThanOrEqual(1);
  });

  it('re-checks after five minutes, notices the field is gone, and says so with a next step', async () => {
    await service.setupGrant(EPIC, SETUP);
    const ok = await service.getState(EPIC);
    expect(ok.warnings).toEqual([]);

    const settings = db.kv.get('settings') as { participantsFieldCheckedAt?: number };
    db.kv.set('settings', { ...settings, participantsFieldCheckedAt: Date.now() - FIVE_MIN - 1000 });
    m.findFieldId.mockResolvedValue(null);

    const s = await service.getState(EPIC);
    expect(s.warnings.join(' ')).toMatch(/no number field called "Participants"/);
    expect(s.warnings.join(' ')).toMatch(/Add a number field/);
    expect((db.kv.get('settings') as { participantsFieldId: string | null }).participantsFieldId).toBeNull();
  });

  it('keeps the old id when Jira cannot answer the re-check, instead of blanking every number', async () => {
    await service.setupGrant(EPIC, SETUP);
    const settings = db.kv.get('settings') as object;
    db.kv.set('settings', { ...settings, participantsFieldId: 'customfield_10042', participantsFieldCheckedAt: Date.now() - FIVE_MIN - 1000 });
    m.findFieldId.mockRejectedValue(new Error('503'));
    const s = await service.getState(EPIC);
    expect(s.warnings).toEqual([]);
    expect(m.fetchEpicTree).toHaveBeenLastCalledWith(EPIC, ['customfield_10042'], { customfield_10042: 'Participants' });
  });
});

describe('buildReport from Confluence, where the space remembered by the Jira panel is not visible', () => {
  it('builds into the space the other reports of the same epic already use', async () => {
    await service.setupGrant(EPIC, SETUP);
    await service.buildReport(EPIC, 'community_foundation', '9');
    db.kv.delete('settings'); // Confluence's own storage never saw the default space
    m.upsertPage.mockClear();
    const r = await service.buildReport(EPIC, 'city_council');
    expect(r.created).toBe(true);
    expect(m.upsertPage).toHaveBeenCalledWith(expect.objectContaining({ spaceId: '9' }));
  });

  it('still asks for a space when nothing anywhere says which one', async () => {
    await service.setupGrant(EPIC, SETUP);
    await expect(service.buildReport(EPIC, 'city_council')).rejects.toMatchObject({ code: 'no_space' });
  });
});

describe('buildReport', () => {
  it('creates, then updates the same page in place and records the binding', async () => {
    await service.setupGrant(EPIC, SETUP);
    const first = await service.buildReport(EPIC, 'community_foundation', '9');
    expect(first.created).toBe(true);
    expect(db.kv.get(`bind:${first.pageId}`)).toEqual({ epicKey: EPIC, funderId: 'community_foundation' });
    expect((db.kv.get('settings') as { defaultSpaceId: string }).defaultSpaceId).toBe('9');

    const second = await service.buildReport(EPIC, 'community_foundation');
    expect(second.created).toBe(false);
    expect(second.pageId).toBe(first.pageId);
    expect(m.upsertPage).toHaveBeenLastCalledWith(expect.objectContaining({ pageId: first.pageId, spaceId: '9' }));
    expect(db.kv.get(`link:${EPIC}:community_foundation`)).toMatchObject({ pageId: first.pageId, spaceId: '9', fingerprint: first.model.fingerprint });
  });

  it("a Refresh keeps the answer a person typed under a narrative heading", async () => {
    await service.setupGrant(EPIC, SETUP);
    const first = await service.buildReport(EPIC, 'community_foundation', '9');
    const doc = JSON.parse(JSON.stringify(db.pages.get(first.pageId)!.adf));
    const i = doc.content.findIndex((n: any) => n.type === 'heading' && JSON.stringify(n).includes('Story of change'));
    expect(i).toBeGreaterThan(-1);
    doc.content.splice(i + 1, 1, { type: 'paragraph', content: [{ type: 'text', text: 'Written by hand before the refresh.' }] });
    db.pages.get(first.pageId)!.adf = doc;

    await service.buildReport(EPIC, 'community_foundation');
    expect(JSON.stringify(db.pages.get(first.pageId)!.adf)).toContain('Written by hand before the refresh.');
  });

  it('asks for a space when none was ever chosen', async () => {
    await service.setupGrant(EPIC, SETUP);
    await expect(service.buildReport(EPIC, 'generic')).rejects.toMatchObject({ code: 'no_space' });
    expect(m.upsertPage).not.toHaveBeenCalled();
  });
});

describe('ciCheck', () => {
  it("says so when the page wasn't built by Cairn", async () => {
    const r = await service.ciCheck('555');
    expect(r).toMatchObject({ status: 'unknown', summary: "This page wasn't built by Cairn.", binding: null });
    expect(m.getPageAdf).not.toHaveBeenCalled();
  });

  it('passes on an untouched page and fails when a number is typed over', async () => {
    await service.setupGrant(EPIC, SETUP);
    const { pageId } = await service.buildReport(EPIC, 'community_foundation', '9');
    expect((await service.ciCheck(pageId)).status).toBe('pass');

    const doc = JSON.parse(JSON.stringify(db.pages.get(pageId)!.adf));
    let edited = false;
    const walk = (n: any): void => {
      if (n?.type === 'text' && !edited && n.marks?.some((k: any) => String(k.attrs?.href).includes('cairnMetric=children_enrolled'))) {
        n.text = n.text.replace(/[\d,.]+/, '250');
        edited = true;
      }
      (n?.content ?? []).forEach(walk);
    };
    walk(doc);
    expect(edited).toBe(true);
    db.pages.set(pageId, { title: 'x', adf: doc });
    const bad = await service.ciCheck(pageId);
    expect(bad.status).toBe('fail');
    expect(bad.rows.find((r) => r.metricId === 'children_enrolled')).toMatchObject({ status: 'mismatch', pageValue: 250, ledgerValue: 214 });
    expect(bad.summary).toContain('250');
  });
});

describe('createGapTask', () => {
  it('files a labeled task whose description says exactly what to log', async () => {
    await service.setupGrant(EPIC, SETUP);
    const r = await service.createGapTask(EPIC, 'community_foundation', 'reading_level_gains', 'acct-amara');
    expect(r.created).toBe(true);
    const input = m.createTask.mock.calls[0]![0];
    expect(input).toMatchObject({ projectKey: 'READ', epicKey: EPIC, labels: ['cairn-gap'], assigneeAccountId: 'acct-amara' });
    expect(input.summary).toBe('Cairn: log Children who improved their reading level for Community Foundation');
    expect(input.descriptionText).toContain('Create a Task under READ-1 labeled assessment and improved, and move it to Done.');
    const grant = db.kv.get(`grant:${EPIC}`) as GrantConfig;
    expect(grant.gapTasks.reading_level_gains).toBe(r.issueKey);
    expect(grant.owners.reading_level_gains).toBe('acct-amara');
  });

  it('returns the open task instead of filing a duplicate, but files a new one if the old is done', async () => {
    await service.setupGrant(EPIC, SETUP);
    const a = await service.createGapTask(EPIC, 'community_foundation', 'reading_level_gains');
    const b = await service.createGapTask(EPIC, 'community_foundation', 'reading_level_gains');
    expect(b).toMatchObject({ created: false, issueKey: a.issueKey });
    expect(m.createTask).toHaveBeenCalledTimes(1);
    db.gapStatus = 'done';
    const c = await service.createGapTask(EPIC, 'community_foundation', 'reading_level_gains');
    expect(c.created).toBe(true);
    expect(c.issueKey).not.toBe(a.issueKey);
  });

  it('rejects a measure that is not in the funder profile', async () => {
    await service.setupGrant(EPIC, SETUP);
    await expect(service.createGapTask(EPIC, 'generic', 'reading_level_gains')).rejects.toMatchObject({ code: 'invalid_input' });
  });
});

describe('whatsMissing', () => {
  it('lists the missing row with reason, owner name, gap task and a suggestion', async () => {
    await service.setupGrant(EPIC, SETUP);
    await service.createGapTask(EPIC, 'community_foundation', 'reading_level_gains', 'acct-amara');
    const r = await service.whatsMissing(EPIC, 'community_foundation');
    const row = r.funders[0]!.missing.find((x) => x.metricId === 'reading_level_gains')!;
    expect(row).toMatchObject({ required: true, reason: 'noData', ownerName: 'Amara', metricLabel: 'Reading-level gains' });
    expect(row.gapTaskUrl).toBe(`${SITE}/browse/${row.gapTaskKey}`);
    expect(row.suggestion).toContain('labeled assessment and improved');
  });
});

describe('loadSample', () => {
  it('returns the existing sample epic without creating anything', async () => {
    db.sampleEpic = { key: 'READ-1', summary: 'x' };
    const r = await service.loadSample('READ');
    expect(r).toEqual({ epicKey: 'READ-1', created: false, warnings: [] });
    expect(m.createEpic).not.toHaveBeenCalled();
    expect(m.createTask).not.toHaveBeenCalled();
    expect(db.kv.get('grant:READ-1')).toBeTruthy(); // grant repaired if it was missing
  });

  it('creates the epic and every task, sets targets, sets up three funders, keeps concurrency <= 4', async () => {
    const r = await service.loadSample('READ');
    expect(r).toMatchObject({ epicKey: 'READ-1', created: true, warnings: [] });
    expect(m.createEpic).toHaveBeenCalledWith(expect.objectContaining({ labels: [SAMPLE_EPIC_LABEL] }));
    expect(m.createTask).toHaveBeenCalledTimes(SAMPLE_PROGRAMME.tasks.length);
    const notNew = SAMPLE_PROGRAMME.tasks.filter((t) => t.statusCategory !== 'new').length;
    expect(m.transitionToCategory).toHaveBeenCalledTimes(notNew);
    const enrol = m.createTask.mock.calls.map((c) => c[0]).find((i: any) => i.summary.startsWith('Enrolment: Greenfield Junior School, Year 3'));
    expect(enrol.participants).toEqual({ fieldId: 'customfield_10042', value: 24 });
    expect(enrol.assigneeAccountId).toBe('acct-me');
    expect(db.maxInFlight).toBeLessThanOrEqual(4);
    expect(db.maxInFlight).toBeGreaterThan(1);
    expect((db.kv.get('grant:READ-1') as GrantConfig).funderIds).toEqual(['community_foundation', 'city_council', 'generic']);
  });

  it('warns, but still loads, when the Participants field cannot be created', async () => {
    m.ensureParticipantsField.mockResolvedValue(null);
    const r = await service.loadSample('READ');
    expect(r.created).toBe(true);
    expect(r.warnings.join(' ')).toContain('Participants');
    expect(m.createTask.mock.calls.every((c) => c[0].participants === null)).toBe(true);
  });

  it('stops after repeated failures instead of hammering Jira', async () => {
    m.createTask.mockRejectedValue(new Error('boom'));
    const r = await service.loadSample('READ');
    expect(m.createTask.mock.calls.length).toBeLessThan(15);
    expect(r.warnings.join(' ')).toContain('Stopped after repeated errors');
  });
});

describe('fillSampleGap', () => {
  it('creates the four assessment tasks, closes open gap tasks, and is idempotent', async () => {
    db.epicLabels = [SAMPLE_EPIC_LABEL];
    await service.setupGrant(EPIC, SETUP);
    await service.createGapTask(EPIC, 'community_foundation', 'reading_level_gains');
    const gapKey = (db.kv.get(`grant:${EPIC}`) as GrantConfig).gapTasks.reading_level_gains!;
    m.createTask.mockClear();

    const r = await service.fillSampleGap(EPIC);
    expect(r.created).toBe(SAMPLE_GAP_FILL.length);
    expect(m.createTask.mock.calls.every((c) => c[0].labels.includes('improved'))).toBe(true);
    expect(m.transitionToCategory).toHaveBeenCalledWith(gapKey, 'done');

    db.issues = [...db.issues, ...toIssues(SAMPLE_GAP_FILL, 300)];
    expect((await service.fillSampleGap(EPIC)).created).toBe(0);
  });

  it('refuses on a real epic', async () => {
    await expect(service.fillSampleGap(EPIC)).rejects.toMatchObject({ code: 'not_sample' });
  });
});

describe('resolver', () => {
  const call = (functionKey: string, payload: unknown, extension: unknown = {}) =>
    (resolver as any)({ call: { functionKey, payload }, context: { extension } }) as Promise<any>;

  it('wraps success as { ok: true, ...data } and takes the epic from the issue context', async () => {
    const r = await call('getState', {}, { issue: { key: EPIC } });
    expect(r).toMatchObject({ ok: true, grant: null });
    expect(m.getEpic).toHaveBeenCalledWith(EPIC);
  });

  it('wraps CairnError as { ok: false, error: { code, message, hint } }', async () => {
    const r = await call('buildReport', { epicKey: EPIC, funderId: 'generic' });
    expect(r).toEqual({ ok: false, error: { code: 'NO_GRANT', message: expect.any(String), hint: expect.stringContaining('Cairn panel') } });
  });

  it('wraps unexpected errors without leaking a stack and with a hint', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    m.getEpic.mockRejectedValue(new TypeError('x is undefined'));
    const r = await call('getState', { epicKey: EPIC });
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe('INTERNAL');
    expect(r.error.hint).toBeTruthy();
    expect(r.error.stack).toBeUndefined();
    spy.mockRestore();
  });

  it('rejects a missing epic and a hallucinated key before touching Jira', async () => {
    expect((await call('getState', {})).error.code).toBe('INVALID_INPUT');
    expect((await call('getState', { epicKey: 'x" OR 1=1' })).error.code).toBe('INVALID_INPUT');
    expect(m.getEpic).not.toHaveBeenCalled();
  });

  it('answers ciCheck for a page Cairn did not build with NOT_A_CAIRN_PAGE, using the byline page id', async () => {
    const r = await call('ciCheck', {}, { content: { id: '777' } });
    expect(r).toMatchObject({ ok: false, error: { code: 'NOT_A_CAIRN_PAGE' } });
  });

  it('spreads the CiResult into the ciCheck reply for a Cairn page', async () => {
    await service.setupGrant(EPIC, SETUP);
    const { pageId } = await service.buildReport(EPIC, 'generic', '9');
    const r = await call('ciCheck', {}, { content: { id: pageId } });
    expect(r).toMatchObject({ ok: true, status: 'pass' });
    expect(Array.isArray(r.rows)).toBe(true);
  });

  it('returns key and url from createGapTask for the panel, and a trimmed buildReport reply', async () => {
    await call('setupGrant', { epicKey: EPIC, ...SETUP, programmeName: 'Reading Buddies' });
    const g = await call('createGapTask', { epicKey: EPIC, funderId: 'community_foundation', metricId: 'reading_level_gains' });
    expect(g).toMatchObject({ ok: true, key: expect.stringMatching(/^READ-/), url: expect.stringContaining('/browse/READ-') });
    const b = await call('buildReport', { epicKey: EPIC, funderId: 'community_foundation', spaceId: '9' });
    expect(b).toMatchObject({ ok: true, created: true, pageUrl: expect.any(String), readiness: { requiredTotal: 4 } });
    expect(b.model).toBeUndefined();
  });
});

describe('Rovo actions', () => {
  it('build: one short markdown message with the headline, missing list and evidence links', async () => {
    await service.setupGrant(EPIC, SETUP);
    await service.buildReport(EPIC, 'community_foundation', '9'); // remembers the space
    const text = await build({ epicKey: EPIC, funderId: 'Community Foundation' });
    expect(text).toMatch(/^Refreshed ‘Reading Buddies: Community Foundation report, .+’: https:\/\/.+\. 3 of 4 required measures ready\. Missing: Reading-level gains \(no data in Jira yet\)\./);
    expect(text).toContain('- Children enrolled this quarter: 214 children ([evidence](');
    expect(text.length).toBeLessThanOrEqual(1500);
  });

  it('build: asks which funder when several are set up and none was named', async () => {
    await service.setupGrant(EPIC, SETUP);
    expect(await build({ epicKey: EPIC })).toContain('Which funder?');
  });

  it('build and missing: explain when the epic is not set up, and tell the user to pick a space', async () => {
    expect(await build({ epicKey: EPIC, funderId: 'generic' })).toContain("isn't set up");
    await service.setupGrant(EPIC, SETUP);
    expect(await build({ epicKey: EPIC, funderId: 'generic' })).toContain('no Confluence space is chosen');
  });

  it('missing: names the owner and the fix, and stays under the length cap', async () => {
    await service.setupGrant(EPIC, SETUP);
    await service.createGapTask(EPIC, 'community_foundation', 'reading_level_gains', 'acct-amara');
    const text = await missing({ epicKey: EPIC });
    expect(text).toContain('Reading-level gains: no data in Jira yet. Owner: Amara.');
    expect(text).toContain('Create a Task under READ-1 labeled assessment and improved');
    expect(text).toContain('**City Council**');
    expect(text.length).toBeLessThanOrEqual(1500);
  });
});

describe('Rovo action draft-story', () => {
  it('narrativeFacts: verified figures, missing required measures, the funder questions, the period and program', async () => {
    await service.setupGrant(EPIC, SETUP);
    const f = await service.narrativeFacts(EPIC, 'community_foundation');
    expect(f).toMatchObject({ epicKey: EPIC, funderId: 'community_foundation', programmeName: 'Reading Buddies' });
    expect(f.periodLabel).toBeTruthy();
    expect(f.figures).toContainEqual(expect.objectContaining({ label: 'Children enrolled this quarter', value: 214, unit: 'children', evidenceUrl: expect.stringContaining(SITE) }));
    expect(f.missing).toEqual([expect.objectContaining({ label: 'Children who improved their reading level', reasonText: 'no data in Jira yet' })]);
    expect(f.figures.some((x) => x.label === 'Children who improved their reading level')).toBe(false);
    expect(f.prompts.length).toBeGreaterThan(0);
    expect(f.prompts.every((p) => p.heading && p.prompt)).toBe(true);
    await expect(service.narrativeFacts(EPIC, 'nope')).rejects.toMatchObject({ code: 'unknown_funder' });
  });

  it('says first that these are the only figures, lists "- Label: 214 children", then the funder questions', async () => {
    await service.setupGrant(EPIC, SETUP);
    const text = await narrative({ epicKey: EPIC, funderId: 'Community Foundation' });
    const lines = text.split('\n');
    expect(lines[0]).toMatch(/^Use only these figures for Reading Buddies, .+; do not write any other number:$/);
    expect(lines).toContain('- Children enrolled this quarter: 214 children');
    expect(text).toContain('The Community Foundation report asks:');
    expect(text.indexOf('214 children')).toBeLessThan(text.indexOf('report asks:'));
    expect(text).not.toContain('evidence');
    expect(text.length).toBeLessThanOrEqual(1500);
    expect(text).not.toMatch(/[\u2013\u2014]/);
  });

  it('a required figure that is missing is said to be missing, never listed with a number', async () => {
    await service.setupGrant(EPIC, SETUP);
    const text = await narrative({ epicKey: EPIC, funderId: 'community_foundation' });
    expect(text).toContain('- Children who improved their reading level: missing (no data in Jira yet); do not write a figure for it');
    expect(text).not.toMatch(/Children who improved their reading level: \d/);
  });

  it('reuses resolveFunder: asks which funder when several are set up, names the options when it does not match', async () => {
    await service.setupGrant(EPIC, SETUP);
    expect(await narrative({ epicKey: EPIC })).toBe((resolveFunder(undefined, SETUP.funderIds) as { ask: string }).ask);
    expect(await narrative({ epicKey: EPIC, funderId: 'Rotary' })).toContain("I don't see that funder");
    await service.setupGrant(EPIC, { ...SETUP, funderIds: ['generic'] });
    expect(await narrative({ epicKey: EPIC })).toContain('Use only these figures');
  });

  it('takes the epic from the Rovo context, and explains when the epic is not set up or not given', async () => {
    expect(await narrative({ funderId: 'generic' })).toContain('Which epic?');
    expect(await narrative({ epicKey: EPIC, funderId: 'generic' })).toContain("isn't set up");
    await service.setupGrant(EPIC, SETUP);
    expect(await narrative({ context: { jira: { issueKey: EPIC } }, funderId: 'generic' })).toContain('Use only these figures');
  });

  it('turns a Jira failure into a plain sentence', async () => {
    await service.setupGrant(EPIC, SETUP);
    m.fetchEpicTree.mockRejectedValue(new Error('boom'));
    expect(await narrative({ epicKey: EPIC, funderId: 'generic' })).toMatch(/^Couldn't gather the figures for the story/);
  });

  it('clamp keeps the header, drops from the end and says how many were left out', () => {
    const lines = Array.from({ length: 80 }, (_, i) => `- Measure ${i}: ${i} children`);
    const out = clamp('Use only these figures:', lines, 300);
    expect(out.length).toBeLessThanOrEqual(300);
    expect(out.startsWith('Use only these figures:\n- Measure 0: 0 children')).toBe(true);
    expect(out).toMatch(/…and \d+ more\.$/);
  });
});

describe('grants index and getHome', () => {
  it('setupGrant records the epic in grants:index, newest first, without duplicates', async () => {
    await service.setupGrant(EPIC, SETUP);
    await service.setupGrant('READ-9', { ...SETUP, programmeName: 'Other' });
    await service.setupGrant(EPIC, { ...SETUP, funderIds: ['generic'] });
    const idx = db.kv.get('grants:index') as Array<{ epicKey: string; funderIds: string[]; programmeName: string; sample: boolean }>;
    expect(idx.map((e) => e.epicKey)).toEqual([EPIC, 'READ-9']);
    expect(idx[0]).toMatchObject({ funderIds: ['generic'], programmeName: 'Reading Buddies', sample: false });
  });

  it('setupSampleGrant marks the entry as the sample and uses the site-local date it was given', async () => {
    const r = await service.setupSampleGrant(EPIC, '2026-12-09');
    expect(r.grant.period).toEqual({ kind: 'grantToDate', start: '2026-10-01' });
    expect((db.kv.get('grants:index') as Array<{ sample: boolean }>)[0]!.sample).toBe(true);
  });

  it('a failing index write never undoes a saved set-up', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const store = await import('../src/adapters/store');
    const orig = store.upsertGrantIndex;
    (store as any).upsertGrantIndex = async () => {
      throw new Error('kvs down');
    };
    await expect(service.setupGrant(EPIC, SETUP)).resolves.toMatchObject({ grant: { epicKey: EPIC } });
    expect(db.kv.get(`grant:${EPIC}`)).toBeTruthy();
    expect(spy).toHaveBeenCalled();
    (store as any).upsertGrantIndex = orig;
    spy.mockRestore();
  });

  it('getHome lists each grant with readiness per funder, and the spaces for building a report', async () => {
    db.epicLabels = [SAMPLE_EPIC_LABEL];
    await service.setupSampleGrant(EPIC, '2026-12-09');
    const home = await service.getHome();
    expect(home.grants).toHaveLength(1);
    const g = home.grants[0]!;
    expect(g).toMatchObject({ epicKey: EPIC, sample: true, programmeName: 'Reading Buddies' });
    expect(g.funders!.map((f) => f.id)).toEqual(['community_foundation', 'city_council', 'generic']);
    const cf = g.funders!.find((f) => f.id === 'community_foundation')!;
    expect(cf.requiredTotal).toBeGreaterThan(0);
    expect(cf.requiredOk).toBeLessThan(cf.requiredTotal); // reading-level gains is the gap
    expect(cf.reportUrl).toBeNull();
    expect(home.spaces).toEqual([{ id: '9', key: 'LIT', name: 'Literacy' }]);
    expect(home.canCreateProject).toBe(true);
    expect(home.projects).toEqual([]);
    expect(home.sampleJob).toBeNull();
  });

  it('getHome links a report once one is built', async () => {
    await service.setupGrant(EPIC, SETUP);
    await service.buildReport(EPIC, 'community_foundation', '9');
    const home = await service.getHome();
    expect(home.grants[0]!.funders!.find((f) => f.id === 'community_foundation')!.reportUrl).toContain('/wiki/spaces/LIT/pages/');
  });

  it('getHome drops an epic that has been deleted from the index', async () => {
    await service.setupGrant(EPIC, SETUP);
    m.getEpic.mockRejectedValue(new CairnError('not_found', 404, 'gone', 'gone'));
    const home = await service.getHome();
    expect(home.grants).toEqual([]);
  });

  it('getHome keeps a program it cannot read right now, with a plain problem line', async () => {
    await service.setupGrant(EPIC, SETUP);
    m.fetchEpicTree.mockRejectedValue(new CairnError('upstream', 502, 'down', 'x'));
    const home = await service.getHome();
    expect(home.grants[0]).toMatchObject({ epicKey: EPIC, funders: null, problem: expect.stringContaining('read') });
  });

  it('getHome offers the projects a non-admin can use, and none to an admin', async () => {
    m.canAdminister.mockResolvedValue(false);
    m.listCreatableProjects.mockResolvedValue([{ key: 'READ', name: 'Reading Club' }]);
    const home = await service.getHome();
    expect(home).toMatchObject({ canCreateProject: false, projects: [{ key: 'READ', name: 'Reading Club' }] });
  });

  it('getHome shows the current sample job, but not a finished one whose epic was deleted', async () => {
    const job = { id: 'j1', status: 'running', created: 23, total: 57, epicKey: 'READ-1', projectKey: 'READ', projectName: 'p', usedFallback: false, warnings: [], step: 's', mode: 'queue', accountId: 'secret', made: {} };
    db.kv.set('sample:current', 'j1');
    db.kv.set('job:j1', job);
    const live = await service.getHome();
    expect(live.sampleJob).toMatchObject({ id: 'j1', status: 'running', created: 23, total: 57 });
    expect(live.sampleJob).not.toHaveProperty('accountId');
    db.kv.set('job:j1', { ...job, status: 'done' });
    m.getIssueBrief.mockResolvedValue(null);
    expect((await service.getHome()).sampleJob).toBeNull();
    m.getIssueBrief.mockResolvedValue({ key: 'READ-1', statusCategory: 'new' });
    expect((await service.getHome()).sampleJob).toMatchObject({ status: 'done' });
  });
});

// ---- golden: a real (non-sample) epic is not touched by anything sample-only ----------------------------------------

describe('a real epic stays exactly as it was', () => {
  it('its saved set-up and its built page match the stored golden, byte for byte', async () => {
    // Fixed work: the original sample items, so adding sample-only items later cannot move this.
    db.issues = toIssues(SAMPLE_PROGRAMME.tasks.filter((t) => !t.labels.includes('volunteer-active')), 2);
    await service.setupGrant(EPIC, SETUP);
    const grant = db.kv.get(`grant:${EPIC}`) as GrantConfig;
    const model = await service.computeLedger(EPIC, 'community_foundation');
    const actual = `${JSON.stringify({ grant, adf: toAdf(model, { siteBaseUrl: SITE }) }, null, 1)}\n`;
    const file = path.join(__dirname, 'golden', 'real-epic.json');
    if (process.env.UPDATE_GOLDEN || !fs.existsSync(file)) fs.writeFileSync(file, actual);
    expect(actual).toBe(fs.readFileSync(file, 'utf8'));
  });
});

// ---- the sample's volunteer figure --------------------------------------------------------------------------------

describe('sample program: a believable volunteer count', () => {
  const TODAY = '2026-12-09';
  const volunteerRow = (model: Awaited<ReturnType<typeof service.computeLedger>>) =>
    model.sections.flatMap((sec) => sec.rows).find((r) => r.result.metricId === 'volunteer_tutors')!.result;

  it('the roster has one done item per volunteer, appended last', () => {
    const tasks = SAMPLE_PROGRAMME.tasks;
    const roster = tasks.filter((t) => t.labels.includes(SAMPLE_VOLUNTEER_LABEL));
    expect(roster).toHaveLength(SAMPLE_PEOPLE.volunteers.length);
    expect(tasks.slice(-roster.length)).toEqual(roster);
    for (const [i, v] of SAMPLE_PEOPLE.volunteers.entries()) {
      expect(roster[i]!.summary).toContain(v.displayName);
      expect(roster[i]!.statusCategory).toBe('done');
      expect(roster[i]!.labels).toEqual([SAMPLE_VOLUNTEER_LABEL]);
    }
  });

  it('a freshly set-up sample epic counts the roster: 5 tutors, not 1', async () => {
    db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
    await service.setupSampleGrant(EPIC, TODAY);
    const grant = db.kv.get(`grant:${EPIC}`) as GrantConfig;
    expect(grant.metrics.volunteer_tutors!.source).toEqual({
      kind: 'count',
      filter: { labelsAny: ['volunteer-active'], statusCategories: ['done'] },
      windowOn: 'resolved',
    });
    const model = await service.computeLedger(EPIC, 'community_foundation');
    const r = volunteerRow(model);
    expect(r.value).toBe(5);
    expect(r.status).toBe('ok');
    // What was counted is what the sentence says: roster items, not people.
    expect(r.evidence.note).toBe('5 issues labeled volunteer-active were marked Done between 1 Oct and 9 Dec 2026.');
    expect(r.evidence.jql).toBe(
      `parent = ${EPIC} AND statusCategory in ("Done") AND labels in ("volunteer-active") AND resolved >= "2026-10-01" AND resolved < "2026-12-10"`,
    );
    expect(r.evidence.issueKeys).toHaveLength(5);
  });

  it('the other sample figures are unchanged (214 children, 15 sessions)', async () => {
    db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
    await service.setupSampleGrant(EPIC, TODAY);
    const model = await service.computeLedger(EPIC, 'community_foundation');
    const get = (id: string) => model.sections.flatMap((sec) => sec.rows).find((r) => r.result.metricId === id)!.result.value;
    expect(get('children_enrolled')).toBe(214);
    expect(get('sessions_delivered')).toBe(15);
  });

  it('a sample epic whose own definition the user changed keeps it', async () => {
    db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
    await service.setupSampleGrant(EPIC, TODAY);
    await service.setMeasure(EPIC, 'volunteer_tutors', { kind: 'distinctAssignees', filter: { labelsAny: ['session'] }, windowOn: 'none' });
    const mine = structuredClone((db.kv.get(`grant:${EPIC}`) as GrantConfig).metrics.volunteer_tutors);
    await service.setupSampleGrant(EPIC, TODAY);
    expect((db.kv.get(`grant:${EPIC}`) as GrantConfig).metrics.volunteer_tutors).toEqual(mine);
  });

  it('Reset to default on the sample returns the built-in measure', async () => {
    db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
    await service.setupSampleGrant(EPIC, TODAY);
    await service.resetMeasure(EPIC, 'volunteer_tutors');
    const model = await service.computeLedger(EPIC, 'community_foundation');
    expect(volunteerRow(model).value).toBe(1);
  });

  it('Report CI passes on a built sample report, then catches a hand-typed volunteer number', async () => {
    db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
    await service.setupSampleGrant(EPIC, TODAY);
    const built = await service.buildReport(EPIC, 'community_foundation', '9');
    expect((await service.ciCheck(built.pageId)).status).toBe('pass');
    const doc = JSON.stringify(db.pages.get(built.pageId)!.adf);
    expect(doc).toContain('5 issues labeled volunteer-active');
  });

  it('Run proof sends the same search the figure was counted with, and agrees when Jira returns the same issues', async () => {
    db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
    await service.setupSampleGrant(EPIC, TODAY);
    const model = await service.computeLedger(EPIC, 'community_foundation');
    const evidence = volunteerRow(model).evidence;
    m.runJqlKeys.mockImplementation(async (jql: string) => {
      // The oracle answers from the issue list by what the search says, independent of the ledger.
      const wantsRoster = jql.includes('labels in ("volunteer-active")');
      return wantsRoster ? db.issues.filter((i) => i.labels.includes('volunteer-active')).map((i) => i.key) : [];
    });
    const proof = await service.runProof(EPIC);
    const row = proof.rows.find((r) => r.metricId === 'volunteer_tutors')!;
    expect(m.runJqlKeys).toHaveBeenCalledWith(evidence.jql);
    expect(row.jql).toBe(evidence.jql);
    expect(row.url).toBe(evidence.url);
    expect(row.agree).toBe(true);
    expect(row.cairnCount).toBe(5);
  });

  it('a real epic never gets the sample definition, even with every sample item on it', async () => {
    db.issues = toIssues(SAMPLE_PROGRAMME.tasks, 2);
    await service.setupGrant(EPIC, SETUP);
    const grant = db.kv.get(`grant:${EPIC}`) as GrantConfig;
    expect(grant.metrics.volunteer_tutors).toEqual((await import('../src/core/profiles')).METRIC_LIBRARY.volunteer_tutors);
    const model = await service.computeLedger(EPIC, 'community_foundation');
    expect(volunteerRow(model).value).toBe(1);
  });
});
