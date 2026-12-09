/**
 * Sample-programme loader: the pure parts (no Forge imports, no clock, no network).
 *
 *  - the job record that lives in KVS under `job:<id>` and how it moves between states,
 *  - the project-key picker for the dedicated sample project,
 *  - the resume planner: given what already exists in Jira, what is left to create or move.
 */
import type { StatusCategory } from './contracts';
import type { SampleTask } from './sample';

// ---------------------------------------------------------------------------
// Names
// ---------------------------------------------------------------------------

export const SAMPLE_PROJECT_NAME = 'Reading Buddies (Cairn sample)';
export const SAMPLE_PROJECT_BASE_KEY = 'RBC';
/** Issue property written on every sample task: { n: <index into SAMPLE_PROGRAMME.tasks> }. Not visible in the Jira UI. */
export const SAMPLE_PROPERTY = 'cairn.sample';
/** The identity in words, for logs and descriptions: cairn-sample-<n>. */
export const sampleIdentity = (n: number): string => `cairn-sample-${n}`;

// ---------------------------------------------------------------------------
// Job record
// ---------------------------------------------------------------------------

export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface JobError {
  code: string;
  message: string;
  hint?: string;
}

export interface SampleJob {
  id: string;
  status: JobStatus;
  /** Work items that exist so far: the epic plus the tasks. */
  created: number;
  /** Epic plus every sample task. */
  total: number;
  epicKey: string | null;
  projectKey: string;
  warnings: string[];
  error?: JobError;

  // ---- bookkeeping (not part of the contract the UI depends on) ----
  projectName: string;
  /** True when this run made the project; false when it reused one or fell back to an existing project. */
  projectCreated: boolean;
  /** True when the dedicated project could not be made and the sample went into an existing project. */
  usedFallback: boolean;
  fieldId: string | null;
  accountId: string;
  /** Site-local "YYYY-MM-DD" when the job was requested (the consumer runs as the app, which has its own clock/zone). */
  today: string;
  /** What the loader is doing right now, in words. */
  step: string;
  /** 'queue' = the async consumer does the work; 'inline' = the browser is driving slices as the user. */
  mode: 'queue' | 'inline';
  createdAt: string;
  updatedAt: string;
  heartbeat: string;
  attempts: number;
  /** Task index -> issue key for tasks this job created. Covers the short gap before Jira search shows a new issue. */
  made: Record<string, string>;
}

export const ACTIVE: readonly JobStatus[] = ['queued', 'running'];
export const isActive = (s: JobStatus): boolean => ACTIVE.includes(s);

/** Legal moves. `failed -> queued` is the resume path; `done` is final. */
const NEXT: Record<JobStatus, readonly JobStatus[]> = {
  queued: ['running', 'failed', 'queued'],
  running: ['running', 'done', 'failed', 'queued'],
  failed: ['queued', 'running'],
  done: [],
};

export function canMove(from: JobStatus, to: JobStatus): boolean {
  return NEXT[from].includes(to);
}

export function moveJob(job: SampleJob, to: JobStatus, nowIso: string, patch: Partial<SampleJob> = {}): SampleJob {
  if (!canMove(job.status, to)) {
    throw new Error(`Illegal job move ${job.status} -> ${to}`);
  }
  const next: SampleJob = { ...job, ...patch, status: to, updatedAt: nowIso, heartbeat: nowIso };
  if (to !== 'failed') delete next.error;
  return next;
}

export function newJob(o: {
  id: string;
  projectKey: string;
  projectName: string;
  projectCreated: boolean;
  usedFallback: boolean;
  fieldId: string | null;
  accountId: string;
  today: string;
  nowIso: string;
  taskCount: number;
  warnings?: string[];
}): SampleJob {
  return {
    id: o.id,
    status: 'queued',
    created: 0,
    total: o.taskCount + 1,
    epicKey: null,
    projectKey: o.projectKey,
    warnings: o.warnings ?? [],
    projectName: o.projectName,
    projectCreated: o.projectCreated,
    usedFallback: o.usedFallback,
    fieldId: o.fieldId,
    accountId: o.accountId,
    today: o.today,
    step: 'Waiting to start',
    mode: 'queue',
    createdAt: o.nowIso,
    updatedAt: o.nowIso,
    heartbeat: o.nowIso,
    attempts: 0,
    made: {},
  };
}

/** What the browser is allowed to see: no account ids, no internals. */
export interface JobView {
  id: string;
  status: JobStatus;
  created: number;
  total: number;
  epicKey: string | null;
  projectKey: string;
  projectName: string;
  usedFallback: boolean;
  warnings: string[];
  error?: JobError;
  step: string;
  mode: 'queue' | 'inline';
}

export function toJobView(j: SampleJob): JobView {
  return {
    id: j.id,
    status: j.status,
    created: j.created,
    total: j.total,
    epicKey: j.epicKey,
    projectKey: j.projectKey,
    projectName: j.projectName,
    usedFallback: j.usedFallback,
    warnings: j.warnings,
    ...(j.error ? { error: j.error } : {}),
    step: j.step,
    mode: j.mode,
  };
}

/** Add warnings without repeating one already there. */
export function mergeWarnings(into: string[], more: string[]): string[] {
  const out = [...into];
  for (const w of more) if (w && !out.includes(w)) out.push(w);
  return out;
}

// ---------------------------------------------------------------------------
// Project templates, in the order we try them
// ---------------------------------------------------------------------------

export interface ProjectTemplate {
  projectTypeKey: 'software' | 'business';
  projectTemplateKey: string;
  label: string;
}

/**
 * Company-managed templates with Epic and Task: classic Kanban first (every Jira Software site has it),
 * then the basic software project, then a business project for sites without Jira Software.
 */
export const SAMPLE_PROJECT_TEMPLATES: readonly ProjectTemplate[] = [
  { projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-kanban-classic', label: 'Kanban (classic)' },
  { projectTypeKey: 'software', projectTemplateKey: 'com.pyxis.greenhopper.jira:gh-simplified-basic', label: 'Basic software' },
  { projectTypeKey: 'business', projectTemplateKey: 'com.atlassian.jira-core-project-templates:jira-core-simplified-project-management', label: 'Project management' },
];

// ---------------------------------------------------------------------------
// Project key picker
// ---------------------------------------------------------------------------

/** RBC, RBC2, RBC3 ... Jira keys: uppercase letter then uppercase letters/digits, at most 10 characters. */
export function projectKeyCandidates(count = 12, base = SAMPLE_PROJECT_BASE_KEY): string[] {
  const out: string[] = [];
  for (let i = 1; i <= count; i++) out.push(i === 1 ? base : `${base}${i}`);
  return out;
}

/** First candidate `isTaken` says is free; null when every candidate is taken. */
export async function pickProjectKey(
  isTaken: (key: string) => Promise<boolean>,
  candidates: string[] = projectKeyCandidates(),
  skip: ReadonlySet<string> = new Set(),
): Promise<string | null> {
  for (const key of candidates) {
    if (skip.has(key)) continue;
    if (!(await isTaken(key))) return key;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Resume planner
// ---------------------------------------------------------------------------

/** One sample task as it exists in Jira right now. `n` comes from the `cairn.sample` issue property (null if absent). */
export interface ExistingSampleItem {
  key: string;
  n: number | null;
  summary: string;
  statusCategory: StatusCategory;
}

const RANK: Record<StatusCategory, number> = { new: 0, indeterminate: 1, done: 2 };

export interface SamplePlan {
  /** Indexes into the task list that do not exist yet. */
  toCreate: number[];
  /** Tasks that exist but sit behind their target status category. */
  toMove: Array<{ key: string; target: StatusCategory }>;
  /** How many of the tasks already exist. */
  existing: number;
}

/**
 * Match what's in Jira to the spec by identity (`n`), falling back to an exact summary for items that
 * were made without the property. Never plans a second copy of something that exists.
 */
export function planSampleWork(tasks: SampleTask[], items: ExistingSampleItem[]): SamplePlan {
  const byN = new Map<number, ExistingSampleItem>();
  const unnumbered: ExistingSampleItem[] = [];
  for (const it of items) {
    if (it.n !== null && Number.isInteger(it.n) && it.n >= 0 && it.n < tasks.length) {
      if (!byN.has(it.n)) byN.set(it.n, it);
    } else {
      unnumbered.push(it);
    }
  }
  const bySummary = new Map<string, ExistingSampleItem[]>();
  for (const it of unnumbered) bySummary.set(it.summary, [...(bySummary.get(it.summary) ?? []), it]);

  const toCreate: number[] = [];
  const toMove: SamplePlan['toMove'] = [];
  tasks.forEach((t, i) => {
    let found = byN.get(i);
    if (!found) {
      const pool = bySummary.get(t.summary);
      if (pool && pool.length > 0) found = pool.shift();
    }
    if (!found) {
      toCreate.push(i);
      return;
    }
    // Only ever move forward: someone may have progressed a sample task on their own.
    if (RANK[found.statusCategory] < RANK[t.statusCategory]) {
      toMove.push({ key: found.key, target: t.statusCategory });
    }
  });
  return { toCreate, toMove, existing: tasks.length - toCreate.length };
}
