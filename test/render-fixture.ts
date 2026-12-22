/** Shared fixtures for the render, Report CI and narrative tests. Kept out of *.test.ts so no test runs twice. */
import type { FunderProfile, GrantConfig, MetricResult, Period, Unclassified } from '../src/core/contracts';
import { buildModel } from '../src/core/render/model';

export const SITE = 'https://example.atlassian.net';
export const period: Period = { from: '2026-07-01', toExclusive: '2026-10-01', label: 'Q3 2026 (Jul 1 – Sep 30)' };

export function res(id: string, value: number | null, o: Partial<MetricResult> = {}): MetricResult {
  return {
    metricId: id,
    label: id.replace(/_/g, ' '),
    unit: null,
    value,
    status: value === null ? 'missing' : 'ok',
    reason: value === null ? 'noData' : null,
    evidence: {
      jql: value === null ? null : `parent = LIT-1 AND type = ${id}`,
      url: value === null ? null : `${SITE}/issues/?jql=parent%20%3D%20LIT-1%20AND%20type%20%3D%20${id}`,
      issueKeys: value === null ? [] : ['LIT-2', 'LIT-3'],
      truncated: false,
      note: value === null ? null : `Counted ${id}`,
    },
    ownerAccountId: null,
    gapTaskKey: null,
    ...o,
  };
}

export const grant: GrantConfig = {
  epicKey: 'LIT-1', programmeName: 'Reading Buddies', funderIds: ['cf'],
  period: { kind: 'quarter', year: 2026, quarter: 3 }, metrics: {}, manual: {}, owners: {},
  gapTasks: { reading_gains: 'LIT-77' }, updatedAt: '2026-12-09T10:00:00.000+0000',
};
export const profile: FunderProfile = {
  id: 'cf', name: 'Community Foundation: quarterly', shortName: 'Community Foundation', cadence: 'quarterly',
  sections: [
    { title: 'Reach', items: [
      { kind: 'metric', metricId: 'children_enrolled', label: 'Children enrolled', required: true },
      { kind: 'metric', metricId: 'sessions_run', required: true },
      { kind: 'metric', metricId: 'attendance_rate', required: false },
      { kind: 'narrative', id: 'story', heading: 'A story', prompt: 'Tell us', required: false },
      { kind: 'narrative', id: 'challenge', heading: 'Challenges', prompt: 'x', required: false },
    ] },
    { title: 'Outcomes', items: [{ kind: 'metric', metricId: 'reading_gains', required: true }] },
  ],
};
export const none: Unclassified = { issueKeys: [], truncated: false, count: 0 };

export function sampleModel(unclassified: Unclassified = none) {
  return buildModel({
    grant, profile, narratives: { story: 'First para.\n\nSecond para.' }, unclassified, period,
    generatedAt: '2026-12-09T10:00:00.000+0000',
    results: {
      children_enrolled: { ...res('children_enrolled', 1204, { unit: 'children', label: 'Children enrolled (raw)' }) },
      sessions_run: res('sessions_run', 86, { unit: 'sessions' }),
      attendance_rate: res('attendance_rate', 12.5, { unit: '%' }),
      reading_gains: res('reading_gains', null, { reason: 'noData' }),
    },
  });
}

export type N = { type: string; text?: string; attrs?: any; content?: N[]; marks?: any[] };
export function walk(n: N, f: (n: N) => void) { f(n); (n.content ?? []).forEach((c) => walk(c, f)); }
