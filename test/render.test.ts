import { describe, expect, it } from 'vitest';
import { CAIRN_METRIC_PARAM } from '../src/core/contracts';
import type { FunderProfile, GrantConfig, MetricResult, Period, Unclassified } from '../src/core/contracts';
import { buildModel, fnv1a32 } from '../src/core/render/model';
import { formatNumber, toAdf, valueText, withMetricParam } from '../src/core/render/adf';

export const SITE = 'https://example.atlassian.net';
const period: Period = { from: '2026-07-01', toExclusive: '2026-10-01', label: 'Q3 2026 (Jul 1 – Sep 30)' };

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

const grant: GrantConfig = {
  epicKey: 'LIT-1', programmeName: 'Reading Buddies', funderIds: ['cf'],
  period: { kind: 'quarter', year: 2026, quarter: 3 }, metrics: {}, manual: {}, owners: {},
  gapTasks: { reading_gains: 'LIT-77' }, updatedAt: '2026-12-09T10:00:00.000+0000',
};
const profile: FunderProfile = {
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
const none: Unclassified = { issueKeys: [], truncated: false, count: 0 };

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

type N = { type: string; text?: string; attrs?: any; content?: N[]; marks?: any[] };
export function walk(n: N, f: (n: N) => void) { f(n); (n.content ?? []).forEach((c) => walk(c, f)); }

describe('buildModel', () => {
  const m = sampleModel();
  it('title, readiness, missing', () => {
    expect(m.title).toBe('Reading Buddies: Community Foundation report, Q3 2026');
    expect(m.readiness).toMatchObject({ requiredTotal: 3, requiredOk: 2, pct: 67 });
    expect(m.readiness.missing.map((r) => r.metricId)).toEqual(['reading_gains']);
    expect(m.readiness.missing[0]!.gapTaskKey).toBe('LIT-77');
  });
  it('100% with no required items; narratives null until drafted', () => {
    const m2 = buildModel({ grant, profile: { ...profile, sections: [{ title: 'S', items: [] }] }, results: {}, narratives: {}, unclassified: none, period, generatedAt: 'x' });
    expect(m2.readiness.pct).toBe(100);
    expect(m.sections[0]!.narratives.map((n) => n.text === null)).toEqual([false, true]);
  });
  it('fingerprint is stable, order independent, value sensitive', () => {
    expect(fnv1a32('')).toBe('811c9dc5');
    expect(fnv1a32('a')).toBe('e40c292c');
    expect(sampleModel().fingerprint).toBe(m.fingerprint);
    const m3 = buildModel({ grant, profile, narratives: {}, unclassified: none, period, generatedAt: 'y',
      results: { children_enrolled: res('children_enrolled', 1205), sessions_run: res('sessions_run', 86), attendance_rate: res('attendance_rate', 12.5), reading_gains: res('reading_gains', null) } });
    expect(m3.fingerprint).not.toBe(m.fingerprint);
  });
});

describe('formatting helpers', () => {
  it('formats numbers', () => {
    expect(formatNumber(1204)).toBe('1,204');
    expect(formatNumber(-1234567)).toBe('-1,234,567');
    expect(formatNumber(12.5)).toBe('12.5');
    expect(formatNumber(0)).toBe('0');
    expect(valueText(12.5, '%')).toBe('12.5%');
    expect(valueText(86, 'sessions')).toBe('86 sessions');
    expect(valueText(1, 'volunteers')).toBe('1 volunteer');
    expect(valueText(1, 'book drops')).toBe('1 book drop');
    expect(valueText(1, 'children')).toBe('1 child');
    expect(valueText(0, 'children')).toBe('0 children');
  });
  it('appends the metric param correctly', () => {
    expect(withMetricParam('https://a/b', 'm')).toBe(`https://a/b?${CAIRN_METRIC_PARAM}=m`);
    expect(withMetricParam('https://a/b?x=1', 'm')).toBe(`https://a/b?x=1&${CAIRN_METRIC_PARAM}=m`);
    expect(withMetricParam('https://a/b?x=1#frag', 'm')).toBe(`https://a/b?x=1&${CAIRN_METRIC_PARAM}=m#frag`);
    expect(withMetricParam('https://a/b#frag', 'm')).toBe(`https://a/b?${CAIRN_METRIC_PARAM}=m#frag`);
  });
});

describe('toAdf structure', () => {
  const m = sampleModel({ issueKeys: ['LIT-9', 'LIT-10'], truncated: false, count: 2 });
  const doc = JSON.parse(JSON.stringify(toAdf(m, { siteBaseUrl: SITE + '/' }))) as N;
  it('is a doc with panel first', () => {
    expect(doc).toMatchObject({ type: 'doc', version: 1 });
    expect(doc.content![0]!.type).toBe('panel');
    expect(doc.content![0]!.attrs.panelType).toBe('info');
    const t = JSON.stringify(doc.content![0]);
    expect(t).toContain('Built by Cairn from');
    expect(t).toContain('Q3 2026 (Jul 1 – Sep 30)');
    expect(t).toContain('67% ready');
    expect(t).toContain('generated 2026-12-09');
    expect(t).toContain(`${SITE}/browse/LIT-1`);
  });
  it('only valid node and mark types, no empty text', () => {
    const nodes = new Set(['doc','paragraph','text','heading','table','tableRow','tableHeader','tableCell','panel','status','expand','bulletList','listItem','rule']);
    const marks = new Set(['link','strong','em','textColor']);
    walk(doc, (n) => {
      expect(nodes.has(n.type)).toBe(true);
      if (n.type === 'text') expect(n.text!.length).toBeGreaterThan(0);
      (n.marks ?? []).forEach((mk) => expect(marks.has(mk.type)).toBe(true));
      if (n.type === 'status') { expect(n.attrs.text).toBeTruthy(); expect(n.attrs.color).toBe('red'); expect(n.attrs.localId).toBeTruthy(); }
      if (n.type === 'heading') expect([2, 3]).toContain(n.attrs.level);
      if (n.type === 'expand') expect(['Work not counted in any measure (2)', 'Copy-ready answers', 'Evidence appendix']).toContain(n.attrs.title);
    });
  });
  it('tables: header + uniform 3 cells', () => {
    let tables = 0;
    walk(doc, (n) => {
      if (n.type !== 'table') return;
      tables++;
      expect(n.content![0]!.content!.every((c) => c.type === 'tableHeader')).toBe(true);
      n.content!.forEach((r) => expect(r.content!.length).toBe(3));
    });
    expect(tables).toBe(2);
  });
  it('value links carry the marker; label fallback wording; missing status; gap task link', () => {
    const s = JSON.stringify(doc);
    expect(s).toContain('1,204 children');
    expect(s).toContain('12.5%');
    expect(s).toContain(`${CAIRN_METRIC_PARAM}=children_enrolled`);
    expect(s).toContain(`${CAIRN_METRIC_PARAM}=reading_gains`);
    expect(s).toContain('No data in Jira yet');
    expect(s).toContain(`${SITE}/browse/LIT-77`);
    expect(s).toContain('View in Jira');
    expect(s).toContain('Children enrolled');
    expect(s).not.toContain('(raw)');
  });
  it('a hand-entered figure links to its source as "Open the source", never as a Jira search', () => {
    const manual = res('sessions_run', 86, {
      unit: 'sessions',
      evidence: { jql: null, url: 'https://example.org/signin-sheet', issueKeys: [], truncated: false, note: 'Entered by hand by Tendai on 2026-12-09, not counted from Jira' },
    });
    const model = buildModel({
      grant, profile, narratives: {}, unclassified: none, period, generatedAt: '2026-12-09T10:00:00.000+0000',
      results: { children_enrolled: res('children_enrolled', 10), sessions_run: manual, attendance_rate: res('attendance_rate', 1), reading_gains: res('reading_gains', null) },
    });
    const text = JSON.stringify(toAdf(model, { siteBaseUrl: SITE }));
    expect(text).toContain('Open the source');
    expect(text).toContain('https://example.org/signin-sheet');
    expect((text.match(/View in Jira/g) ?? []).length).toBe(2); // the two Jira-counted figures keep theirs
  });
  it('narratives and placeholder; expand lists keys', () => {
    const s = JSON.stringify(doc);
    expect(s).toContain('First para.');
    expect(s).toContain('Second para.');
    expect(s).toContain('Write your answer here. The funder asks:');
    expect(s).toContain(`${SITE}/browse/LIT-9`);
  });
  it('no Work-not-counted box when everything is classified', () => {
    const d = toAdf(sampleModel(), { siteBaseUrl: SITE }) as N;
    expect(d.content!.some((n) => n.type === 'expand' && String(n.attrs.title).startsWith('Work not counted'))).toBe(false);
  });
});

describe('work not counted box', () => {
  it('opens with a plain explanation that this is not an error', async () => {
    const { NOT_COUNTED_EXPLAINER } = await import('../src/core/render/adf');
    const sm = sampleModel();
    const m = { ...sm, unclassified: { count: 2, issueKeys: ['LIT-5', 'LIT-6'], truncated: false } };
    const d = JSON.stringify(toAdf(m, { siteBaseUrl: SITE }));
    expect(d).toContain(NOT_COUNTED_EXPLAINER);
    expect(NOT_COUNTED_EXPLAINER).toMatch(/not an error/);
  });
});
