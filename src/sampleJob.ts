/**
 * The async sample-programme loader.
 *
 *   resolver loadSample  -> startSample(): makes (or reuses) the sample project as the USER, writes
 *                           job:<id> to KVS, enqueues it, returns the job id straight away.
 *   queue consumer       -> runSampleJob(): runs as the APP, creates the epic and every task, writes progress.
 *   resolver getJob      -> getSampleJob(): polled by the page every 1.5 s.
 *   resolver resumeJob   -> resumeSample(): finishes a stuck job from the browser, as the user, in short slices.
 *
 * Idempotent and resumable: every task carries a hidden `cairn.sample` issue property ({ n }), the job keeps
 * its own n -> key map, and a re-run plans only what is missing. It never makes a second copy of a task.
 */
import { randomUUID } from 'node:crypto';
import { CairnError, isCairnError, assertProjectKey } from './adapters/errors';
import {
  addFieldToProjectScreens,
  createEpic,
  createProject,
  createTask,
  ensureParticipantsField,
  findEpicByLabel,
  findProjectByNamePattern,
  getIssueBrief,
  getProjectByKey,
  listSampleItems,
  transitionToCategory,
} from './adapters/jira';
import { enqueueSampleJob } from './adapters/queue';
import { getCurrentSampleJobId, getJob, saveJob, saveSettings, setCurrentSampleJobId } from './adapters/store';
import { PARTICIPANTS_FIELD } from './core/profiles';
import { SAMPLE_EPIC_LABEL, SAMPLE_PROGRAMME, type SampleTask } from './core/sample';
import {
  SAMPLE_PROJECT_NAME,
  SAMPLE_PROJECT_TEMPLATES,
  SAMPLE_PROPERTY,
  isActive,
  mergeWarnings,
  moveJob,
  newJob,
  pickProjectKey,
  planSampleWork,
  projectKeyCandidates,
  sampleIdentity,
  toJobView,
  type ExistingSampleItem,
  type JobError,
  type JobView,
  type SampleJob,
} from './core/sampleJob';
import { pool, setupSampleGrant, siteClock } from './service';

const CONCURRENCY = 3;
const SAMPLE_NAME_RE = /^Reading Buddies \(Cairn sample( \d+)?\)$/i;
const MAX_CONSECUTIVE_FAILURES = 5;
/** A running job whose heartbeat is this fresh belongs to a live invocation: a duplicate push does nothing. */
export const DUPLICATE_WINDOW_MS = 20_000;
/** An active job silent for this long is presumed lost and is queued again. */
export const STALE_MS = 10 * 60_000;
/** Time the browser-driven (inline) slice may run: a resolver call dies at 25 s. */
export const INLINE_BUDGET_MS = 18_000;
/** Time the queue consumer may run before it asks Forge to call it again (function limit is 900 s). */
export const CONSUMER_BUDGET_MS = 600_000;

export interface Clock {
  now: () => number;
}
const realClock: Clock = { now: () => Date.now() };
const iso = (c: Clock): string => new Date(c.now()).toISOString();

export function toJobError(e: unknown): JobError {
  if (isCairnError(e)) return { code: String(e.code), message: e.message, hint: e.hint };
  return {
    code: 'internal',
    message: e instanceof Error ? e.message : 'Unexpected error',
    hint: 'Something went wrong on our side. Press Try again: it picks up where it left off.',
  };
}

// ---------------------------------------------------------------------------
// Provisioning (as the user: creating projects and editing screens needs a Jira admin)
// ---------------------------------------------------------------------------

export interface Provision {
  projectKey: string;
  projectName: string;
  projectCreated: boolean;
  usedFallback: boolean;
  fieldId: string | null;
  warnings: string[];
}

/** Make the dedicated project: first free key from RBC, RBC2, ...; first template this site supports. */
async function createDedicatedProject(accountId: string): Promise<{ key: string; name: string }> {
  const tried = new Set<string>();
  let lastError: unknown = null;
  // Jira keeps a deleted (trashed) project's name reserved, so a second load after "delete the sample" needs
  // a fresh name: "... (Cairn sample)", then "... (Cairn sample 2)", and so on.
  let nameIdx = 0;
  const nameFor = (i: number): string => (i === 0 ? SAMPLE_PROJECT_NAME : SAMPLE_PROJECT_NAME.replace(/\)$/, ` ${i + 1})`));
  const isTaken = async (key: string): Promise<boolean> => {
    try {
      return (await getProjectByKey(key)) !== null;
    } catch {
      return false; // can't tell: let the create call decide
    }
  };
  for (const tpl of SAMPLE_PROJECT_TEMPLATES) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const key = await pickProjectKey(isTaken, projectKeyCandidates(), tried);
      if (!key) {
        throw new CairnError('conflict', 409, 'No free project key (RBC to RBC12 are all taken)', 'Every key Cairn tries for the sample project is already in use. Delete an old sample project or ask for a new key.');
      }
      try {
        const made = await createProject({
          key,
          name: nameFor(nameIdx),
          description: 'SAMPLE DATA created by Cairn so you can try it without touching your own projects. Delete this project whenever you like; nothing else depends on it.',
          projectTypeKey: tpl.projectTypeKey,
          projectTemplateKey: tpl.projectTemplateKey,
          leadAccountId: accountId,
        });
        return { key: made.key, name: nameFor(nameIdx) };
      } catch (e) {
        lastError = e;
        if (isCairnError(e) && (e.code === 'forbidden' || e.code === 'unauthorized')) throw e;
        if (isCairnError(e) && e.code === 'bad_request' && /projectName|name already exists|with that name/i.test(e.message) && nameIdx < 8) {
          nameIdx++; // the name is reserved (often by a trashed sample): try the next numbered name
          attempt--; // and don't spend a key attempt on it
          continue;
        }
        if (isCairnError(e) && e.code === 'bad_request' && /project ?key|already in use|uses this project key/i.test(e.message)) {
          tried.add(key); // someone has this key (maybe a project we can't see): next one
          continue;
        }
        break; // this template isn't available here: try the next one
      }
    }
  }
  throw lastError ?? new CairnError('internal', 500, 'Could not create the sample project', 'Cairn could not make its sample project.');
}

const fallbackNote = (key: string): string =>
  `The sample programme is one epic in ${key}, labelled as sample data. Delete that epic whenever you like; nothing else depends on it.`;

export async function provisionSampleProject(o: { accountId: string; fallbackProjectKey?: string | null }): Promise<Provision> {
  const warnings: string[] = [];
  let projectKey: string;
  let projectName: string;
  let projectCreated = false;
  let usedFallback = false;

  const fallback = o.fallbackProjectKey ? assertProjectKey(o.fallbackProjectKey) : null;
  try {
    const existing = await findProjectByNamePattern('Cairn sample', SAMPLE_NAME_RE);
    if (existing) {
      projectKey = existing.key;
      projectName = existing.name;
    } else {
      const made = await createDedicatedProject(o.accountId);
      projectKey = made.key;
      projectName = made.name;
      projectCreated = true;
    }
  } catch (e) {
    if (!fallback) {
      if (isCairnError(e) && (e.code === 'forbidden' || e.code === 'unauthorized')) {
        throw new CairnError(
          'forbidden',
          403,
          e.message,
          "Making Cairn's own sample project needs a Jira admin. Ask one to load the sample, or choose a project you work in and Cairn will put the sample there instead.",
        );
      }
      throw e;
    }
    usedFallback = true;
    projectKey = fallback;
    projectName = (await getProjectByKey(fallback).catch(() => null))?.name ?? fallback;
    warnings.push(
      isCairnError(e) && (e.code === 'forbidden' || e.code === 'unauthorized')
        ? `You aren't a Jira admin, so Cairn couldn't make its own sample project. I used ${fallback} instead. ${fallbackNote(fallback)}`
        : `Cairn couldn't make its own sample project (${e instanceof Error ? e.message : 'unknown error'}), so I used ${fallback} instead. ${fallbackNote(fallback)}`,
    );
  }

  // The Participants number field, on this project's create and edit screens, so enrolment numbers stick.
  const fieldId = await ensureParticipantsField();
  if (!fieldId) {
    warnings.push(
      `Couldn't create the "${PARTICIPANTS_FIELD}" number field (it needs a Jira admin). "Children enrolled" will show as missing until it exists.`,
    );
  } else {
    await saveSettings({ participantsFieldId: fieldId });
    const screens = await addFieldToProjectScreens(projectKey, fieldId);
    if (!screens.ok) {
      warnings.push(
        screens.reason === 'team-managed'
          ? `${projectKey} is a team-managed project, where Cairn can't add the "${PARTICIPANTS_FIELD}" field for you. Add a number field called ${PARTICIPANTS_FIELD} in the project's settings, or "Children enrolled" will be incomplete.`
          : screens.reason === 'forbidden'
            ? `Cairn couldn't put "${PARTICIPANTS_FIELD}" on ${projectKey}'s screens (that needs a Jira admin${screens.message ? `; Jira said: ${screens.message}` : ''}), so "Children enrolled" will be incomplete.`
            : `Cairn couldn't put "${PARTICIPANTS_FIELD}" on ${projectKey}'s screens (${screens.message ?? 'unknown error'}), so "Children enrolled" may be incomplete.`,
      );
    }
  }
  return { projectKey, projectName, projectCreated, usedFallback, fieldId, warnings };
}

// ---------------------------------------------------------------------------
// startSample: the loadSample resolver
// ---------------------------------------------------------------------------

export interface StartResult {
  jobId: string;
  job: JobView;
  /** True when an existing job was returned instead of starting a new one. */
  reused: boolean;
}

export async function startSample(
  o: { fallbackProjectKey?: string | null } = {},
  clock: Clock = realClock,
  deps: { enqueue?: (jobId: string) => Promise<unknown> } = {},
): Promise<StartResult> {
  const enqueue = deps.enqueue ?? enqueueSampleJob;
  const curId = await getCurrentSampleJobId();
  const cur = curId ? await getJob(curId) : null;

  if (cur) {
    if (isActive(cur.status)) {
      // Silent for too long: the invocation was lost. Queue it again; the run is idempotent.
      if (clock.now() - Date.parse(cur.heartbeat) > STALE_MS) {
        const again = moveJob(cur, 'queued', iso(clock), { mode: 'queue', step: 'Picking up where it left off' });
        await saveJob(again);
        await enqueue(again.id);
        return { jobId: again.id, job: toJobView(again), reused: true };
      }
      return { jobId: cur.id, job: toJobView(cur), reused: true };
    }
    if (cur.status === 'done') {
      const epicStillThere = cur.epicKey ? (await getIssueBrief(cur.epicKey).catch(() => undefined)) !== null : false;
      if (epicStillThere) return { jobId: cur.id, job: toJobView(cur), reused: true };
      // The sample was deleted since: fall through and make a fresh one.
    } else {
      // Failed: resume the same job. Its project, field and the tasks made so far are kept.
      const again = moveJob(cur, 'queued', iso(clock), { mode: 'queue', step: 'Picking up where it left off' });
      await saveJob(again);
      await enqueueOrFail(again, enqueue, clock);
      return { jobId: again.id, job: toJobView(again), reused: true };
    }
  }

  const me = await siteClock();
  const prov = await provisionSampleProject({ accountId: me.accountId, fallbackProjectKey: o.fallbackProjectKey });
  const job = newJob({
    id: randomUUID(),
    projectKey: prov.projectKey,
    projectName: prov.projectName,
    projectCreated: prov.projectCreated,
    usedFallback: prov.usedFallback,
    fieldId: prov.fieldId,
    accountId: me.accountId,
    today: me.today,
    nowIso: iso(clock),
    taskCount: SAMPLE_PROGRAMME.tasks.length,
    warnings: prov.warnings,
  });
  await saveJob(job);
  await setCurrentSampleJobId(job.id);
  await enqueueOrFail(job, enqueue, clock);
  return { jobId: job.id, job: toJobView(job), reused: false };
}

async function enqueueOrFail(job: SampleJob, enqueue: (jobId: string) => Promise<unknown>, clock: Clock): Promise<void> {
  try {
    await enqueue(job.id);
  } catch (e) {
    const err = toJobError(e);
    await saveJob(
      moveJob(job, 'failed', iso(clock), {
        step: 'Could not start',
        error: { ...err, hint: "Cairn couldn't hand the job to Forge's background queue. Press Try again." },
      }),
    );
    throw e;
  }
}

export async function getSampleJob(jobId: string): Promise<JobView> {
  const job = await getJob(jobId);
  if (!job) throw new CairnError('not_found', 404, `No job ${jobId}`, "Cairn can't find that sample job. Start the sample again.");
  return toJobView(job);
}

/** Finish a failed or stuck job from the browser, as the user, one short slice per call. */
export async function resumeSample(jobId: string, clock: Clock = realClock): Promise<JobView> {
  const job = await getJob(jobId);
  if (!job) throw new CairnError('not_found', 404, `No job ${jobId}`, "Cairn can't find that sample job. Start the sample again.");
  if (job.status === 'done') return toJobView(job);
  // A job the consumer owns and is working on is left alone.
  if (job.status === 'running' && clock.now() - Date.parse(job.heartbeat) < DUPLICATE_WINDOW_MS) return toJobView(job);
  if (job.status === 'queued' && job.mode === 'queue' && clock.now() - Date.parse(job.heartbeat) < STALE_MS) return toJobView(job);
  const r = await runSampleJob(jobId, { budgetMs: INLINE_BUDGET_MS, mode: 'inline', retry: true }, clock);
  return r.job ? toJobView(r.job) : toJobView(job);
}

// ---------------------------------------------------------------------------
// runSampleJob: the worker (consumer as the app, or an inline slice as the user)
// ---------------------------------------------------------------------------

export interface RunOptions {
  budgetMs: number;
  mode?: 'queue' | 'inline';
  /** True on a Forge retry or a deliberate resume: skips the duplicate-push guard. */
  retry?: boolean;
}

export interface RunResult {
  status: SampleJob['status'] | 'skipped';
  /** True when time ran out with work left: the caller should come back. */
  more: boolean;
  job: SampleJob | null;
}

/** Writes the job at most every 800 ms, in order, so polling sees steady progress. */
function progressWriter(job: SampleJob, clock: Clock) {
  let chain: Promise<void> = Promise.resolve();
  let last = 0;
  const write = (): void => {
    const at = iso(clock);
    const snap: SampleJob = { ...job, made: { ...job.made }, warnings: [...job.warnings], heartbeat: at, updatedAt: at };
    chain = chain.then(() => saveJob(snap)).catch(() => undefined);
  };
  return {
    tick(): void {
      if (clock.now() - last < 800) return;
      last = clock.now();
      write();
    },
    async flush(): Promise<void> {
      write();
      await chain;
    },
  };
}

function taskInput(t: SampleTask, i: number, job: SampleJob) {
  return {
    projectKey: job.projectKey,
    epicKey: job.epicKey as string,
    summary: t.summary,
    descriptionText: t.description,
    labels: t.labels,
    assigneeAccountId: t.assigneeRole ? job.accountId : null,
    participants: job.fieldId && t.participants !== null ? { fieldId: job.fieldId, value: t.participants } : null,
    // The hidden identity: cairn-sample-<n>. Never visible in the Jira UI, read back on resume.
    properties: [{ key: SAMPLE_PROPERTY, value: { n: i, id: sampleIdentity(i) } }],
  };
}

export async function runSampleJob(jobId: string, o: RunOptions, clock: Clock = realClock): Promise<RunResult> {
  const loaded = await getJob(jobId);
  if (!loaded) return { status: 'failed', more: false, job: null };
  if (loaded.status === 'done') return { status: 'done', more: false, job: loaded };
  if (!o.retry && loaded.status === 'running' && clock.now() - Date.parse(loaded.heartbeat) < DUPLICATE_WINDOW_MS) {
    return { status: 'skipped', more: false, job: loaded };
  }

  const started = clock.now();
  const tasks = SAMPLE_PROGRAMME.tasks;
  let job = moveJob(loaded, 'running', iso(clock), { attempts: loaded.attempts + 1, step: 'Getting started', mode: o.mode ?? loaded.mode });
  await saveJob(job);
  const writer = progressWriter(job, clock);

  try {
    // ---- the epic ----
    if (!job.epicKey) {
      job.step = 'Creating the programme epic';
      const found = await findEpicByLabel(job.projectKey, SAMPLE_EPIC_LABEL);
      const epicKey =
        found?.key ??
        (
          await createEpic({
            projectKey: job.projectKey,
            summary: SAMPLE_PROGRAMME.epic.summary,
            descriptionText: SAMPLE_PROGRAMME.epic.description,
            labels: SAMPLE_PROGRAMME.epic.labels,
          })
        ).key;
      job.epicKey = epicKey;
      job.created = Math.max(job.created, 1);
      await writer.flush();
    }

    // ---- what exists already ----
    job.step = 'Checking what is already there';
    const found = await listSampleItems(job.epicKey);
    const have = new Map<number, ExistingSampleItem>();
    for (const it of found) if (it.n !== null) have.set(it.n, it);
    const items: ExistingSampleItem[] = [...found];
    for (const [nStr, key] of Object.entries(job.made)) {
      const n = Number(nStr);
      const t = tasks[n];
      if (t && !have.has(n) && !found.some((f) => f.key === key)) {
        // Made by an earlier run but not in the search results yet: count it, and don't try to move it again.
        items.push({ key, n, summary: t.summary, statusCategory: t.statusCategory });
      }
    }
    const plan = planSampleWork(tasks, items);
    job.created = 1 + plan.existing;
    job.step = `Adding work items`;
    writer.tick();

    // ---- create what's missing ----
    let failures = 0;
    let firstError: unknown = null;
    let participantsRefused = 0;
    let transitionFailed = 0;
    let createdNow = 0;
    const timeUp = (): boolean => clock.now() - started > o.budgetMs;
    const stop = (): boolean => failures >= MAX_CONSECUTIVE_FAILURES || timeUp();

    await pool(
      plan.toCreate,
      CONCURRENCY,
      async (i) => {
        const t = tasks[i] as SampleTask;
        let key: string;
        try {
          const made = await createTask(taskInput(t, i, job));
          key = made.key;
          if (job.fieldId && t.participants !== null && !made.participantsSet) participantsRefused++;
        } catch (e) {
          failures++;
          firstError = firstError ?? e;
          return;
        }
        failures = 0; // the limit is on a run of failures, not the total
        job.made[String(i)] = key;
        job.created++;
        createdNow++;
        writer.tick();
        if (t.statusCategory !== 'new') {
          try {
            if (!(await transitionToCategory(key, t.statusCategory))) transitionFailed++;
          } catch {
            transitionFailed++;
          }
        }
      },
      stop,
    );

    // ---- move tasks that exist but sit behind their target ----
    if (plan.toMove.length > 0 && !stop()) {
      job.step = 'Moving items to their status';
      await pool(
        plan.toMove,
        CONCURRENCY,
        async (m) => {
          try {
            if (!(await transitionToCategory(m.key, m.target))) transitionFailed++;
          } catch {
            transitionFailed++;
          }
        },
        stop,
      );
    }

    const extra: string[] = [];
    if (participantsRefused > 0) {
      extra.push(
        `Jira wouldn't accept the "${PARTICIPANTS_FIELD}" field on ${participantsRefused} sample items (it isn't on this project's create screen), so "Children enrolled" will be incomplete.`,
      );
    }
    if (transitionFailed > 0) extra.push(`${transitionFailed} sample items couldn't be moved to their target status.`);
    job.warnings = mergeWarnings(job.warnings, extra);

    const remaining = tasks.length - (plan.existing + createdNow);
    if (remaining > 0) {
      if (failures >= MAX_CONSECUTIVE_FAILURES && o.mode === 'queue' && toJobError(firstError).code === 'rate_limited') {
        // Jira is throttling us. Waiting is the fix: hand the job back to the queue and try again shortly.
        job.step = 'Waiting for Jira to catch up';
        Object.assign(job, moveJob(job, 'queued', iso(clock)));
        await writer.flush();
        return { status: 'queued', more: true, job };
      }
      if (failures >= MAX_CONSECUTIVE_FAILURES) {
        const err = toJobError(firstError);
        return await fail(job, writer, clock, o, {
          code: err.code,
          message: `Stopped after repeated errors (${err.message}). Created ${job.created} of ${job.total} work items.`,
          hint: err.code === 'forbidden' ? forbiddenHint(job, o) : "Press Try again: Cairn picks up where it left off and won't repeat anything it already made.",
        });
      }
      if (timeUp()) {
        job.step = 'Continuing';
        const next = moveJob(job, 'queued', iso(clock));
        Object.assign(job, next);
        await writer.flush();
        return { status: 'queued', more: true, job };
      }
      // Some creates failed but not in a run: report plainly and let the user resume.
      const err = toJobError(firstError);
      return await fail(job, writer, clock, o, {
        code: err.code,
        message: `${remaining} sample items weren't created (${err.message}). Created ${job.created} of ${job.total} work items.`,
        hint: "Press Try again: Cairn picks up where it left off and won't repeat anything it already made.",
      });
    }

    // ---- everything exists: set up the funders ----
    job.step = 'Setting up the funders';
    writer.tick();
    try {
      const setup = await setupSampleGrant(job.epicKey, job.today);
      if (job.fieldId) job.warnings = mergeWarnings(job.warnings, setup.warnings);
    } catch (e) {
      job.warnings = mergeWarnings(job.warnings, [
        `Sample items were created, but setting up the funders failed: ${e instanceof Error ? e.message : String(e)}. Open the epic and use the Cairn card to set them up.`,
      ]);
    }
    job.step = 'Ready';
    job.created = job.total;
    Object.assign(job, moveJob(job, 'done', iso(clock)));
    await writer.flush();
    return { status: 'done', more: false, job };
  } catch (e) {
    return await fail(job, writer, clock, o, { ...toJobError(e), hint: toJobError(e).code === 'forbidden' ? forbiddenHint(job, o) : toJobError(e).hint });
  }
}

function forbiddenHint(job: SampleJob, o: RunOptions): string {
  return o.mode === 'inline'
    ? `You don't have permission to create work items in ${job.projectKey}. Ask a project admin, or choose a different project.`
    : `Cairn's own background account can't create work items in ${job.projectKey}. Press "Continue here" and Cairn will finish with your permissions instead.`;
}

async function fail(job: SampleJob, writer: ReturnType<typeof progressWriter>, clock: Clock, _o: RunOptions, error: JobError): Promise<RunResult> {
  job.step = 'Stopped';
  Object.assign(job, moveJob(job, 'failed', iso(clock), { error }));
  await writer.flush();
  return { status: 'failed', more: false, job };
}
