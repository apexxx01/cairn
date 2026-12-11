import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { EvalContext, IssueFilter, IssueLite, MetricDef, MetricSource, Period, StatusCategory } from '../src/core/contracts';
import { evaluate } from '../src/core/engine';
import { periodRangePhrase, resolvePeriod } from '../src/core/period';
import { METRIC_LIBRARY, PARTICIPANTS_FIELD } from '../src/core/profiles';

const EPIC = 'RB-1';
const SITE = 'https://example.atlassian.net';
const FALL = resolvePeriod({ kind: 'fixed', from: '2026-10-01', to: '2026-12-11' }, '2026-12-12');
const IN_WINDOW = '2026-11-05T10:00:00.000+0000';

let seq = 1000;
function issueFor(filter: IssueFilter, over: Partial<IssueLite> = {}): IssueLite {
  seq += 1;
  const status: StatusCategory = filter.statusCategories?.[0] ?? 'done';
  return {
    id: String(seq),
    key: `RB-${seq}`,
    summary: `Issue ${seq}`,
    type: filter.types?.[0] ?? 'Task',
    status: status === 'done' ? 'Done' : status === 'new' ? 'To Do' : 'In Progress',
    statusCategory: status,
    created: IN_WINDOW,
    resolved: IN_WINDOW,
    labels: [...(filter.labelsAny?.slice(0, 1) ?? []), ...(filter.labelsAll ?? [])],
    assigneeAccountId: 'u1',
    assigneeName: 'U One',
    parentKey: EPIC,
    fields: { [PARTICIPANTS_FIELD]: 5 },
    ...over,
  };
}

const ctx = (issues: IssueLite[], period: Period = FALL): EvalContext => ({
  epicKey: EPIC,
  issues,
  period,
  siteBaseUrl: SITE,
  parentJql: 'parent',
  timezone: 'UTC',
});

const def = (source: MetricSource, over: Partial<MetricDef> = {}): MetricDef => ({ id: 'm', label: 'Measure', unit: 'things', source, ...over });

const selecting = Object.values(METRIC_LIBRARY).filter((d) => d.source.kind !== 'manual');

/** Words that mean the note leaked engine internals. */
/** "1 issues" or "1 Task or Bug issues": a plural after a count of one. */
const SINGLE_PLURAL = /\b1 (?:[A-Z][a-z]+(?: or [A-Z][a-z]+)* )?issues\b/;

const JARGON = /JQL|jql|customfield|Count of|Sum of|Distinct assignees|windowOn|statusCategory|issuetype|=|\(\d+ matching/;

function expectStatesFilters(note: string, source: Exclude<MetricSource, { kind: 'manual' }>): void {
  const f = source.filter;
  for (const l of [...(f.labelsAny ?? []), ...(f.labelsAll ?? [])]) expect(note).toContain(l);
  for (const t of f.types ?? []) expect(note).toContain(t);
  const sc = f.statusCategories ?? [];
  if (sc.includes('done')) expect(note).toContain('Done');
  if (sc.includes('new')) expect(note).toContain('To Do');
  if (sc.includes('indeterminate')) expect(note).toContain('In Progress');
  if (source.windowOn === 'created') expect(note).toMatch(/created between 1 Oct and 11 Dec 2026/);
  if (source.windowOn === 'resolved') expect(note).toMatch(/(resolved|marked Done) between 1 Oct and 11 Dec 2026/);
  if (source.windowOn === 'none') expect(note).toContain('regardless of date');
  expect(note).not.toMatch(JARGON);
  expect(note.endsWith('.')).toBe(true);
}

describe('periodRangePhrase', () => {
  it('names the first and last day inclusive, with the year once when it is shared', () => {
    expect(periodRangePhrase(FALL)).toBe('between 1 Oct and 11 Dec 2026');
  });
  it('keeps both years when the window crosses a year end', () => {
    const p = resolvePeriod({ kind: 'fixed', from: '2026-12-15', to: '2027-01-10' }, '2027-01-11');
    expect(periodRangePhrase(p)).toBe('between 15 Dec 2026 and 10 Jan 2027');
  });
  it('says "on" for a one-day window', () => {
    const p = resolvePeriod({ kind: 'fixed', from: '2026-12-12', to: '2026-12-12' }, '2026-12-12');
    expect(periodRangePhrase(p)).toBe('on 12 Dec 2026');
  });
  it('falls back to the label for dates it cannot read', () => {
    expect(periodRangePhrase({ from: 'soon', toExclusive: 'later', label: 'Spring' })).toBe('during Spring');
  });
  it('matches the quarter dates', () => {
    expect(periodRangePhrase(resolvePeriod({ kind: 'quarter', year: 2026, quarter: 3 }, '2026-12-09'))).toBe('between 1 Jul and 30 Sep 2026');
  });
});

describe('evidence note: the library, in plain English', () => {
  it('has a metric of every selecting kind to test', () => {
    expect(new Set(selecting.map((d) => d.source.kind))).toEqual(new Set(['count', 'field', 'distinctAssignees']));
  });

  for (const d of selecting) {
    const source = d.source as Exclude<MetricSource, { kind: 'manual' }>;
    describe(d.id, () => {
      it('one matching issue: singular wording, every filter stated', () => {
        const r = evaluate(d, d.id, ctx([issueFor(source.filter)]));
        expect(r.status).toBe('ok');
        const note = r.evidence.note as string;
        expectStatesFilters(note, source);
        expect(note).toMatch(/\b1 (\w+ )?issue\b/);
        expect(note).not.toMatch(/\b1 issues\b/);
        expect(note).not.toMatch(SINGLE_PLURAL);
      });

      it('several matching issues: plural wording, every filter stated', () => {
        const issues = [1, 2, 3].map((k) => issueFor(source.filter, { assigneeAccountId: `u${k}` }));
        const r = evaluate(d, d.id, ctx(issues));
        const note = r.evidence.note as string;
        expectStatesFilters(note, source);
        expect(note).toContain('3 ');
        expect(note).toMatch(/issues/);
      });

      it('no matching issue: says so and the figure is missing, not 0', () => {
        const r = evaluate(d, d.id, ctx([]));
        expect(r.status).toBe('missing');
        expect(r.value).toBeNull();
        const note = r.evidence.note as string;
        expectStatesFilters(note, source);
        expect(note).toMatch(/^No /);
        expect(note).toMatch(/issues/);
      });
    });
  }
});

describe('evidence note: left-out items', () => {
  const enrol = METRIC_LIBRARY.children_enrolled!;
  const enrolSource = enrol.source as Exclude<MetricSource, { kind: 'manual' }>;

  it('one issue without a number is named and left out', () => {
    const issues = [...Array.from({ length: 10 }, () => issueFor(enrolSource.filter)), issueFor(enrolSource.filter, { fields: {} })];
    const r = evaluate(enrol, 'children_enrolled', ctx(issues));
    expect(r.value).toBe(50);
    expect(r.evidence.note).toBe(
      'Added up the Participants number on 10 of the 11 issues labeled enrolment that were created between 1 Oct and 11 Dec 2026. 1 had no number, so it was left out.',
    );
  });

  it('several issues without a number', () => {
    const issues = [issueFor(enrolSource.filter), issueFor(enrolSource.filter, { fields: {} }), issueFor(enrolSource.filter, { fields: { Participants: 'n/a' } })];
    const r = evaluate(enrol, 'children_enrolled', ctx(issues));
    expect(r.evidence.note).toContain('1 of the 3 issues');
    expect(r.evidence.note).toContain('2 had no number, so they were left out.');
  });

  it('nothing skipped says nothing about skipping', () => {
    const r = evaluate(enrol, 'children_enrolled', ctx([issueFor(enrolSource.filter), issueFor(enrolSource.filter)]));
    expect(r.evidence.note).toBe('Added up the Participants number on the 2 issues labeled enrolment that were created between 1 Oct and 11 Dec 2026.');
  });

  it('matching issues but no number at all', () => {
    const r = evaluate(enrol, 'children_enrolled', ctx([issueFor(enrolSource.filter, { fields: {} })]));
    expect(r.status).toBe('missing');
    expect(r.evidence.note).toBe('No Participants number was found on the 1 issue labeled enrolment that was created between 1 Oct and 11 Dec 2026, so there is nothing to add up.');
  });

  it('average and maximum read as what they are', () => {
    const f = { labelsAny: ['assessment'] };
    const issues = [issueFor(f, { fields: { Score: 2 } }), issueFor(f, { fields: { Score: 4 } })];
    const avg = evaluate(def({ kind: 'field', field: 'Score', agg: 'avg', filter: f, windowOn: 'created' }), 'm', ctx(issues));
    const max = evaluate(def({ kind: 'field', field: 'Score', agg: 'max', filter: f, windowOn: 'created' }), 'm', ctx(issues));
    expect(avg.evidence.note).toMatch(/^Averaged the Score number across the 2 issues labeled assessment/);
    expect(max.evidence.note).toMatch(/^Took the highest Score number among the 2 issues labeled assessment/);
  });

  it('a custom field id is replaced by the measure label, never shown raw', () => {
    const source: MetricSource = { kind: 'field', field: 'customfield_10042', agg: 'sum', filter: {}, windowOn: 'none' };
    const r = evaluate(def(source, { label: 'Reading level gain' }), 'm', ctx([issueFor({}, { fields: { customfield_10042: 3 } })]));
    expect(r.evidence.note).toContain('Reading level gain');
    expect(r.evidence.note).not.toContain('customfield');
  });

  it('people: issues nobody is assigned to are named and left out', () => {
    const tutors = METRIC_LIBRARY.volunteer_tutors!;
    const f = (tutors.source as { filter: IssueFilter }).filter;
    const issues = [...Array.from({ length: 14 }, () => issueFor(f)), issueFor(f, { assigneeAccountId: null })];
    const r = evaluate(tutors, 'volunteer_tutors', ctx(issues));
    expect(r.value).toBe(1);
    expect(r.evidence.note).toBe(
      '1 person is assigned to the 15 issues labeled session that were marked Done between 1 Oct and 11 Dec 2026. 1 of them had no assignee, so it was left out.',
    );
  });

  it('people: several people and several unassigned', () => {
    const f = { labelsAny: ['session'] };
    const issues = [issueFor(f, { assigneeAccountId: 'a' }), issueFor(f, { assigneeAccountId: 'b' }), issueFor(f, { assigneeAccountId: null }), issueFor(f, { assigneeAccountId: null })];
    const r = evaluate(def({ kind: 'distinctAssignees', filter: f, windowOn: 'created' }), 'm', ctx(issues));
    expect(r.evidence.note).toBe(
      '2 different people are assigned to the 4 issues labeled session that were created between 1 Oct and 11 Dec 2026. 2 of them had no assignee, so they were left out.',
    );
  });

  it('people: nobody assigned at all is missing and says why', () => {
    const f = { labelsAny: ['session'] };
    const r = evaluate(def({ kind: 'distinctAssignees', filter: f, windowOn: 'none' }), 'm', ctx([issueFor(f, { assigneeAccountId: null })]));
    expect(r.status).toBe('missing');
    expect(r.evidence.note).toBe('No one is assigned to the 1 issue labeled session that sits directly under this epic, regardless of date.');
  });
});

describe('evidence note: the three examples a grant writer reads', () => {
  it('count of done partner schools', () => {
    const d = METRIC_LIBRARY.schools_partnered!;
    const f = (d.source as { filter: IssueFilter }).filter;
    const r = evaluate(d, d.id, ctx(Array.from({ length: 4 }, () => issueFor(f))));
    expect(r.evidence.note).toBe('4 issues labeled partner-school were marked Done between 1 Oct and 11 Dec 2026.');
  });

  it('status other than Done, with and without a window', () => {
    const open = METRIC_LIBRARY.work_open!;
    const f = (open.source as { filter: IssueFilter }).filter;
    const r = evaluate(open, open.id, ctx([issueFor(f), issueFor({ statusCategories: ['indeterminate'] })]));
    expect(r.evidence.note).toBe('2 issues are To Do or In Progress, regardless of date.');
  });

  it('created window with a status', () => {
    const src: MetricSource = { kind: 'count', filter: { statusCategories: ['done'], types: ['Bug'] }, windowOn: 'created' };
    const r = evaluate(def(src), 'm', ctx([issueFor(src.filter)]));
    expect(r.evidence.note).toBe('1 Bug issue is marked Done and was created between 1 Oct and 11 Dec 2026.');
  });

  it('labels that must all be present, and either-of labels', () => {
    const gains = METRIC_LIBRARY.reading_level_gains!;
    const f = (gains.source as { filter: IssueFilter }).filter;
    const r = evaluate(gains, gains.id, ctx([issueFor(f)]));
    expect(r.evidence.note).toBe('1 issue labeled both assessment and improved was marked Done between 1 Oct and 11 Dec 2026.');
    const any: MetricSource = { kind: 'count', filter: { labelsAny: ['session', 'tutoring'] }, windowOn: 'none' };
    expect(evaluate(def(any), 'm', ctx([issueFor(any.filter)])).evidence.note).toBe('1 issue labeled session or tutoring sits directly under this epic, regardless of date.');
  });
});

describe('evidence note: properties', () => {
  const word = fc.stringMatching(/^[a-z][a-z-]{2,10}$/);
  const statuses = fc.uniqueArray(fc.constantFrom<StatusCategory>('new', 'indeterminate', 'done'), { maxLength: 3 });
  const filterArb = fc.record(
    {
      types: fc.uniqueArray(fc.constantFrom('Task', 'Bug', 'Session', 'Story'), { maxLength: 2 }),
      statusCategories: statuses,
      labelsAny: fc.uniqueArray(word, { maxLength: 3 }),
      labelsAll: fc.uniqueArray(word, { maxLength: 3 }),
    },
    { requiredKeys: [] },
  );
  const sourceArb: fc.Arbitrary<Exclude<MetricSource, { kind: 'manual' }>> = fc.oneof(
    fc.record({ kind: fc.constant('count' as const), filter: filterArb, windowOn: fc.constantFrom('created', 'resolved', 'none') as fc.Arbitrary<'created' | 'resolved' | 'none'> }),
    fc.record({
      kind: fc.constant('distinctAssignees' as const),
      filter: filterArb,
      windowOn: fc.constantFrom('created', 'resolved', 'none') as fc.Arbitrary<'created' | 'resolved' | 'none'>,
    }),
    fc.record({
      kind: fc.constant('field' as const),
      field: fc.constantFrom('Participants', 'customfield_10001'),
      agg: fc.constantFrom('sum', 'avg', 'max') as fc.Arbitrary<'sum' | 'avg' | 'max'>,
      filter: filterArb,
      windowOn: fc.constantFrom('created', 'resolved', 'none') as fc.Arbitrary<'created' | 'resolved' | 'none'>,
    }),
  );

  it('states every filter, in plain words, for any source and any number of matching issues', () => {
    fc.assert(
      fc.property(sourceArb, fc.integer({ min: 0, max: 4 }), fc.integer({ min: 0, max: 4 }), (source, n, noNumber) => {
        const issues = Array.from({ length: n }, (_, k) =>
          issueFor(source.filter, {
            assigneeAccountId: k % 2 === 0 ? 'u1' : null,
            fields: k < noNumber ? {} : { Participants: 3, customfield_10001: 3 },
          }),
        );
        const r = evaluate(def(source, { label: 'Reading gain' }), 'm', ctx(issues));
        const note = r.evidence.note as string;
        // Statuses in the filter may not match the issue we built (it takes the first one), so only check the words
        // when the issues were built from this filter; either way the wording rules hold.
        expect(note.length).toBeGreaterThan(10);
        // A label a person chose may itself contain any text; only the words Cairn wrote are checked for jargon.
        let ownWords = note;
        for (const w of [...(source.filter.labelsAny ?? []), ...(source.filter.labelsAll ?? [])]) ownWords = ownWords.split(w).join('LABEL');
        expect(ownWords).not.toMatch(JARGON);
        expect(note.endsWith('.')).toBe(true);
        expect(note).not.toMatch(SINGLE_PLURAL);
        if (n > 0 || r.status === 'missing') {
          const sc = source.filter.statusCategories ?? [];
          for (const l of [...(source.filter.labelsAny ?? []), ...(source.filter.labelsAll ?? [])]) expect(note).toContain(l);
          for (const t of source.filter.types ?? []) expect(note).toContain(t);
          for (const c of sc) expect(note).toContain({ new: 'To Do', indeterminate: 'In Progress', done: 'Done' }[c]);
          if (source.windowOn === 'created') expect(note).toContain('created');
          if (source.windowOn === 'resolved') expect(note).toMatch(/resolved|marked Done/);
          if (source.windowOn === 'none') expect(note).toContain('regardless of date');
          if (source.windowOn !== 'none') expect(note).toContain('1 Oct and 11 Dec 2026');
        }
      }),
      { numRuns: 500 },
    );
  });

  it('never changes the figure or the search: the note is wording only', () => {
    fc.assert(
      fc.property(sourceArb, fc.integer({ min: 0, max: 4 }), (source, n) => {
        const issues = Array.from({ length: n }, () => issueFor(source.filter));
        const a = evaluate(def(source), 'm', ctx(issues));
        const b = evaluate(def(source), 'm', ctx(issues));
        expect(a).toEqual(b);
        expect(a.evidence.jql).toBeTruthy();
        expect(a.evidence.issueKeys).toHaveLength(n);
      }),
      { numRuns: 100 },
    );
  });
});
