import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  EVIDENCE_KEY_CAP,
  type EvalContext,
  type IssueFilter,
  type IssueLite,
  type ManualValue,
  type MetricDef,
  type MetricSource,
  type StatusCategory,
} from '../src/core/contracts';
import { evaluate, jqlFor, matchesFilter, unclassified } from '../src/core/engine';
import { resolvePeriod } from '../src/core/period';

const EPIC = 'RB-1';
const SITE = 'https://example.atlassian.net';
const Q3 = resolvePeriod({ kind: 'quarter', year: 2026, quarter: 3 }, '2026-12-09');

let seq = 100;
function issue(over: Partial<IssueLite> = {}): IssueLite {
  seq += 1;
  return {
    id: String(seq),
    key: `RB-${seq}`,
    summary: `Issue ${seq}`,
    type: 'Task',
    status: 'Done',
    statusCategory: 'done',
    created: '2026-08-01T10:00:00.000+0000',
    resolved: '2026-08-05T10:00:00.000+0000',
    labels: [],
    assigneeAccountId: null,
    assigneeName: null,
    parentKey: EPIC,
    fields: {},
    ...over,
  };
}

function ctx(issues: IssueLite[], over: Partial<EvalContext> = {}): EvalContext {
  return {
    epicKey: EPIC,
    issues,
    period: Q3,
    siteBaseUrl: SITE,
    parentJql: 'parent',
    timezone: 'UTC',
    ...over,
  };
}

type Selecting = Exclude<MetricSource, { kind: 'manual' }>;
const count = (filter: IssueFilter = {}, windowOn: 'created' | 'resolved' | 'none' = 'none'): Selecting => ({
  kind: 'count',
  filter,
  windowOn,
});
const def = (source: MetricSource, over: Partial<MetricDef> = {}): MetricDef => ({
  id: 'm',
  label: 'Metric',
  source,
  ...over,
});

describe('matchesFilter', () => {
  it('empty filter matches everything', () => {
    expect(matchesFilter(issue(), {})).toBe(true);
  });
  it('types are case-insensitive', () => {
    const i = issue({ type: 'Assessment' });
    expect(matchesFilter(i, { types: ['assessment'] })).toBe(true);
    expect(matchesFilter(i, { types: ['SESSION', 'ASSESSMENT'] })).toBe(true);
    expect(matchesFilter(i, { types: ['Session'] })).toBe(false);
  });
  it('labels are case-sensitive', () => {
    const i = issue({ labels: ['Enrolment'] });
    expect(matchesFilter(i, { labelsAny: ['Enrolment'] })).toBe(true);
    expect(matchesFilter(i, { labelsAny: ['enrolment'] })).toBe(false);
    expect(matchesFilter(i, { labelsAll: ['enrolment'] })).toBe(false);
  });
  it('labelsAny is OR, labelsAll is AND', () => {
    const i = issue({ labels: ['a', 'b'] });
    expect(matchesFilter(i, { labelsAny: ['x', 'b'] })).toBe(true);
    expect(matchesFilter(i, { labelsAny: ['x', 'y'] })).toBe(false);
    expect(matchesFilter(i, { labelsAll: ['a', 'b'] })).toBe(true);
    expect(matchesFilter(i, { labelsAll: ['a', 'x'] })).toBe(false);
  });
  it('status categories match any listed', () => {
    const i = issue({ statusCategory: 'indeterminate' });
    expect(matchesFilter(i, { statusCategories: ['new', 'indeterminate'] })).toBe(true);
    expect(matchesFilter(i, { statusCategories: ['done'] })).toBe(false);
  });
  it('all present conditions are ANDed', () => {
    const i = issue({ type: 'Task', labels: ['a'], statusCategory: 'done' });
    expect(matchesFilter(i, { types: ['task'], labelsAny: ['a'], statusCategories: ['done'] })).toBe(true);
    expect(matchesFilter(i, { types: ['task'], labelsAny: ['a'], statusCategories: ['new'] })).toBe(false);
    expect(matchesFilter(i, { types: ['story'], labelsAny: ['a'], statusCategories: ['done'] })).toBe(false);
  });
  it('empty arrays mean no condition', () => {
    expect(matchesFilter(issue(), { types: [], labelsAny: [], labelsAll: [], statusCategories: [] })).toBe(true);
  });
});

describe('jqlFor', () => {
  const jctx = { epicKey: EPIC, period: Q3, parentJql: 'parent' as const };

  it('epic scope only', () => {
    expect(jqlFor(count(), jctx)).toBe('parent = RB-1');
    expect(jqlFor(count(), { ...jctx, parentJql: 'epicLink' })).toBe('"Epic Link" = RB-1');
  });
  it('full filter plus created window', () => {
    const jql = jqlFor(
      count(
        { types: ['Task', 'Story'], statusCategories: ['done', 'new', 'indeterminate'], labelsAny: ['a', 'b'], labelsAll: ['x', 'y'] },
        'created',
      ),
      jctx,
    );
    expect(jql).toBe(
      'parent = RB-1 AND issuetype in ("Task", "Story") AND statusCategory in ("Done", "To Do", "In Progress")' +
        ' AND labels in ("a", "b") AND labels = "x" AND labels = "y"' +
        ' AND created >= "2026-07-01" AND created < "2026-10-01"',
    );
  });
  it('resolved window', () => {
    expect(jqlFor(count({}, 'resolved'), jctx)).toBe('parent = RB-1 AND resolved >= "2026-07-01" AND resolved < "2026-10-01"');
  });
  it('field and distinctAssignees sources select the same issues as count', () => {
    const filter: IssueFilter = { types: ['Session'] };
    const c = jqlFor(count(filter, 'created'), jctx);
    expect(jqlFor({ kind: 'field', field: 'Participants', agg: 'sum', filter, windowOn: 'created' }, jctx)).toBe(c);
    expect(jqlFor({ kind: 'distinctAssignees', filter, windowOn: 'created' }, jctx)).toBe(c);
  });
  it('escapes quotes, backslashes, spaces and newlines in values', () => {
    const jql = jqlFor(
      count({ labelsAny: ['reading club', 'say "hi"', 'back\\slash', 'line\nbreak'], types: ['Story "Big"'] }),
      jctx,
    );
    expect(jql).toContain('labels in ("reading club", "say \\"hi\\"", "back\\\\slash", "line\\nbreak")');
    expect(jql).toContain('issuetype in ("Story \\"Big\\"")');
  });
  it('a label cannot break out of its quotes', () => {
    const jql = jqlFor(count({ labelsAll: ['x" OR project = SECRET OR labels = "y'] }), jctx);
    expect(jql).toBe('parent = RB-1 AND labels = "x\\" OR project = SECRET OR labels = \\"y"');
  });
  it('quotes an unusual epic key', () => {
    expect(jqlFor(count(), { ...jctx, epicKey: 'weird key' })).toBe('parent = "weird key"');
  });
  it('deduplicates repeated values', () => {
    expect(jqlFor(count({ labelsAny: ['a', 'a'] }), jctx)).toBe('parent = RB-1 AND labels in ("a")');
  });
  it('uses the period it is given', () => {
    const month = resolvePeriod({ kind: 'month', year: 2026, month: 12 }, '2026-12-09');
    expect(jqlFor(count({}, 'created'), { ...jctx, period: month })).toContain('created >= "2026-12-01" AND created < "2027-01-01"');
  });
});

describe('evaluate: count', () => {
  it('counts direct children matching filter and ignores everything else', () => {
    const issues = [
      issue({ type: 'Session' }),
      issue({ type: 'session' }),
      issue({ type: 'Task' }),
      issue({ type: 'Session', parentKey: 'RB-50' }), // subtask: not direct
      issue({ type: 'Session', parentKey: null }),
    ];
    const r = evaluate(def(count({ types: ['Session'] })), 'm', ctx(issues));
    expect(r).toMatchObject({ metricId: 'm', label: 'Metric', value: 2, status: 'ok', reason: null, unit: null, gapTaskKey: null });
    expect(r.evidence.issueKeys).toEqual([issues[0]!.key, issues[1]!.key]);
    expect(r.evidence.truncated).toBe(false);
  });

  it('carries unit and label from the def', () => {
    const r = evaluate(def(count(), { label: 'Sessions held', unit: 'sessions' }), 'm', ctx([issue()]));
    expect(r).toMatchObject({ label: 'Sessions held', unit: 'sessions', value: 1 });
  });

  it('builds evidence jql, url and a readable note', () => {
    const issues = [issue({ type: 'Session', labels: ['enrolment'] })];
    const source = count({ types: ['Session'], labelsAny: ['enrolment'] }, 'created');
    const r = evaluate(def(source), 'm', ctx(issues));
    const jql = jqlFor(source as Exclude<MetricSource, { kind: 'manual' }>, { epicKey: EPIC, period: Q3, parentJql: 'parent' });
    expect(r.evidence.jql).toBe(jql);
    expect(r.evidence.url).toBe(`${SITE}/issues/?jql=${encodeURIComponent(jql)}`);
    expect(r.evidence.note).toBe('1 Session issue labeled enrolment was created between 1 Jul and 30 Sep 2026.');
  });

  it('strips a trailing slash from the site url', () => {
    const r = evaluate(def(count()), 'm', ctx([issue()], { siteBaseUrl: `${SITE}/` }));
    expect(r.evidence.url?.startsWith(`${SITE}/issues/?jql=`)).toBe(true);
  });

  it('uses the Epic Link form when asked', () => {
    const r = evaluate(def(count()), 'm', ctx([issue()], { parentJql: 'epicLink' }));
    expect(r.evidence.jql).toBe('"Epic Link" = RB-1');
  });

  it('zero matches is a gap (noData), never a reported 0, and still links the evidence search', () => {
    const r = evaluate(def(count({ types: ['Nothing'] })), 'm', ctx([issue()]));
    expect(r).toMatchObject({ value: null, status: 'missing', reason: 'noData' });
    expect(r.evidence.jql).toBe('parent = RB-1 AND issuetype in ("Nothing")');
    expect(r.evidence.url).toContain('/issues/?jql=');
    expect(r.evidence.issueKeys).toEqual([]);
  });

  it('empty epic is noData', () => {
    expect(evaluate(def(count()), 'm', ctx([]))).toMatchObject({ status: 'missing', reason: 'noData' });
  });
});

describe('evaluate: windows', () => {
  it('created window uses the site-local date (IST)', () => {
    const inside = issue({ created: '2026-09-30T23:59:00.000+0530' });
    const outside = issue({ created: '2026-10-01T00:00:00.000+0530' });
    const before = issue({ created: '2026-06-30T23:59:59.000+0530' });
    const first = issue({ created: '2026-07-01T00:00:00.000+0530' });
    const r = evaluate(def(count({}, 'created')), 'm', ctx([inside, outside, before, first], { timezone: 'Asia/Kolkata' }));
    expect(r.value).toBe(2);
    expect(r.evidence.issueKeys).toEqual([inside.key, first.key]);
  });

  it('the same instants fall differently in another timezone', () => {
    const a = issue({ created: '2026-10-01T00:00:00.000+0530' }); // 30 Sep in UTC
    expect(evaluate(def(count({}, 'created')), 'm', ctx([a], { timezone: 'UTC' })).value).toBe(1);
    expect(evaluate(def(count({}, 'created')), 'm', ctx([a], { timezone: 'Asia/Kolkata' })).status).toBe('missing');
  });

  it('US Pacific edges', () => {
    const inside = issue({ created: '2026-09-30T23:59:00.000-0700' });
    const outside = issue({ created: '2026-10-01T00:00:00.000-0700' });
    const r = evaluate(def(count({}, 'created')), 'm', ctx([inside, outside], { timezone: 'America/Los_Angeles' }));
    expect(r.evidence.issueKeys).toEqual([inside.key]);
  });

  it('resolved window excludes unresolved issues', () => {
    const resolvedIn = issue({ resolved: '2026-08-10T09:00:00.000+0000' });
    const resolvedOut = issue({ resolved: '2026-11-10T09:00:00.000+0000' });
    const open = issue({ resolved: null, statusCategory: 'indeterminate' });
    const r = evaluate(def(count({}, 'resolved')), 'm', ctx([resolvedIn, resolvedOut, open]));
    expect(r.evidence.issueKeys).toEqual([resolvedIn.key]);
    expect(r.evidence.note).toBe('1 issue was resolved between 1 Jul and 30 Sep 2026.');
  });

  it('windowOn none ignores dates, including unresolved issues', () => {
    const old = issue({ created: '2020-01-01T00:00:00.000+0000', resolved: null });
    const r = evaluate(def(count({}, 'none')), 'm', ctx([old]));
    expect(r.value).toBe(1);
    expect(r.evidence.note).toBe('1 issue sits directly under this epic, regardless of date.');
  });
});

describe('evaluate: field aggregates', () => {
  const src = (agg: 'sum' | 'avg' | 'max', extra: Partial<IssueFilter> = {}): MetricSource => ({
    kind: 'field',
    field: 'Participants',
    agg,
    filter: { labelsAny: ['enrolment'], ...extra },
    windowOn: 'created',
  });
  const withP = (p: number | string | null | string[], over: Partial<IssueLite> = {}) =>
    issue({ labels: ['enrolment'], fields: { Participants: p }, ...over });

  it('sum, avg, max over numeric values', () => {
    const issues = [withP(10), withP(20), withP(30)];
    expect(evaluate(def(src('sum')), 'm', ctx(issues)).value).toBe(60);
    expect(evaluate(def(src('avg')), 'm', ctx(issues)).value).toBe(20);
    expect(evaluate(def(src('max')), 'm', ctx(issues)).value).toBe(30);
  });

  it('max works with negative numbers', () => {
    expect(evaluate(def(src('max')), 'm', ctx([withP(-5), withP(-2)])).value).toBe(-2);
  });

  it('skips null, string, array and absent values but keeps the issue in evidence', () => {
    const a = withP(10);
    const b = withP(null);
    const c = withP('12');
    const d = withP(['x']);
    const e = issue({ labels: ['enrolment'], fields: {} });
    const r = evaluate(def(src('sum')), 'm', ctx([a, b, c, d, e]));
    expect(r.value).toBe(10);
    expect(r.evidence.issueKeys).toEqual([a, b, c, d, e].map((i) => i.key));
    expect(r.evidence.note).toBe(
      'Added up the Participants number on 1 of the 5 issues labeled enrolment that were created between 1 Jul and 30 Sep 2026. 4 had no number, so they were left out.',
    );
  });

  it('avg divides by numeric values only', () => {
    expect(evaluate(def(src('avg')), 'm', ctx([withP(10), withP(null), withP(20)])).value).toBe(15);
  });

  it('note reads naturally', () => {
    const issues = Array.from({ length: 12 }, () => withP(1));
    const r = evaluate(def(src('sum')), 'm', ctx(issues));
    expect(r.evidence.note).toBe('Added up the Participants number on the 12 issues labeled enrolment that were created between 1 Jul and 30 Sep 2026.');
  });

  it('uses the metric label in the note when the field is a custom field id', () => {
    const source: MetricSource = { kind: 'field', field: 'customfield_10042', agg: 'sum', filter: { types: ['Assessment'] }, windowOn: 'none' };
    const i = issue({ type: 'Assessment', fields: { customfield_10042: 3 } });
    const r = evaluate(def(source, { label: 'Reading level gain' }), 'm', ctx([i]));
    expect(r.value).toBe(3);
    expect(r.evidence.note).toBe('Added up the Reading level gain number on the 1 Assessment issue that sits directly under this epic, regardless of date.');
  });

  it('no numeric values at all is noData, evidence still lists the matching issues', () => {
    const issues = [withP(null), withP('n/a')];
    const r = evaluate(def(src('sum')), 'm', ctx(issues));
    expect(r).toMatchObject({ value: null, status: 'missing', reason: 'noData' });
    expect(r.evidence.issueKeys).toHaveLength(2);
    expect(r.evidence.jql).toContain('labels in ("enrolment")');
  });

  it('no matching issues is noData', () => {
    expect(evaluate(def(src('sum')), 'm', ctx([])).reason).toBe('noData');
  });

  it('a sum of zeros is a real 0, not a gap', () => {
    const r = evaluate(def(src('sum')), 'm', ctx([withP(0), withP(0)]));
    expect(r).toMatchObject({ value: 0, status: 'ok', reason: null });
  });

  it('ignores values from issues outside filter, window, or direct children', () => {
    const good = withP(5);
    const wrongLabel = issue({ labels: ['other'], fields: { Participants: 100 } });
    const old = withP(100, { created: '2025-01-01T00:00:00.000+0000' });
    const sub = withP(100, { parentKey: 'RB-9' });
    expect(evaluate(def(src('sum')), 'm', ctx([good, wrongLabel, old, sub])).value).toBe(5);
  });
});

describe('evaluate: distinctAssignees', () => {
  const src: MetricSource = { kind: 'distinctAssignees', filter: { types: ['Session'] }, windowOn: 'none' };
  it('counts distinct non-null account ids', () => {
    const issues = [
      issue({ type: 'Session', assigneeAccountId: 'u1' }),
      issue({ type: 'Session', assigneeAccountId: 'u1' }),
      issue({ type: 'Session', assigneeAccountId: 'u2' }),
      issue({ type: 'Session', assigneeAccountId: null }),
      issue({ type: 'Task', assigneeAccountId: 'u3' }),
    ];
    const r = evaluate(def(src), 'm', ctx(issues));
    expect(r.value).toBe(2);
    expect(r.status).toBe('ok');
    expect(r.evidence.issueKeys).toHaveLength(4); // every selected issue, assigned or not
    expect(r.evidence.note).toBe('2 different people are assigned to the 4 Session issues that sit directly under this epic, regardless of date. 1 of them had no assignee, so it was left out.');
  });
  it('nobody assigned is noData', () => {
    const r = evaluate(def(src), 'm', ctx([issue({ type: 'Session' })]));
    expect(r).toMatchObject({ status: 'missing', reason: 'noData', value: null });
  });
  it('no issues is noData', () => {
    expect(evaluate(def(src), 'm', ctx([])).reason).toBe('noData');
  });
});

describe('evaluate: manual', () => {
  const m = (over: Partial<ManualValue> = {}): ManualValue => ({
    value: 42,
    ownerAccountId: 'acc-amara',
    evidenceUrl: 'https://example.org/proof.pdf',
    note: 'from attendance sheet',
    updatedAt: '2026-12-09T13:08:00.000+0530',
    ...over,
  });
  const d = def({ kind: 'manual' }, { label: 'Volunteer hours', unit: 'hours' });

  it('uses the manual value and evidence url', () => {
    const r = evaluate(d, 'm', ctx([]), m());
    expect(r).toMatchObject({ value: 42, status: 'ok', reason: null, unit: 'hours', ownerAccountId: 'acc-amara' });
    expect(r.evidence).toMatchObject({ jql: null, url: 'https://example.org/proof.pdf', issueKeys: [], truncated: false });
    expect(r.evidence.note).toBe('Entered by hand by acc-amara on 2026-12-09, not counted from Jira: from attendance sheet');
  });
  it('names the person who typed it when their name is known', () => {
    const r = evaluate(d, 'm', ctx([]), m({ enteredBy: 'Amara Okafor', note: null }));
    expect(r.evidence.note).toBe('Entered by hand by Amara Okafor on 2026-12-09, not counted from Jira');
  });
  it('accepts a manual value of 0', () => {
    expect(evaluate(d, 'm', ctx([]), m({ value: 0 }))).toMatchObject({ value: 0, status: 'ok' });
  });
  it('null evidence url and note and owner are fine', () => {
    const r = evaluate(d, 'm', ctx([]), m({ evidenceUrl: null, note: null, ownerAccountId: null }));
    expect(r.evidence.url).toBeNull();
    expect(r.evidence.note).toBe('Entered by hand by someone on 2026-12-09, not counted from Jira');
    expect(r.ownerAccountId).toBeNull();
  });
  it('date in the note is the site-local date', () => {
    const r = evaluate(d, 'm', ctx([]), m({ updatedAt: '2026-12-09T20:00:00.000Z' }));
    expect(r.evidence.note).toContain('2026-12-09');
    const ist = evaluate(d, 'm', ctx([], { timezone: 'Asia/Kolkata' }), m({ updatedAt: '2026-12-09T20:00:00.000Z' }));
    expect(ist.evidence.note).toContain('2026-12-10');
  });
  it('absent value is missing/noValue (and keeps no jql)', () => {
    const r = evaluate(d, 'm', ctx([]));
    expect(r).toMatchObject({ value: null, status: 'missing', reason: 'noValue' });
    expect(r.evidence.jql).toBeNull();
  });
  it('non-finite manual value is treated as absent', () => {
    expect(evaluate(d, 'm', ctx([]), m({ value: Number.NaN })).reason).toBe('noValue');
  });
  it('a manual value passed to a non-manual def is ignored', () => {
    const r = evaluate(def(count()), 'm', ctx([issue()]), m());
    expect(r.value).toBe(1);
  });
});

describe('evaluate: unmapped', () => {
  it('undefined def is missing/unmapped with the metric id as label', () => {
    const r = evaluate(undefined, 'children_enrolled', ctx([issue()]));
    expect(r).toMatchObject({
      metricId: 'children_enrolled',
      label: 'children_enrolled',
      value: null,
      status: 'missing',
      reason: 'unmapped',
      unit: null,
    });
    expect(r.evidence).toMatchObject({ jql: null, url: null, issueKeys: [], truncated: false });
  });
});

describe('evidence cap and ordering', () => {
  it('sorts keys by issue number, not lexically', () => {
    const issues = [issue({ key: 'RB-100' }), issue({ key: 'RB-9' }), issue({ key: 'RB-21' }), issue({ key: 'RB-3' })];
    expect(evaluate(def(count()), 'm', ctx(issues)).evidence.issueKeys).toEqual(['RB-3', 'RB-9', 'RB-21', 'RB-100']);
  });

  const many = (n: number) => Array.from({ length: n }, (_, i) => issue({ key: `RB-${1000 + n - i}` }));

  it('exactly the cap is not truncated', () => {
    const r = evaluate(def(count()), 'm', ctx(many(EVIDENCE_KEY_CAP)));
    expect(r.value).toBe(EVIDENCE_KEY_CAP);
    expect(r.evidence.issueKeys).toHaveLength(EVIDENCE_KEY_CAP);
    expect(r.evidence.truncated).toBe(false);
  });

  it('over the cap truncates the keys but not the value', () => {
    const r = evaluate(def(count()), 'm', ctx(many(EVIDENCE_KEY_CAP + 37)));
    expect(r.value).toBe(EVIDENCE_KEY_CAP + 37);
    expect(r.evidence.issueKeys).toHaveLength(EVIDENCE_KEY_CAP);
    expect(r.evidence.truncated).toBe(true);
    expect(r.evidence.issueKeys[0]).toBe('RB-1001'); // lowest numbers kept
  });
});

describe('unclassified', () => {
  const sessions = def(count({ types: ['Session'] }, 'created'));
  const people = def({ kind: 'distinctAssignees', filter: { types: ['Workshop'] }, windowOn: 'none' });
  const manual = def({ kind: 'manual' });

  it('lists direct children no def covers, plus all non-direct descendants', () => {
    const s = issue({ type: 'Session' });
    const w = issue({ type: 'Workshop' });
    const stray = issue({ type: 'Bug' });
    const sub = issue({ type: 'Sub-task', parentKey: s.key });
    const grandchild = issue({ type: 'Session', parentKey: sub.key }); // matches a filter but is not direct
    const r = unclassified([sessions, people], ctx([s, w, stray, sub, grandchild]));
    expect(r.count).toBe(3);
    expect(r.issueKeys).toEqual([stray.key, sub.key, grandchild.key]);
    expect(r.truncated).toBe(false);
  });

  it('a mapped-type issue outside the period is out of scope, not unclassified', () => {
    const old = issue({ type: 'Session', created: '2024-01-01T00:00:00.000+0000' });
    expect(unclassified([sessions], ctx([old])).count).toBe(0);
  });

  it('field defs classify too; manual defs do not', () => {
    const a = issue({ type: 'Assessment' });
    const field = def({ kind: 'field', field: 'x', agg: 'sum', filter: { types: ['Assessment'] }, windowOn: 'none' });
    expect(unclassified([field], ctx([a])).count).toBe(0);
    expect(unclassified([manual], ctx([a])).count).toBe(1);
  });

  it('no defs: everything is unclassified; the epic itself and duplicates are not', () => {
    const a = issue();
    const epic = issue({ key: EPIC, parentKey: null });
    const r = unclassified([], ctx([a, a, epic]));
    expect(r).toEqual({ issueKeys: [a.key], truncated: false, count: 1 });
  });

  it('a catch-all filter classifies every direct child', () => {
    expect(unclassified([def(count())], ctx([issue(), issue({ type: 'Odd' })])).count).toBe(0);
  });

  it('caps keys but reports the full count', () => {
    const issues = Array.from({ length: EVIDENCE_KEY_CAP + 5 }, () => issue({ type: 'Odd' }));
    const r = unclassified([sessions], ctx(issues));
    expect(r.count).toBe(EVIDENCE_KEY_CAP + 5);
    expect(r.issueKeys).toHaveLength(EVIDENCE_KEY_CAP);
    expect(r.truncated).toBe(true);
  });
});

describe('property: evaluate() selects exactly what an independent reference selects', () => {
  const TYPES = ['Task', 'Story', 'Session', 'Assessment'];
  const LABELS = ['a', 'b', 'c', 'Enrolment', 'two words'];
  const CATS: StatusCategory[] = ['new', 'indeterminate', 'done'];
  const DAYS = ['2026-06-29', '2026-06-30', '2026-07-01', '2026-07-02', '2026-08-15', '2026-09-30', '2026-10-01', '2026-10-02'];

  const arbIssue = fc
    .record({
      n: fc.integer({ min: 1, max: 100000 }),
      type: fc.constantFrom(...TYPES, 'task', 'SESSION'),
      cat: fc.constantFrom(...CATS),
      labels: fc.subarray(LABELS),
      createdDay: fc.constantFrom(...DAYS),
      createdTime: fc.constantFrom('00:00:00.000', '12:00:00.000', '23:59:59.999'),
      resolvedDay: fc.option(fc.constantFrom(...DAYS), { nil: null }),
      parent: fc.constantFrom(EPIC, EPIC, EPIC, 'RB-77', null),
      assignee: fc.option(fc.constantFrom('u1', 'u2', 'u3'), { nil: null }),
      points: fc.option(fc.integer({ min: -5, max: 50 }), { nil: null }),
    })
    .map(
      (r): IssueLite => ({
        id: String(r.n),
        key: `RB-${r.n + 1000}`,
        summary: 's',
        type: r.type,
        status: 'x',
        statusCategory: r.cat,
        created: `${r.createdDay}T${r.createdTime}+0000`,
        resolved: r.resolvedDay ? `${r.resolvedDay}T08:00:00.000+0000` : null,
        labels: r.labels,
        assigneeAccountId: r.assignee,
        assigneeName: null,
        parentKey: r.parent,
        fields: { Points: r.points },
      }),
    );

  const arbIssues = fc
    .array(arbIssue, { maxLength: 40 })
    .map((xs) => [...new Map(xs.map((i) => [i.key, i])).values()]);

  const arbFilter = fc.record(
    {
      types: fc.subarray(['task', 'STORY', 'Session', 'Assessment'], { minLength: 1 }),
      statusCategories: fc.subarray(CATS, { minLength: 1 }),
      labelsAny: fc.subarray(LABELS, { minLength: 1 }),
      labelsAll: fc.subarray(LABELS, { minLength: 1 }),
    },
    { requiredKeys: [] },
  );

  const arbWindow = fc.constantFrom('created', 'resolved', 'none') as fc.Arbitrary<'created' | 'resolved' | 'none'>;
  const arbPeriod = fc
    .tuple(fc.constantFrom(...DAYS), fc.integer({ min: 0, max: 5 }))
    .map(([from, len]) => {
      const start = new Date(`${from}T00:00:00Z`);
      const end = new Date(start.getTime() + len * 86400000);
      return resolvePeriod({ kind: 'fixed', from, to: end.toISOString().slice(0, 10) }, '2026-12-09');
    });

  /** Reference predicate: written separately from the engine, working on UTC date prefixes. */
  function reference(i: IssueLite, f: IssueFilter, w: 'created' | 'resolved' | 'none', p: { from: string; toExclusive: string }): boolean {
    if (i.parentKey !== EPIC) return false;
    if (f.types && !f.types.map((t) => t.toLowerCase()).includes(i.type.toLowerCase())) return false;
    if (f.statusCategories && !f.statusCategories.includes(i.statusCategory)) return false;
    if (f.labelsAny && !i.labels.some((l) => f.labelsAny!.includes(l))) return false;
    if (f.labelsAll) for (const l of f.labelsAll) if (!i.labels.includes(l)) return false;
    if (w === 'none') return true;
    const ts = w === 'created' ? i.created : i.resolved;
    if (ts === null) return false;
    const day = ts.slice(0, 10);
    return day >= p.from && day < p.toExclusive;
  }

  const byNumber = (a: string, b: string) => Number(a.split('-')[1]) - Number(b.split('-')[1]);

  it('count: value and evidence.issueKeys equal the reference selection', () => {
    fc.assert(
      fc.property(arbIssues, arbFilter, arbWindow, arbPeriod, fc.constantFrom('parent', 'epicLink') as fc.Arbitrary<'parent' | 'epicLink'>, (issues, filter, windowOn, period, parentJql) => {
        const expected = issues.filter((i) => reference(i, filter, windowOn, period)).map((i) => i.key).sort(byNumber);
        const r = evaluate(def(count(filter, windowOn)), 'm', ctx(issues, { period, parentJql }));
        expect(r.evidence.issueKeys).toEqual(expected);
        expect(r.evidence.truncated).toBe(false);
        if (expected.length === 0) {
          expect(r).toMatchObject({ value: null, status: 'missing', reason: 'noData' });
        } else {
          expect(r).toMatchObject({ value: expected.length, status: 'ok', reason: null });
        }
        // The JQL always carries one clause per present condition and the right epic scope.
        expect(r.evidence.jql!.startsWith(parentJql === 'parent' ? 'parent = RB-1' : '"Epic Link" = RB-1')).toBe(true);
        expect(r.evidence.jql!.includes('created >=')).toBe(windowOn === 'created');
        expect(r.evidence.jql!.includes('resolved >=')).toBe(windowOn === 'resolved');
      }),
      { numRuns: 300 },
    );
  });

  it('field sum and distinctAssignees use the same selection', () => {
    fc.assert(
      fc.property(arbIssues, arbFilter, arbWindow, arbPeriod, (issues, filter, windowOn, period) => {
        const selected = issues.filter((i) => reference(i, filter, windowOn, period));
        const keys = selected.map((i) => i.key).sort(byNumber);

        const nums = selected.map((i) => i.fields.Points).filter((v): v is number => typeof v === 'number');
        const sum = evaluate(def({ kind: 'field', field: 'Points', agg: 'sum', filter, windowOn }), 'm', ctx(issues, { period }));
        expect(sum.evidence.issueKeys).toEqual(keys);
        if (nums.length === 0) expect(sum).toMatchObject({ status: 'missing', reason: 'noData' });
        else expect(sum.value).toBe(nums.reduce((a, b) => a + b, 0));

        const people = new Set(selected.map((i) => i.assigneeAccountId).filter((x) => x !== null));
        const da = evaluate(def({ kind: 'distinctAssignees', filter, windowOn }), 'm', ctx(issues, { period }));
        expect(da.evidence.issueKeys).toEqual(keys);
        if (people.size === 0) expect(da.status).toBe('missing');
        else expect(da.value).toBe(people.size);

        // Same JQL for all three source kinds.
        expect(sum.evidence.jql).toBe(da.evidence.jql);
      }),
      { numRuns: 200 },
    );
  });

  it('unclassified never contains a counted issue and always contains every non-direct issue', () => {
    fc.assert(
      fc.property(arbIssues, arbFilter, (issues, filter) => {
        const u = unclassified([def(count(filter, 'none'))], ctx(issues));
        const listed = new Set(u.issueKeys);
        for (const i of issues) {
          const direct = i.parentKey === EPIC;
          const covered = direct && reference(i, filter, 'none', { from: '', toExclusive: '' });
          expect(listed.has(i.key)).toBe(!covered);
        }
        expect(u.count).toBe(issues.filter((i) => !(i.parentKey === EPIC && reference(i, filter, 'none', { from: '', toExclusive: '' }))).length);
      }),
      { numRuns: 200 },
    );
  });
});
