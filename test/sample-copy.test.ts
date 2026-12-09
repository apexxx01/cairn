import { describe, expect, it } from 'vitest';
import {
  JOB_POLL_MS,
  canContinueHere,
  grantSummary,
  jobErrorFor,
  jobIsActive,
  jobLeaveNote,
  jobNeedsDriving,
  jobProgressText,
  jobProgressValue,
  jobStepText,
  sampleDoneText,
  type JobInfo,
} from '../src/ui/copy';

const job = (over: Partial<JobInfo> = {}): JobInfo => ({
  id: 'j',
  status: 'running',
  created: 23,
  total: 57,
  epicKey: 'RBC-1',
  projectKey: 'RBC',
  projectName: 'Reading Buddies (Cairn sample)',
  usedFallback: false,
  warnings: [],
  step: 'Adding work items',
  mode: 'queue',
  ...over,
});

describe('sample loader copy', () => {
  it('reads "Created 23 of 57 work items…" and never overshoots or goes negative', () => {
    expect(jobProgressText(job())).toBe('Created 23 of 57 work items…');
    expect(jobProgressText(job({ created: 99 }))).toBe('Created 57 of 57 work items…');
    expect(jobProgressText(job({ created: -2 }))).toBe('Created 0 of 57 work items…');
  });

  it('progress value is 0..1 and safe on an empty job', () => {
    expect(jobProgressValue(job({ created: 0 }))).toBe(0);
    expect(jobProgressValue(job({ created: 57 }))).toBe(1);
    expect(jobProgressValue(job({ total: 0, created: 0 }))).toBe(0);
    expect(jobProgressValue(job({ created: 400 }))).toBe(1);
  });

  it('polls every 1.5 seconds', () => expect(JOB_POLL_MS).toBe(1500));

  it('knows which states are still working', () => {
    expect(jobIsActive({ status: 'queued' })).toBe(true);
    expect(jobIsActive({ status: 'running' })).toBe(true);
    expect(jobIsActive({ status: 'done' })).toBe(false);
    expect(jobIsActive({ status: 'failed' })).toBe(false);
  });

  it('describes the step warmly, and says what a queued job is waiting for', () => {
    expect(jobStepText(job())).toBe('Adding work items.');
    expect(jobStepText(job({ step: '' }))).toBe('Working on it.');
    expect(jobStepText(job({ status: 'queued', created: 0 }))).toContain('few seconds');
    expect(jobStepText(job({ status: 'queued', mode: 'inline' }))).toBe('Adding work items.');
  });

  it('tells people whether they can leave the page', () => {
    expect(jobLeaveNote({ mode: 'queue' })).toContain('background');
    expect(jobLeaveNote({ mode: 'inline' })).toContain('Keep this page open');
  });

  it('only a refused background account offers "Continue here"; the browser drives inline jobs', () => {
    expect(canContinueHere(job({ status: 'failed', error: { code: 'forbidden', message: 'x' } }))).toBe(true);
    expect(canContinueHere(job({ status: 'failed', error: { code: 'upstream', message: 'x' } }))).toBe(false);
    expect(canContinueHere(job({ status: 'failed', mode: 'inline', error: { code: 'forbidden', message: 'x' } }))).toBe(false);
    expect(canContinueHere(job({ status: 'running' }))).toBe(false);
    expect(jobNeedsDriving(job({ mode: 'inline', status: 'queued' }))).toBe(true);
    expect(jobNeedsDriving(job({ mode: 'queue', status: 'running' }))).toBe(false);
    expect(jobNeedsDriving(job({ mode: 'inline', status: 'done' }))).toBe(false);
  });

  it('turns a job error into the shape the banner renders, with a kind fallback', () => {
    expect(jobErrorFor(job({ error: { code: 'forbidden', message: 'Nope', hint: 'Ask an admin.' } }))).toEqual({ code: 'FORBIDDEN', message: 'Nope', hint: 'Ask an admin.' });
    expect(jobErrorFor(job({ error: undefined }))).toMatchObject({ message: expect.stringContaining('stopped'), hint: expect.stringContaining('Try again') });
  });

  it('the success line says where the sample lives', () => {
    expect(sampleDoneText(job())).toContain('Reading Buddies (Cairn sample) (RBC)');
    expect(sampleDoneText(job({ usedFallback: true, projectKey: 'READ' }))).toBe('Reading Buddies is one epic in READ, labelled as sample data, with its funders already set up.');
  });
});

describe('home grant summary', () => {
  const f = (ok: number, total: number) => ({ id: 'x', shortName: 'X', pct: 0, requiredOk: ok, requiredTotal: total, reportUrl: null });
  it('counts reports that are ready', () => {
    expect(grantSummary({ funders: [f(3, 3), f(1, 3), f(2, 2)] })).toBe('2 of 3 reports ready');
    expect(grantSummary({ funders: [f(0, 3)] })).toBe('0 of 1 report ready');
  });
  it('falls back kindly when readiness is not available', () => {
    expect(grantSummary({ funders: null })).toContain('Open the epic');
    expect(grantSummary({ funders: null, problem: "Couldn't read this programme just now." })).toBe("Couldn't read this programme just now.");
    expect(grantSummary({ funders: [] })).toBe('No funders chosen yet.');
  });
});
