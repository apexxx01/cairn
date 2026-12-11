/**
 * Forge resolver: the only thing the epic sidebar card and the Report CI byline talk to.
 * Every reply is { ok: true, ...data } or { ok: false, error: { code, message, hint } }.
 * The epic comes from the issue-panel context when present, the page from the byline context.
 */
import Resolver from '@forge/resolver';
import { CairnError, isCairnError } from './adapters/errors';
import { explainRow } from './core/proof';
import { getSampleJob, resumeSample, startSample } from './sampleJob';
import {
  buildReport,
  ciCheck,
  createFunder,
  createGapTask,
  deleteFunder,
  fillSampleGap,
  getHome,
  getMeasures,
  getState,
  listFunders,
  listSpaces,
  previewMeasure,
  resetMeasure,
  runProof,
  setMeasure,
  type ManualInput,
  setupGrant,
  whatsMissing,
} from './service';

interface Req {
  payload?: Record<string, any>;
  context?: { extension?: { issue?: { key?: string }; content?: { id?: string }; project?: { key?: string } } };
}

export interface ApiErrorBody {
  code: string;
  message: string;
  hint: string;
}

export function toErrorBody(e: unknown): ApiErrorBody {
  if (isCairnError(e)) {
    const ce = e as CairnError;
    return { code: String(ce.code).toUpperCase(), message: ce.message, hint: ce.hint };
  }
  if (e instanceof RangeError) {
    return { code: 'INVALID_PERIOD', message: e.message, hint: 'The reporting period is not valid. Pick the dates again.' };
  }
  console.error('cairn: unexpected error', e);
  return {
    code: 'INTERNAL',
    message: e instanceof Error ? e.message : 'Unexpected error',
    hint: 'Something went wrong on our side. Try again; nothing was changed unless you saw a confirmation.',
  };
}

type Handler = (req: Req) => Promise<Record<string, unknown>>;

function wrap(fn: Handler, name = 'handler'): (req: Req) => Promise<Record<string, unknown>> {
  return async (req) => {
    const t0 = Date.now();
    try {
      const out = { ok: true, ...(await fn(req ?? {})) };
      console.log('cairn.timing', JSON.stringify({ fn: name, ms: Date.now() - t0, ok: true }));
      return out;
    } catch (e) {
      console.log('cairn.timing', JSON.stringify({ fn: name, ms: Date.now() - t0, ok: false }));
      return { ok: false, error: toErrorBody(e) };
    }
  };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);

function epicKeyOf(req: Req): string {
  const key = req.context?.extension?.issue?.key ?? str(req.payload?.epicKey);
  if (!key) throw new CairnError('invalid_input', 400, 'No epic', 'Open Cairn from an epic.');
  return key;
}

function pageIdOf(req: Req): string {
  const id = req.context?.extension?.content?.id ?? str(req.payload?.pageId);
  if (!id) throw new CairnError('invalid_input', 400, 'No page', 'Open Report CI from a Confluence page.');
  return id;
}

function measureIdOf(req: Req): string {
  const id = str(req.payload?.metricId);
  if (!id) throw new CairnError('invalid_input', 400, 'No measure', 'Pick the measure to change.');
  return id;
}

function funderIdOf(req: Req): string {
  const id = str(req.payload?.funderId);
  if (!id) throw new CairnError('invalid_input', 400, 'No funder', 'Pick a funder.');
  return id;
}

export const handlers: Record<string, Handler> = {
  getState: async (req) => ({ ...(await getState(epicKeyOf(req))) }),

  setupGrant: async (req) => {
    const p = req.payload ?? {};
    return { ...(await setupGrant(epicKeyOf(req), { funderIds: p.funderIds, period: p.period, programmeName: str(p.programmeName) })) };
  },

  buildReport: async (req) => {
    const r = await buildReport(epicKeyOf(req), funderIdOf(req), str(req.payload?.spaceId));
    const { readiness } = r.model;
    return {
      pageUrl: r.pageUrl,
      pageId: r.pageId,
      created: r.created,
      title: r.model.title,
      readiness: { pct: readiness.pct, requiredOk: readiness.requiredOk, requiredTotal: readiness.requiredTotal },
    };
  },

  runProof: async (req) => {
    const r = await runProof(epicKeyOf(req));
    return { ...r, rows: r.rows.map((row) => ({ ...row, explain: explainRow(row) })) };
  },

  whatsMissing: async (req) => ({ ...(await whatsMissing(epicKeyOf(req), str(req.payload?.funderId))) }),

  createGapTask: async (req) => {
    const metricId = str(req.payload?.metricId);
    if (!metricId) throw new CairnError('invalid_input', 400, 'No measure', 'Pick the measure to ask about.');
    const r = await createGapTask(epicKeyOf(req), funderIdOf(req), metricId, str(req.payload?.assigneeAccountId));
    // `key` / `url` are what the panel reads; the issue* names are kept for other callers.
    return { ...r, key: r.issueKey, url: r.issueUrl };
  },

  ciCheck: async (req) => {
    const r = await ciCheck(pageIdOf(req));
    if (!r.binding) {
      throw new CairnError('not_a_cairn_page', 404, "This page wasn't built by Cairn.", 'Only pages built from the Cairn panel on an epic can be checked against Jira.');
    }
    return { ...r };
  },

  // Starts (or finds) the async sample job and returns at once: { jobId, job, reused }.
  // `projectKey` is where the sample goes if Cairn can't make its own project: the project the user is in
  // (panel context), or one they chose on the home page.
  loadSample: async (req) => {
    const ext = req.context?.extension;
    const issueKey = ext?.issue?.key;
    const fallback = str(req.payload?.projectKey) ?? ext?.project?.key ?? (issueKey ? issueKey.split('-')[0] : undefined);
    return { ...(await startSample({ fallbackProjectKey: fallback })) };
  },

  getJob: async (req) => {
    const jobId = str(req.payload?.jobId);
    if (!jobId) throw new CairnError('invalid_input', 400, 'No job', 'Start the sample first.');
    return { job: await getSampleJob(jobId) };
  },

  resumeJob: async (req) => {
    const jobId = str(req.payload?.jobId);
    if (!jobId) throw new CairnError('invalid_input', 400, 'No job', 'Start the sample first.');
    return { job: await resumeSample(jobId) };
  },

  getHome: async () => ({ ...(await getHome()) }),

  fillSampleGap: async (req) => ({ ...(await fillSampleGap(epicKeyOf(req))) }),

  listSpaces: async () => ({ ...(await listSpaces()) }),

  // "Add a funder": the site's own funders. User context, like every other resolver; the input is validated again here.
  listFunders: async () => ({ ...(await listFunders()) }),

  createFunder: async (req) => ({ ...(await createFunder({ name: req.payload?.name, measures: req.payload?.measures, questions: req.payload?.questions })) }),

  deleteFunder: async (req) => ({ ...(await deleteFunder(req.payload?.funderId)) }),

  getMeasures: async (req) => ({ ...(await getMeasures(epicKeyOf(req))) }),

  previewMeasure: async (req) => ({ ...(await previewMeasure(epicKeyOf(req), measureIdOf(req), req.payload?.source)) }),

  setMeasure: async (req) => ({ ...(await setMeasure(epicKeyOf(req), measureIdOf(req), req.payload?.source, req.payload?.manual as ManualInput | undefined)) }),

  resetMeasure: async (req) => ({ ...(await resetMeasure(epicKeyOf(req), measureIdOf(req))) }),
};

const definitions = new Resolver();
for (const [name, fn] of Object.entries(handlers)) {
  definitions.define(name, wrap(fn, name) as never);
}

export const resolver = definitions.getDefinitions();
export { wrap };
