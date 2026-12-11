import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GrantConfig } from '../src/core/contracts';
import { SAMPLE_PROGRAMME } from '../src/core/sample';
import {
  SAMPLE_PROJECT_NAME,
  SAMPLE_PROPERTY,
  canMove,
  moveJob,
  newJob,
  pickProjectKey,
  planSampleWork,
  projectKeyCandidates,
  sampleIdentity,
  toJobView,
  type ExistingSampleItem,
  type SampleJob,
} from '../src/core/sampleJob';
import { CairnError } from '../src/adapters/errors';

const TASKS = SAMPLE_PROGRAMME.tasks;
const T0 = Date.parse('2026-12-09T06:30:00.000Z');

// ---- fakes behind the adapter mocks -------------------------------------------------------------

const db = {
  kv: new Map<string, any>(),
  /** Every issue that exists in the fake Jira. */
  issues: new Map<string, { key: string; n: number | null; summary: string; status: 'new' | 'indeterminate' | 'done'; epic: boolean }>(),
  nextId: 1,
  /** When true, listSampleItems shows nothing (search index lag). */
  searchLag: false,
  projects: new Map<string, { id: string; key: string; name: string; teamManaged: boolean }>(),
};

const j = vi.hoisted(() => ({
  siteBaseUrl: vi.fn(),
  currentUser: vi.fn(),
  userDisplayName: vi.fn(),
  findFieldId: vi.fn(),
  fetchEpicTree: vi.fn(),
  createTask: vi.fn(),
  createEpic: vi.fn(),
  transitionToCategory: vi.fn(),
  ensureParticipantsField: vi.fn(),
  findEpicByLabel: vi.fn(),
  getIssueBrief: vi.fn(),
  getEpic: vi.fn(),
  canAdminister: vi.fn(),
  listCreatableProjects: vi.fn(),
  listSampleItems: vi.fn(),
  findProjectByName: vi.fn(),
  findProjectByNamePattern: vi.fn(),
  getProjectByKey: vi.fn(),
  createProject: vi.fn(),
  addFieldToProjectScreens: vi.fn(),
  enqueue: vi.fn(),
}));

vi.mock('../src/adapters/jira', () => ({
  siteBaseUrl: j.siteBaseUrl,
  currentUser: j.currentUser,
  userDisplayName: j.userDisplayName,
  findFieldId: j.findFieldId,
  fetchEpicTree: j.fetchEpicTree,
  createTask: j.createTask,
  createEpic: j.createEpic,
  transitionToCategory: j.transitionToCategory,
  ensureParticipantsField: j.ensureParticipantsField,
  findEpicByLabel: j.findEpicByLabel,
  getIssueBrief: j.getIssueBrief,
  getEpic: j.getEpic,
  canAdminister: j.canAdminister,
  listCreatableProjects: j.listCreatableProjects,
  listSampleItems: j.listSampleItems,
  findProjectByName: j.findProjectByName,
  findProjectByNamePattern: j.findProjectByNamePattern,
  getProjectByKey: j.getProjectByKey,
  createProject: j.createProject,
  addFieldToProjectScreens: j.addFieldToProjectScreens,
}));
vi.mock('../src/adapters/confluence', () => ({ listSpaces: async () => [], upsertPage: vi.fn(), getPageAdf: vi.fn() }));
vi.mock('../src/adapters/queue', () => ({ enqueueSampleJob: j.enqueue }));
vi.mock('../src/adapters/store', () => ({
  getGrant: async (k: string) => db.kv.get(`grant:${k}`) ?? null,
  saveGrant: async (g: GrantConfig) => void db.kv.set(`grant:${g.epicKey}`, structuredClone(g)),
  getReportLink: async () => null,
  saveReportLink: async () => undefined,
  getPageBinding: async () => null,
  savePageBinding: async () => undefined,
  getSettings: async () => db.kv.get('settings') ?? {},
  saveSettings: async (patch: object) => {
    const next = { ...(db.kv.get('settings') ?? {}), ...patch };
    db.kv.set('settings', next);
    return next;
  },
  getGrantsIndex: async () => db.kv.get('grants:index') ?? [],
  upsertGrantIndex: async (e: { epicKey: string; sample?: boolean }) => {
    const all: any[] = db.kv.get('grants:index') ?? [];
    const old = all.find((x) => x.epicKey === e.epicKey);
    db.kv.set('grants:index', [{ ...e, sample: e.sample ?? old?.sample ?? false }, ...all.filter((x) => x.epicKey !== e.epicKey)]);
  },
  removeFromGrantsIndex: async () => undefined,
  getCurrentSampleJobId: async () => db.kv.get('sample:current') ?? null,
  setCurrentSampleJobId: async (id: string) => void db.kv.set('sample:current', id),
  getJob: async (id: string) => structuredClone(db.kv.get(`job:${id}`) ?? null),
  saveJob: async (job: SampleJob) => void db.kv.set(`job:${job.id}`, structuredClone(job)),
}));

import * as sampleJob from '../src/sampleJob';
import { handler, MAX_RETRIES } from '../src/consumer';
import { resolver } from '../src/index';
import type { InvocationError } from '@forge/events';

const clock = { t: T0, now: () => clock.t };
const fakeClock = { now: () => clock.t };

const jobOf = (id: string): SampleJob => db.kv.get(`job:${id}`) as SampleJob;
const taskIssues = () => [...db.issues.values()].filter((i) => !i.epic);

function seedJob(over: Partial<SampleJob> = {}): SampleJob {
  const job = { ...newJob({
    id: 'job-1',
    projectKey: 'RBC',
    projectName: SAMPLE_PROJECT_NAME,
    projectCreated: true,
    usedFallback: false,
    fieldId: 'customfield_10042',
    accountId: 'acct-me',
    today: '2026-12-09',
    nowIso: new Date(T0).toISOString(),
    taskCount: TASKS.length,
  }), ...over };
  db.kv.set(`job:${job.id}`, structuredClone(job));
  db.kv.set('sample:current', job.id);
  return job;
}

beforeEach(() => {
  for (const f of Object.values(j)) f.mockReset();
  db.kv.clear();
  db.issues.clear();
  db.projects.clear();
  db.nextId = 1;
  db.searchLag = false;
  clock.t = T0;

  j.siteBaseUrl.mockResolvedValue('https://x.atlassian.net');
  j.currentUser.mockResolvedValue({ accountId: 'acct-me', displayName: 'Tendai', timeZone: 'Asia/Kolkata' });
  j.findFieldId.mockResolvedValue('customfield_10042');
  j.canAdminister.mockResolvedValue(true);
  j.ensureParticipantsField.mockResolvedValue('customfield_10042');
  j.addFieldToProjectScreens.mockResolvedValue({ ok: true, added: 2 });
  j.findEpicByLabel.mockImplementation(async () => {
    const e = [...db.issues.values()].find((i) => i.epic);
    return e ? { key: e.key, summary: e.summary } : null;
  });
  j.createEpic.mockImplementation(async (i: { summary: string }) => {
    const key = `RBC-${db.nextId++}`;
    db.issues.set(key, { key, n: null, summary: i.summary, status: 'new', epic: true });
    return { key, id: key, participantsSet: false, assigneeSet: false };
  });
  j.createTask.mockImplementation(async (i: { summary: string; properties?: Array<{ key: string; value: { n: number } }>; participants?: unknown; assigneeAccountId?: string | null }) => {
    const key = `RBC-${db.nextId++}`;
    db.issues.set(key, { key, n: i.properties?.[0]?.value.n ?? null, summary: i.summary, status: 'new', epic: false });
    return { key, id: key, participantsSet: !!i.participants, assigneeSet: !!i.assigneeAccountId };
  });
  j.transitionToCategory.mockImplementation(async (key: string, cat: 'new' | 'indeterminate' | 'done') => {
    const it = db.issues.get(key);
    if (it) it.status = cat;
    return true;
  });
  j.listSampleItems.mockImplementation(async () =>
    db.searchLag ? [] : taskIssues().map((i) => ({ key: i.key, n: i.n, summary: i.summary, statusCategory: i.status })),
  );
  j.getIssueBrief.mockImplementation(async (key: string) => (db.issues.has(key) ? { key, statusCategory: 'new' } : null));
  j.getProjectByKey.mockImplementation(async (key: string) => db.projects.get(key) ?? null);
  j.findProjectByName.mockImplementation(async (name: string) => [...db.projects.values()].find((p) => p.name === name) ?? null);
  j.findProjectByNamePattern.mockImplementation(async (_q: string, re: RegExp) => [...db.projects.values()].find((p) => re.test(p.name)) ?? null);
  j.createProject.mockImplementation(async (i: { key: string; name: string }) => {
    const p = { id: String(db.projects.size + 100), key: i.key, name: i.name, teamManaged: false };
    db.projects.set(i.key, p);
    return { id: p.id, key: p.key };
  });
  j.enqueue.mockResolvedValue('forge-job-1');
});

// ---------------------------------------------------------------------------
// Pure pieces
// ---------------------------------------------------------------------------

describe('project key picker', () => {
  it('offers RBC, RBC2, RBC3 ... and every key is a valid Jira key', () => {
    const c = projectKeyCandidates(12);
    expect(c.slice(0, 3)).toEqual(['RBC', 'RBC2', 'RBC3']);
    expect(c).toHaveLength(12);
    for (const k of c) expect(k).toMatch(/^[A-Z][A-Z0-9]{1,9}$/);
  });

  it('picks the first free key, skipping taken ones and ones that already failed', async () => {
    const taken = new Set(['RBC', 'RBC2']);
    expect(await pickProjectKey(async (k) => taken.has(k))).toBe('RBC3');
    expect(await pickProjectKey(async () => false, projectKeyCandidates(), new Set(['RBC']))).toBe('RBC2');
  });

  it('returns null when every candidate is taken', async () => {
    expect(await pickProjectKey(async () => true, projectKeyCandidates(4))).toBeNull();
  });
});

describe('job state transitions', () => {
  const base = seedJob();

  it('allows the happy path and the resume path, and nothing after done', () => {
    expect(canMove('queued', 'running')).toBe(true);
    expect(canMove('running', 'done')).toBe(true);
    expect(canMove('running', 'queued')).toBe(true); // out of time: come back
    expect(canMove('failed', 'queued')).toBe(true); // Try again
    expect(canMove('done', 'running')).toBe(false);
    expect(canMove('done', 'failed')).toBe(false);
    expect(canMove('queued', 'done')).toBe(false);
  });

  it('moveJob stamps the time, clears a stale error, and refuses illegal moves', () => {
    const failed = moveJob({ ...base, status: 'running' }, 'failed', 'T1', { error: { code: 'x', message: 'm' } });
    expect(failed).toMatchObject({ status: 'failed', updatedAt: 'T1', heartbeat: 'T1', error: { code: 'x' } });
    const again = moveJob(failed, 'queued', 'T2');
    expect(again.error).toBeUndefined();
    expect(() => moveJob({ ...base, status: 'done' }, 'running', 'T3')).toThrow(/Illegal/);
  });

  it('counts the epic in the total and hides internals from the browser', () => {
    expect(base.total).toBe(TASKS.length + 1);
    const v = toJobView(base) as unknown as Record<string, unknown>;
    expect(v).not.toHaveProperty('accountId');
    expect(v).not.toHaveProperty('made');
    expect(v).toMatchObject({ status: 'queued', created: 0, total: TASKS.length + 1, projectKey: 'RBC', warnings: [] });
  });
});

describe('planSampleWork', () => {
  const item = (n: number | null, summary: string, statusCategory: ExistingSampleItem['statusCategory'] = 'new'): ExistingSampleItem => ({ key: `K-${n ?? summary}`, n, summary, statusCategory });

  it('plans everything on an empty epic, and nothing when all exist', () => {
    expect(planSampleWork(TASKS, []).toCreate).toHaveLength(TASKS.length);
    const all = TASKS.map((t, i) => item(i, t.summary, t.statusCategory));
    expect(planSampleWork(TASKS, all)).toEqual({ toCreate: [], toMove: [], existing: TASKS.length });
  });

  it('plans only the missing ones, by identity not by summary', () => {
    const have = [0, 1, 2].map((i) => item(i, 'renamed by a person', TASKS[i]!.statusCategory));
    const plan = planSampleWork(TASKS, have);
    expect(plan.toCreate).toEqual(TASKS.map((_, i) => i).slice(3));
  });

  it('matches property-less items by exact summary, once each', () => {
    const t = TASKS[5]!;
    const plan = planSampleWork(TASKS, [item(null, t.summary, t.statusCategory), item(null, t.summary, t.statusCategory)]);
    expect(plan.toCreate).not.toContain(5);
    expect(plan.existing).toBe(1);
  });

  it('only moves items forward, never back', () => {
    const doneIdx = TASKS.findIndex((t) => t.statusCategory === 'done');
    const progIdx = TASKS.findIndex((t) => t.statusCategory === 'indeterminate');
    const plan = planSampleWork(TASKS, [item(doneIdx, TASKS[doneIdx]!.summary, 'new'), item(progIdx, TASKS[progIdx]!.summary, 'done')]);
    expect(plan.toMove).toEqual([{ key: `K-${doneIdx}`, target: 'done' }]);
  });
});

// ---------------------------------------------------------------------------
// The worker
// ---------------------------------------------------------------------------

describe('runSampleJob: a fresh run', () => {
  it('creates the epic and every task once, each with its hidden identity, then sets up three funders', async () => {
    seedJob();
    const r = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000 }, fakeClock);
    expect(r).toMatchObject({ status: 'done', more: false });
    const job = jobOf('job-1');
    expect(job).toMatchObject({ status: 'done', created: TASKS.length + 1, total: TASKS.length + 1, epicKey: 'RBC-1', step: 'Ready', warnings: [] });
    expect(j.createEpic).toHaveBeenCalledTimes(1);
    expect(j.createTask).toHaveBeenCalledTimes(TASKS.length);
    expect(taskIssues()).toHaveLength(TASKS.length);
    const ns = j.createTask.mock.calls.map((c) => c[0].properties[0]);
    expect(ns.every((p: any) => p.key === SAMPLE_PROPERTY)).toBe(true);
    expect(new Set(ns.map((p: any) => p.value.n)).size).toBe(TASKS.length);
    expect(ns[0].value.id).toBe(sampleIdentity(ns[0].value.n));
    const notNew = TASKS.filter((t) => t.statusCategory !== 'new').length;
    expect(j.transitionToCategory).toHaveBeenCalledTimes(notNew);
    const grant = db.kv.get('grant:RBC-1') as GrantConfig;
    expect(grant.funderIds).toEqual(['community_foundation', 'city_council', 'generic']);
    expect(db.kv.get('grants:index')[0]).toMatchObject({ epicKey: 'RBC-1', sample: true });
  });

  it('sets Participants only when the field exists, and warns when Jira refuses it', async () => {
    seedJob();
    j.createTask.mockImplementation(async (i: any) => {
      const key = `RBC-${db.nextId++}`;
      db.issues.set(key, { key, n: i.properties[0].value.n, summary: i.summary, status: 'new', epic: false });
      return { key, id: key, participantsSet: false, assigneeSet: true }; // the create screen refused it
    });
    await sampleJob.runSampleJob('job-1', { budgetMs: 600_000 }, fakeClock);
    const job = jobOf('job-1');
    expect(job.status).toBe('done');
    expect(job.warnings.join(' ')).toContain('Participants');
  });

  it('does nothing when the job is already done', async () => {
    seedJob();
    await sampleJob.runSampleJob('job-1', { budgetMs: 600_000 }, fakeClock);
    j.createTask.mockClear();
    const r = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000, retry: true }, fakeClock);
    expect(r.status).toBe('done');
    expect(j.createTask).not.toHaveBeenCalled();
  });

  it('a duplicate push while another invocation is live does nothing', async () => {
    seedJob({ status: 'running', heartbeat: new Date(T0 - 2000).toISOString() });
    const r = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000 }, fakeClock);
    expect(r.status).toBe('skipped');
    expect(j.createEpic).not.toHaveBeenCalled();
    expect(j.createTask).not.toHaveBeenCalled();
  });

  it('a Forge retry of a running job is NOT skipped', async () => {
    seedJob({ status: 'running', heartbeat: new Date(T0 - 2000).toISOString() });
    const r = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000, retry: true }, fakeClock);
    expect(r.status).toBe('done');
  });
});

describe('runSampleJob: idempotent and resumable', () => {
  it('stops after repeated failures, then a re-run makes only what is missing', async () => {
    seedJob();
    let calls = 0;
    const original = j.createTask.getMockImplementation()!;
    j.createTask.mockImplementation(async (i: any) => {
      calls++;
      if (calls > 20) throw new CairnError('upstream', 502, 'Jira is having a moment', 'Try again.');
      return original(i);
    });
    const first = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000 }, fakeClock);
    expect(first.status).toBe('failed');
    let job = jobOf('job-1');
    expect(job.status).toBe('failed');
    expect(job.error?.message).toContain('Stopped after repeated errors');
    expect(job.created).toBe(1 + taskIssues().length);
    const madeFirst = taskIssues().length;
    expect(madeFirst).toBe(20);

    // Jira recovers; "Try again" re-queues the same job and the worker runs again.
    j.createTask.mockImplementation(original);
    db.kv.set('job:job-1', structuredClone(moveJob(job, 'queued', new Date(clock.t).toISOString())));
    const second = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000, retry: true }, fakeClock);
    expect(second.status).toBe('done');
    job = jobOf('job-1');
    expect(job).toMatchObject({ created: TASKS.length + 1, total: TASKS.length + 1 });
    expect(job.error).toBeUndefined();
    expect(taskIssues()).toHaveLength(TASKS.length); // no duplicates
    expect(new Set(taskIssues().map((i) => i.n)).size).toBe(TASKS.length);
    expect(j.createEpic).toHaveBeenCalledTimes(1);
  });

  it('asks to be called again when the time budget runs out, and finishes on the next run', async () => {
    seedJob();
    const original = j.createTask.getMockImplementation()!;
    j.createTask.mockImplementation(async (i: any) => {
      clock.t += 5_000; // each create "takes" 5 s
      return original(i);
    });
    const first = await sampleJob.runSampleJob('job-1', { budgetMs: 60_000 }, fakeClock);
    expect(first).toMatchObject({ status: 'queued', more: true });
    const partial = jobOf('job-1');
    expect(partial.status).toBe('queued');
    expect(partial.created).toBeGreaterThan(1);
    expect(partial.created).toBeLessThan(TASKS.length + 1);

    j.createTask.mockImplementation(original);
    const second = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000, retry: true }, fakeClock);
    expect(second.status).toBe('done');
    expect(taskIssues()).toHaveLength(TASKS.length);
    expect(j.createTask).toHaveBeenCalledTimes(TASKS.length); // exactly one create per task across both runs
  });

  it("doesn't duplicate tasks Jira search can't see yet (index lag): the job's own record covers them", async () => {
    seedJob();
    const original = j.createTask.getMockImplementation()!;
    let calls = 0;
    j.createTask.mockImplementation(async (i: any) => {
      calls++;
      clock.t += 10_000;
      return original(i);
    });
    await sampleJob.runSampleJob('job-1', { budgetMs: 100_000 }, fakeClock);
    const afterFirst = taskIssues().length;
    expect(afterFirst).toBeGreaterThan(0);
    db.searchLag = true; // search shows nothing
    j.createTask.mockImplementation(original);
    await sampleJob.runSampleJob('job-1', { budgetMs: 600_000, retry: true }, fakeClock);
    expect(taskIssues()).toHaveLength(TASKS.length);
    expect(new Set(taskIssues().map((i) => i.n)).size).toBe(TASKS.length);
    expect(calls).toBe(afterFirst);
  });

  it('adopts sample items made without the identity property (older loader) instead of copying them', async () => {
    seedJob();
    const e = await j.createEpic({ summary: SAMPLE_PROGRAMME.epic.summary });
    db.issues.set('OLD-50', { key: 'OLD-50', n: null, summary: TASKS[0]!.summary, status: TASKS[0]!.statusCategory, epic: false });
    db.issues.set('OLD-51', { key: 'OLD-51', n: null, summary: TASKS[1]!.summary, status: 'new', epic: false });
    expect(e.key).toBe('RBC-1');
    await sampleJob.runSampleJob('job-1', { budgetMs: 600_000 }, fakeClock);
    const summaries = taskIssues().map((i) => i.summary);
    expect(summaries.filter((s) => s === TASKS[0]!.summary)).toHaveLength(1);
    expect(summaries.filter((s) => s === TASKS[1]!.summary)).toHaveLength(1);
    expect(j.createEpic).toHaveBeenCalledTimes(1); // the epic found by its label is reused
    expect(j.createTask).toHaveBeenCalledTimes(TASKS.length - 2);
    // an adopted item that sat behind its target status is moved forward
    if (TASKS[1]!.statusCategory !== 'new') expect(j.transitionToCategory).toHaveBeenCalledWith('OLD-51', TASKS[1]!.statusCategory);
  });

  it("when Cairn's own account is refused it fails with a code the page can act on", async () => {
    seedJob();
    j.createTask.mockRejectedValue(new CairnError('forbidden', 403, 'Jira POST /rest/api/3/issue -> 403', 'no'));
    const r = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000, mode: 'queue' }, fakeClock);
    expect(r.status).toBe('failed');
    const job = jobOf('job-1');
    expect(job.error?.code).toBe('forbidden');
    expect(job.error?.hint).toContain('Continue here');
    expect(j.createTask.mock.calls.length).toBeLessThan(15);
  });

  it('an unexpected error becomes a failed job with a plain hint, not a thrown exception', async () => {
    seedJob();
    j.listSampleItems.mockRejectedValue(new TypeError('x is undefined'));
    const r = await sampleJob.runSampleJob('job-1', { budgetMs: 600_000 }, fakeClock);
    expect(r.status).toBe('failed');
    expect(jobOf('job-1').error).toMatchObject({ code: 'internal', hint: expect.stringContaining('Try again') });
  });
});

describe('resumeSample (the browser finishes a job as the user)', () => {
  it('finishes a failed job in a slice, and leaves a live queue job alone', async () => {
    seedJob({ status: 'failed', error: { code: 'forbidden', message: 'refused' } });
    const v = await sampleJob.resumeSample('job-1', fakeClock);
    expect(v).toMatchObject({ status: 'done', created: TASKS.length + 1, mode: 'inline' });

    seedJob({ id: 'job-2', status: 'running', heartbeat: new Date(T0 - 1000).toISOString() });
    j.createTask.mockClear();
    const live = await sampleJob.resumeSample('job-2', fakeClock);
    expect(live.status).toBe('running');
    expect(j.createTask).not.toHaveBeenCalled();
  });

  it('an inline slice that runs out of time hands back a queued, inline job to be driven again', async () => {
    seedJob({ status: 'failed', error: { code: 'forbidden', message: 'refused' } });
    const original = j.createTask.getMockImplementation()!;
    j.createTask.mockImplementation(async (i: any) => {
      clock.t += 4_000;
      return original(i);
    });
    const v = await sampleJob.resumeSample('job-1', fakeClock);
    expect(v).toMatchObject({ status: 'queued', mode: 'inline' });
    expect(v.created).toBeGreaterThan(1);
  });

  it('says plainly when the job does not exist', async () => {
    await expect(sampleJob.resumeSample('nope', fakeClock)).rejects.toMatchObject({ code: 'not_found' });
    await expect(sampleJob.getSampleJob('nope')).rejects.toMatchObject({ code: 'not_found' });
  });
});

// ---------------------------------------------------------------------------
// startSample (the loadSample resolver)
// ---------------------------------------------------------------------------

describe('startSample', () => {
  const enqueue = (id: string) => j.enqueue(id);

  it('makes the sample project, writes the job, enqueues it once and returns the job id at once', async () => {
    // siteClock reads the real clock, so pin only Date; otherwise 'today' drifts with the day the suite runs.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(T0);
    const r = await sampleJob.startSample({}, fakeClock, { enqueue }).finally(() => { vi.useRealTimers(); });
    expect(r.reused).toBe(false);
    expect(r.jobId).toMatch(/[0-9a-f-]{36}/);
    expect(j.createProject).toHaveBeenCalledTimes(1);
    expect(j.createProject).toHaveBeenCalledWith(
      expect.objectContaining({ key: 'RBC', name: SAMPLE_PROJECT_NAME, leadAccountId: 'acct-me', projectTypeKey: 'software', projectTemplateKey: expect.stringContaining('kanban-classic') }),
    );
    expect(j.addFieldToProjectScreens).toHaveBeenCalledWith('RBC', 'customfield_10042');
    expect(j.enqueue).toHaveBeenCalledTimes(1);
    expect(j.enqueue).toHaveBeenCalledWith(r.jobId);
    expect(db.kv.get('sample:current')).toBe(r.jobId);
    expect(jobOf(r.jobId)).toMatchObject({ status: 'queued', projectKey: 'RBC', projectCreated: true, usedFallback: false, created: 0, total: TASKS.length + 1, accountId: 'acct-me', today: '2026-12-09' });
    expect(r.job).not.toHaveProperty('accountId');
  });

  it('uses a numbered project name when Jira still reserves the plain one (a trashed sample), instead of failing', async () => {
    const taken = new Set([SAMPLE_PROJECT_NAME]);
    const make = j.createProject.getMockImplementation()!;
    j.createProject.mockImplementation(async (i: { key: string; name: string }) => {
      if (taken.has(i.name)) throw new CairnError('bad_request', 400, 'Jira POST /rest/api/3/project -> 400: projectName: A project with that name already exists.', 'x');
      return make(i);
    });
    const r = await sampleJob.startSample({}, fakeClock, { enqueue });
    expect(r.reused).toBe(false);
    expect(jobOf(r.jobId)).toMatchObject({ projectKey: 'RBC', projectName: 'Reading Buddies (Cairn sample 2)' });
    expect(j.createProject.mock.calls.map((c) => c[0].key)).toEqual(['RBC', 'RBC']); // the key was not burned on a name clash
  });

  it('a second click returns the same job without a second project or a second push', async () => {
    const a = await sampleJob.startSample({}, fakeClock, { enqueue });
    const b = await sampleJob.startSample({}, fakeClock, { enqueue });
    expect(b).toMatchObject({ jobId: a.jobId, reused: true });
    expect(j.createProject).toHaveBeenCalledTimes(1);
    expect(j.enqueue).toHaveBeenCalledTimes(1);
  });

  it('queues a lost job again once it has been silent too long', async () => {
    const a = await sampleJob.startSample({}, fakeClock, { enqueue });
    clock.t += sampleJob.STALE_MS + 1000;
    const b = await sampleJob.startSample({}, fakeClock, { enqueue });
    expect(b).toMatchObject({ jobId: a.jobId, reused: true });
    expect(j.enqueue).toHaveBeenCalledTimes(2);
  });

  it('Try again after a failure resumes the SAME job (same project, tasks kept)', async () => {
    const a = await sampleJob.startSample({}, fakeClock, { enqueue });
    db.kv.set(`job:${a.jobId}`, moveJob(moveJob(jobOf(a.jobId), 'running', 'T'), 'failed', 'T', { error: { code: 'upstream', message: 'x' }, created: 12 }));
    const b = await sampleJob.startSample({}, fakeClock, { enqueue });
    expect(b).toMatchObject({ jobId: a.jobId, reused: true, job: { status: 'queued', created: 12 } });
    expect(j.createProject).toHaveBeenCalledTimes(1);
    expect(j.enqueue).toHaveBeenCalledTimes(2);
  });

  it('a finished sample is reused while its epic exists, and rebuilt after it is deleted', async () => {
    const a = await sampleJob.startSample({}, fakeClock, { enqueue });
    db.kv.set(`job:${a.jobId}`, { ...jobOf(a.jobId), status: 'done', epicKey: 'RBC-1' });
    db.issues.set('RBC-1', { key: 'RBC-1', n: null, summary: 'e', status: 'new', epic: true });
    expect((await sampleJob.startSample({}, fakeClock, { enqueue })).reused).toBe(true);
    db.issues.clear();
    const c = await sampleJob.startSample({}, fakeClock, { enqueue });
    expect(c.reused).toBe(false);
    expect(c.jobId).not.toBe(a.jobId);
    expect(j.createProject).toHaveBeenCalledTimes(1); // the project from the first run is found by name and reused
  });

  it('marks the job failed (and says so) when Forge refuses the push', async () => {
    j.enqueue.mockRejectedValue(new Error('queue down'));
    await expect(sampleJob.startSample({}, fakeClock, { enqueue })).rejects.toThrow('queue down');
    const id = db.kv.get('sample:current');
    expect(jobOf(id)).toMatchObject({ status: 'failed', error: { hint: expect.stringContaining('Try again') } });
  });
});

describe('sample project provisioning', () => {
  const prov = (fallback?: string) => sampleJob.provisionSampleProject({ accountId: 'acct-me', fallbackProjectKey: fallback });

  it('reuses a project that already has the sample name', async () => {
    db.projects.set('RBC7', { id: '1', key: 'RBC7', name: SAMPLE_PROJECT_NAME, teamManaged: false });
    const p = await prov();
    expect(p).toMatchObject({ projectKey: 'RBC7', projectCreated: false, usedFallback: false });
    expect(j.createProject).not.toHaveBeenCalled();
  });

  it('takes the next key when RBC is already used, including keys it cannot see', async () => {
    db.projects.set('RBC', { id: '1', key: 'RBC', name: 'Something else', teamManaged: false });
    // RBC2 is invisible to us (404 on lookup) but taken: Jira refuses it on create
    j.createProject.mockImplementationOnce(async () => {
      throw new CairnError('bad_request', 400, 'Jira POST /rest/api/3/project -> 400: projectKey: Project \'Hidden\' uses this project key.', 'x');
    });
    const p = await prov();
    expect(p.projectKey).toBe('RBC3');
    expect(j.createProject.mock.calls.map((c) => c[0].key)).toEqual(['RBC2', 'RBC3']);
  });

  it('tries the next template when the first is not available on this site', async () => {
    j.createProject.mockImplementationOnce(async () => {
      throw new CairnError('bad_request', 400, 'Jira POST /rest/api/3/project -> 400: projectTemplateKey: invalid', 'x');
    });
    const p = await prov();
    expect(p.projectCreated).toBe(true);
    expect(j.createProject.mock.calls.map((c) => c[0].projectTemplateKey)).toEqual([
      expect.stringContaining('kanban-classic'),
      expect.stringContaining('gh-simplified-basic'),
    ]);
  });

  it('falls back to the current project, with a plain warning, when project creation is forbidden', async () => {
    j.createProject.mockRejectedValue(new CairnError('forbidden', 403, 'Jira POST /rest/api/3/project -> 403', 'no'));
    j.getProjectByKey.mockImplementation(async (k: string) => (k === 'READ' ? { id: '9', key: 'READ', name: 'Reading Club', teamManaged: false } : null));
    const p = await prov('READ');
    expect(p).toMatchObject({ projectKey: 'READ', projectName: 'Reading Club', projectCreated: false, usedFallback: true });
    expect(p.warnings[0]).toContain("You aren't a Jira admin");
    expect(p.warnings[0]).toContain('READ');
    expect(p.warnings[0]).toContain('Delete that epic');
  });

  it('with no project to fall back on, forbidden becomes a clear error with a way forward', async () => {
    j.createProject.mockRejectedValue(new CairnError('forbidden', 403, 'Jira POST /rest/api/3/project -> 403', 'no'));
    await expect(prov()).rejects.toMatchObject({ code: 'forbidden', hint: expect.stringContaining('Jira admin') });
  });

  it('startSample puts the sample in the fallback project and carries the warning on the job', async () => {
    j.createProject.mockRejectedValue(new CairnError('forbidden', 403, 'nope', 'no'));
    const r = await sampleJob.startSample({ fallbackProjectKey: 'READ' }, fakeClock, { enqueue: j.enqueue });
    expect(jobOf(r.jobId)).toMatchObject({ projectKey: 'READ', usedFallback: true, projectCreated: false });
    expect(jobOf(r.jobId).warnings[0]).toContain("You aren't a Jira admin");
  });

  it('warns plainly when Participants cannot be put on the screens', async () => {
    j.addFieldToProjectScreens.mockResolvedValue({ ok: false, added: 0, reason: 'team-managed' });
    expect((await prov()).warnings.join(' ')).toContain('team-managed');
    db.projects.clear();
    j.addFieldToProjectScreens.mockResolvedValue({ ok: false, added: 0, reason: 'forbidden' });
    expect((await prov()).warnings.join(' ')).toContain('needs a Jira admin');
  });

  it('warns when the Participants field itself cannot be created, and skips the screens', async () => {
    j.ensureParticipantsField.mockResolvedValue(null);
    const p = await prov();
    expect(p.fieldId).toBeNull();
    expect(p.warnings.join(' ')).toContain('Participants');
    expect(j.addFieldToProjectScreens).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// The queue consumer
// ---------------------------------------------------------------------------

describe('queue consumer', () => {
  it('runs the job from the event body and returns nothing when it is finished', async () => {
    seedJob();
    expect(await handler({ body: { jobId: 'job-1' } })).toBeUndefined();
    expect(jobOf('job-1').status).toBe('done');
  });

  it('ignores an event with no job id', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(await handler({ body: {} })).toBeUndefined();
    expect(await handler({})).toBeUndefined();
    spy.mockRestore();
  });

  it('asks Forge to call it again when there is more to do', async () => {
    seedJob();
    const run = vi.spyOn(sampleJob, 'runSampleJob').mockResolvedValue({ status: 'queued', more: true, job: null });
    const r = await handler({ body: { jobId: 'job-1' } });
    // InvocationError's constructor returns a plain { _retry, retryOptions } object.
    expect(r).toMatchObject({ _retry: true, retryOptions: { retryAfter: 5, retryReason: 'FUNCTION_RETRY_REQUEST' } });
    run.mockRestore();
  });

  it('gives up with a failed job after too many retries instead of looping forever', async () => {
    seedJob({ status: 'queued' });
    const run = vi.spyOn(sampleJob, 'runSampleJob').mockResolvedValue({ status: 'queued', more: true, job: null });
    const r = await handler({ body: { jobId: 'job-1' }, retryContext: { retryCount: MAX_RETRIES } });
    expect(r).toBeUndefined();
    expect(jobOf('job-1')).toMatchObject({ status: 'failed', error: { hint: expect.stringContaining('Try again') } });
    run.mockRestore();
  });

  it('retries with a growing delay when something unexpected escapes', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    seedJob();
    const run = vi.spyOn(sampleJob, 'runSampleJob').mockRejectedValue(new Error('kvs down'));
    const r = await handler({ body: { jobId: 'job-1' }, retryContext: { retryCount: 2 } });
    expect((r as InvocationError).retryOptions.retryAfter).toBe(15);
    run.mockRestore();
    spy.mockRestore();
  });
});

// ---------------------------------------------------------------------------
// The resolver functions the pages call
// ---------------------------------------------------------------------------

describe('resolver: loadSample / getJob / resumeJob / getHome', () => {
  const call = (functionKey: string, payload: unknown = {}, extension: unknown = {}) =>
    (resolver as any)({ call: { functionKey, payload }, context: { extension } }) as Promise<any>;

  it('loadSample returns a job id at once and enqueues; the queue push is the only slow thing it hands off', async () => {
    const r = await call('loadSample', {}, { issue: { key: 'READ-3' } });
    expect(r).toMatchObject({ ok: true, reused: false, job: { status: 'queued', total: TASKS.length + 1 } });
    expect(r.jobId).toBe(r.job.id);
    expect(j.enqueue).toHaveBeenCalledWith(r.jobId);
    expect(r).not.toHaveProperty('epicKey');
  });

  it('loadSample uses the project the panel is in as the fallback, and the home page project choice too', async () => {
    j.createProject.mockRejectedValue(new CairnError('forbidden', 403, 'no', 'no'));
    const a = await call('loadSample', {}, { issue: { key: 'READ-3' } });
    expect(jobOf(a.jobId)).toMatchObject({ projectKey: 'READ', usedFallback: true });
    db.kv.clear();
    const b = await call('loadSample', { projectKey: 'club' }, {});
    expect(jobOf(b.jobId)).toMatchObject({ projectKey: 'CLUB', usedFallback: true });
  });

  it('on the home page with no project to fall back on, a non-admin gets a clear FORBIDDEN error', async () => {
    j.createProject.mockRejectedValue(new CairnError('forbidden', 403, 'no', 'no'));
    const r = await call('loadSample', {}, {});
    expect(r).toMatchObject({ ok: false, error: { code: 'FORBIDDEN', hint: expect.stringContaining('Jira admin') } });
  });

  it('getJob polls the stored record, and refuses a missing id', async () => {
    const started = await call('loadSample', {}, {});
    expect(await call('getJob', { jobId: started.jobId })).toMatchObject({ ok: true, job: { id: started.jobId, status: 'queued' } });
    expect(await call('getJob', {})).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } });
    expect(await call('getJob', { jobId: 'nope' })).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('resumeJob finishes a failed job from the browser', async () => {
    seedJob({ status: 'failed', error: { code: 'forbidden', message: 'x' } });
    expect(await call('resumeJob', { jobId: 'job-1' })).toMatchObject({ ok: true, job: { status: 'done', created: TASKS.length + 1 } });
  });

  it('getHome works from the global page (no issue in context)', async () => {
    const r = await call('getHome', {}, { type: 'jira:globalPage' });
    expect(r).toMatchObject({ ok: true, grants: [], sampleJob: null, canCreateProject: true });
  });
});
