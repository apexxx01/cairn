import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { EvalContext, IssueFilter, IssueLite, MetricDef, MetricSource, StatusCategory } from '../src/core/contracts';
import { evaluate, jqlFor, selectIssues } from '../src/core/engine';
import { resolvePeriod } from '../src/core/period';
import { METRIC_LIBRARY, PARTICIPANTS_FIELD } from '../src/core/profiles';
import {
  canonicalSource,
  describeMeasureSource,
  describeSource,
  formToSource,
  sameSource,
  scanEpic,
  sourceToForm,
  stemWord,
  suggestMappings,
  validateSource,
  type EpicScan,
} from '../src/core/measures';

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
  return { epicKey: EPIC, issues, period: Q3, siteBaseUrl: SITE, parentJql: 'parent', timezone: 'UTC', ...over };
}

const def = (source: MetricSource, over: Partial<MetricDef> = {}): MetricDef => ({ id: 'm', label: 'Metric', source, ...over });
const emptyScan: EpicScan = { labels: [], types: [], numericFields: [] };

// ---------------------------------------------------------------------------

describe('describeSource', () => {
  it('matches the example sentence', () => {
    const d = def({ kind: 'count', filter: { labelsAny: ['session', 'tutor'], statusCategories: ['done'] }, windowOn: 'resolved' });
    expect(describeSource(d)).toBe('Done items labeled session or tutor, counted by the date they were resolved.');
  });

  it('describes a count with types, created window', () => {
    expect(describeMeasureSource({ kind: 'count', filter: { types: ['Session', 'Task'] }, windowOn: 'created' })).toBe(
      'Session or Task items, counted by the date they were created.',
    );
  });

  it('describes open items, no window', () => {
    expect(describeSource(METRIC_LIBRARY.work_open!)).toBe('Open items, regardless of date.');
  });

  it('describes "all of" labels and the mixed case', () => {
    expect(describeSource(METRIC_LIBRARY.reading_level_gains!)).toBe(
      'Done items labeled assessment and improved, counted by the date they were resolved.',
    );
    expect(describeMeasureSource({ kind: 'count', filter: { labelsAll: ['a'], labelsAny: ['b', 'c'] }, windowOn: 'none' })).toBe(
      'Items labeled a and one of b or c, regardless of date.',
    );
  });

  it('describes a number field, with each aggregate', () => {
    expect(describeSource(METRIC_LIBRARY.children_enrolled!)).toBe('Sum of Participants across items labeled enrolment, counted by the date they were created.');
    const f = (agg: 'avg' | 'max'): MetricSource => ({ kind: 'field', field: 'Pupils', agg, filter: {}, windowOn: 'none' });
    expect(describeMeasureSource(f('avg'))).toBe('Average of Pupils across all items, regardless of date.');
    expect(describeMeasureSource(f('max'))).toBe('Highest value of Pupils across all items, regardless of date.');
  });

  it('describes distinct people', () => {
    expect(describeSource(METRIC_LIBRARY.volunteer_tutors!)).toBe(
      'Different people assigned to done items labeled session, counted by the date they were resolved.',
    );
    expect(describeSource(METRIC_LIBRARY.contributors!)).toBe('Different people assigned to all items, regardless of date.');
  });

  it('describes manual', () => {
    expect(describeSource(def({ kind: 'manual' }))).toBe('Entered by hand. Cairn does not count this from Jira.');
  });

  it('describes odd status combinations in words', () => {
    expect(describeMeasureSource({ kind: 'count', filter: { statusCategories: ['new'] }, windowOn: 'none' })).toBe('To do items, regardless of date.');
    expect(describeMeasureSource({ kind: 'count', filter: { statusCategories: ['done', 'new'] }, windowOn: 'none' })).toBe(
      'To do or done items, regardless of date.',
    );
  });

  it('has a sentence for every library measure, free of em dashes and the British spelling', () => {
    for (const d of Object.values(METRIC_LIBRARY)) {
      const s = describeSource(d);
      expect(s.length).toBeGreaterThan(10);
      expect(s).not.toMatch(/—|–|labelled/);
    }
  });
});

describe('scanEpic', () => {
  it('lists a number field once: the raw id copy of a named field is not a second option', () => {
    const s = scanEpic([issue({ fields: { customfield_10844: 5, Participants: 5 } }), issue({ fields: { customfield_10844: 8, Participants: 8 } })]);
    expect(s.numericFields).toEqual([{ field: 'Participants', count: 2 }]);
  });

  it('counts labels, types and numeric fields, most common first, ties by name', () => {
    const issues = [
      issue({ labels: ['b', 'a'], type: 'Task', fields: { Pupils: 3, Note: 'x', Empty: null } }),
      issue({ labels: ['a'], type: 'Session', fields: { Pupils: 4, Hours: 2 } }),
      issue({ labels: ['a', 'c'], type: 'Task', fields: { Pupils: null, Hours: Number.NaN } }),
      issue({ labels: ['a', 'a'], type: 'Task' }),
    ];
    const s = scanEpic(issues);
    expect(s.labels).toEqual([
      { label: 'a', count: 4 },
      { label: 'b', count: 1 },
      { label: 'c', count: 1 },
    ]);
    expect(s.types).toEqual([
      { type: 'Task', count: 3 },
      { type: 'Session', count: 1 },
    ]);
    expect(s.numericFields).toEqual([
      { field: 'Pupils', count: 2 },
      { field: 'Hours', count: 1 },
    ]);
  });

  it('is empty for no issues', () => {
    expect(scanEpic([])).toEqual(emptyScan);
  });
});

describe('stemWord', () => {
  it('strips common endings but keeps at least four letters', () => {
    expect(stemWord('Sessions')).toBe('session');
    expect(stemWord('enrolled')).toBe('enroll');
    expect(stemWord('enrolment')).toBe('enrol');
    expect(stemWord('tutoring')).toBe('tutor');
    expect(stemWord('gains')).toBe('gain');
    expect(stemWord('bed')).toBe('bed');
    expect(stemWord('class')).toBe('class');
  });
});

// ---------------------------------------------------------------------------

const LIBRARY = METRIC_LIBRARY;
const READING_DEFS = Object.fromEntries(
  ['sessions_delivered', 'children_enrolled', 'volunteer_tutors', 'volunteers_onboarded', 'books_distributed', 'family_workshops', 'reading_level_gains', 'schools_partnered', 'work_completed'].map((id) => [
    id,
    structuredClone(LIBRARY[id]!),
  ]),
);

/** A board that uses none of the default labels. */
function foreignBoard(): IssueLite[] {
  const out: IssueLite[] = [];
  for (let i = 0; i < 6; i++) out.push(issue({ type: 'Session', labels: ['tutoring'], assigneeAccountId: `u${i % 3}`, fields: { Pupils: 5 } }));
  for (let i = 0; i < 4; i++) out.push(issue({ type: 'Task', labels: ['volunteer-signup'], assigneeAccountId: `v${i}`, fields: { Pupils: 2 } }));
  out.push(issue({ type: 'Task', labels: ['misc'], statusCategory: 'new', resolved: null }));
  return out;
}

describe('suggestMappings on a board with none of the default labels', () => {
  const issues = foreignBoard();
  const result = suggestMappings({ issues, defs: READING_DEFS, library: LIBRARY });

  it('proposes the Session issue type for sessions delivered', () => {
    const top = result.sessions_delivered![0]!;
    expect(top.source).toMatchObject({ kind: 'count', filter: { types: ['Session'], statusCategories: ['done'] }, windowOn: 'resolved' });
    expect(top.matches).toBe(6);
    expect(top.confidence).toBe('high');
  });

  it('proposes the volunteer-signup label for volunteers onboarded', () => {
    const top = result.volunteers_onboarded![0]!;
    expect(top.source).toMatchObject({ kind: 'count', filter: { labelsAny: ['volunteer-signup'] } });
    expect(top.matches).toBe(4);
  });

  it('proposes distinct people for the volunteer tutors measure', () => {
    const s = result.volunteer_tutors!;
    expect(s.length).toBeGreaterThan(0);
    for (const x of s) expect(x.source.kind).toBe('distinctAssignees');
    expect(s.some((x) => x.source.kind === 'distinctAssignees' && x.source.filter.labelsAny?.includes('tutoring'))).toBe(true);
  });

  it('proposes the Pupils number field for children enrolled', () => {
    const top = result.children_enrolled![0]!;
    expect(top.source).toMatchObject({ kind: 'field', field: 'Pupils', agg: 'sum', windowOn: 'created' });
    expect(top.matches).toBeGreaterThan(0);
    expect(top.confidence).toBe('low');
  });

  it('does not invent anything for measures the board has nothing for, or for universal measures', () => {
    expect(result.books_distributed).toEqual([]);
    expect(result.family_workshops).toEqual([]);
    expect(result.work_completed).toEqual([]);
  });

  it('every suggestion has matches > 0, at most 3 per measure, best confidence first', () => {
    const rank = { high: 3, medium: 2, low: 1 } as const;
    for (const list of Object.values(result)) {
      expect(list.length).toBeLessThanOrEqual(3);
      for (const s of list) expect(s.matches).toBeGreaterThan(0);
      for (let i = 1; i < list.length; i++) expect(rank[list[i - 1]!.confidence]).toBeGreaterThanOrEqual(rank[list[i]!.confidence]);
    }
  });

  it('is deterministic', () => {
    expect(suggestMappings({ issues, defs: READING_DEFS, library: LIBRARY })).toEqual(result);
  });

  it('never suggests the current mapping, even when it is written differently', () => {
    const current: MetricSource = { kind: 'count', filter: { types: ['session'], statusCategories: ['done'] }, windowOn: 'resolved' };
    const defs = { sessions_delivered: { ...LIBRARY.sessions_delivered!, source: current } };
    const r = suggestMappings({ issues, defs, library: LIBRARY });
    for (const s of r.sessions_delivered!) expect(sameSource(s.source, current)).toBe(false);
    // The label is still offered as an alternative to the type.
    expect(r.sessions_delivered!.some((s) => s.source.kind === 'count' && s.source.filter.labelsAny?.includes('tutoring'))).toBe(false);
  });

  it('leaves out the labels it is told to ignore', () => {
    const board = [issue({ labels: ['cairn-gap', 'session'] }), issue({ labels: ['session-notes'] })];
    const r = suggestMappings({ issues: board, defs: { sessions_delivered: LIBRARY.sessions_delivered! }, library: LIBRARY, ignoreLabels: ['session-notes'] });
    for (const s of r.sessions_delivered!) {
      const labels = s.source.kind === 'manual' ? [] : (s.source.filter.labelsAny ?? []);
      expect(labels).not.toContain('session-notes');
    }
  });
});

describe('suggestMappings with an evaluation context', () => {
  it('only counts direct children and honors the reporting period', () => {
    const inside = issue({ labels: ['tutoring'], type: 'Session' });
    const outsideWindow = issue({ type: 'Session', resolved: '2025-01-05T10:00:00.000+0000' });
    const sub = issue({ type: 'Session', parentKey: 'RB-5' });
    const issues = [inside, outsideWindow, sub];
    const r = suggestMappings({ issues, defs: { sessions_delivered: LIBRARY.sessions_delivered! }, library: LIBRARY, ctx: ctx(issues) });
    expect(r.sessions_delivered![0]!.matches).toBe(1);
  });

  it('suggests counting in any status when nothing on the board is ever done', () => {
    const issues = [1, 2, 3].map(() => issue({ labels: ['session'], statusCategory: 'indeterminate', resolved: null, type: 'Session' }));
    const defs = { sessions_delivered: { ...LIBRARY.sessions_delivered!, source: { kind: 'count', filter: { labelsAny: ['nothing'] }, windowOn: 'none' } as MetricSource } };
    const r = suggestMappings({ issues, defs, library: LIBRARY, ctx: ctx(issues) });
    const top = r.sessions_delivered![0]!;
    expect(top.matches).toBe(3);
    if (top.source.kind === 'count') {
      expect(top.source.filter.statusCategories).toBeUndefined();
      expect(top.source.windowOn).toBe('created');
    }
    expect(top.reason).toMatch(/any status/);
  });

  it('offers the only number field at low confidence when no name matches', () => {
    const issues = [issue({ fields: { Hours: 3 } }), issue({ fields: { Hours: 4 } })];
    const r = suggestMappings({ issues, defs: { children_enrolled: LIBRARY.children_enrolled! }, library: LIBRARY });
    const top = r.children_enrolled![0]!;
    expect(top.source).toMatchObject({ kind: 'field', field: 'Hours' });
    expect(top.confidence).toBe('low');
    expect(top.matches).toBe(2);
  });

  it('has nothing to say about an empty board', () => {
    const r = suggestMappings({ issues: [], defs: READING_DEFS, library: LIBRARY });
    for (const list of Object.values(r)) expect(list).toEqual([]);
  });

  it('uses the sample-style messy labels', () => {
    const issues = [issue({ labels: ['enrollment'], fields: { Participants: 12 } }), issue({ labels: ['sesion'] })];
    const r = suggestMappings({ issues, defs: { children_enrolled: { ...LIBRARY.children_enrolled!, source: { kind: 'manual' } } }, library: LIBRARY });
    expect(r.children_enrolled!.some((s) => s.source.kind === 'field' && s.source.field === 'Participants')).toBe(true);
  });
});

// ---------------------------------------------------------------------------

describe('validateSource', () => {
  const scan: EpicScan = { labels: [], types: [], numericFields: [{ field: 'Pupils', count: 3 }] };
  const good: MetricSource = { kind: 'count', filter: { labelsAny: ['session'] }, windowOn: 'resolved' };

  it('accepts a clean source unchanged', () => {
    expect(validateSource(good, scan)).toEqual({ ok: true, source: good });
  });

  it('trims, dedupes, drops unknown keys and empty lists', () => {
    const r = validateSource(
      { kind: 'count', hack: 1, windowOn: 'created', filter: { labelsAny: [' a ', 'a', 'b'], types: [], evil: true, statusCategories: ['done', 'done'], labelsAll: [] } },
      scan,
    );
    expect(r).toEqual({ ok: true, source: { kind: 'count', filter: { statusCategories: ['done'], labelsAny: ['a', 'b'] }, windowOn: 'created' } });
  });

  it('treats all three status categories as no condition', () => {
    const r = validateSource({ kind: 'count', filter: { statusCategories: ['new', 'indeterminate', 'done'] }, windowOn: 'created' }, scan);
    expect(r).toEqual({ ok: true, source: { kind: 'count', filter: {}, windowOn: 'created' } });
  });

  it('manual drops everything else', () => {
    expect(validateSource({ kind: 'manual', filter: { labelsAny: ['x'] } }, scan)).toEqual({ ok: true, source: { kind: 'manual' } });
  });

  it('rejects junk', () => {
    const bad: unknown[] = [
      null,
      undefined,
      42,
      'count',
      [],
      {},
      { kind: 'nope' },
      { kind: 'count', filter: {}, windowOn: 'tomorrow' },
      { kind: 'count', filter: {} }, // no window
      { kind: 'count', filter: 'x', windowOn: 'created' },
      { kind: 'count', filter: { labelsAny: 'session' }, windowOn: 'created' },
      { kind: 'count', filter: { labelsAny: [1] }, windowOn: 'created' },
      { kind: 'count', filter: { labelsAny: [''] }, windowOn: 'created' },
      { kind: 'count', filter: { labelsAny: ['   '] }, windowOn: 'created' },
      { kind: 'count', filter: { labelsAny: ['two words'] }, windowOn: 'created' },
      { kind: 'count', filter: { labelsAny: ['x'.repeat(256)] }, windowOn: 'created' },
      { kind: 'count', filter: { types: ['x'.repeat(61)] }, windowOn: 'created' },
      { kind: 'count', filter: { types: Array.from({ length: 26 }, (_, i) => `T${i}`) }, windowOn: 'created' },
      { kind: 'count', filter: { statusCategories: ['finished'] }, windowOn: 'created' },
      { kind: 'count', filter: { statusCategories: 'done' }, windowOn: 'created' },
      { kind: 'count', filter: { labelsAny: ['a\nb'] }, windowOn: 'created' },
      { kind: 'field', filter: {}, windowOn: 'created' }, // no field
      { kind: 'field', field: '', filter: {}, windowOn: 'created' },
      { kind: 'field', field: 'Pupils', agg: 'median', filter: {}, windowOn: 'created' },
      { kind: 'field', field: 'Nope', filter: {}, windowOn: 'created' }, // not on the board
      { kind: 'field', field: 5, filter: {}, windowOn: 'created' },
    ];
    for (const b of bad) {
      const r = validateSource(b, scan);
      expect(r.ok, JSON.stringify(b)).toBe(false);
      if (!r.ok) {
        expect(r.message.length).toBeGreaterThan(5);
        expect(r.message).not.toMatch(/—/);
      }
    }
  });

  it('needs a condition for a count or people measure unless it has a date window', () => {
    expect(validateSource({ kind: 'count', filter: {}, windowOn: 'none' }, scan).ok).toBe(false);
    expect(validateSource({ kind: 'distinctAssignees', filter: {}, windowOn: 'none' }, scan).ok).toBe(false);
    expect(validateSource({ kind: 'count', filter: {}, windowOn: 'created' }, scan).ok).toBe(true);
    expect(validateSource({ kind: 'distinctAssignees', filter: { types: ['Task'] }, windowOn: 'none' }, scan).ok).toBe(true);
  });

  it('accepts a field the board has, or one the caller allows, and defaults to sum', () => {
    expect(validateSource({ kind: 'field', field: 'Pupils', filter: {}, windowOn: 'none' }, scan)).toEqual({
      ok: true,
      source: { kind: 'field', field: 'Pupils', agg: 'sum', filter: {}, windowOn: 'none' },
    });
    expect(validateSource({ kind: 'field', field: PARTICIPANTS_FIELD, agg: 'avg', filter: {}, windowOn: 'none' }, scan).ok).toBe(false);
    expect(validateSource({ kind: 'field', field: PARTICIPANTS_FIELD, agg: 'avg', filter: {}, windowOn: 'none' }, scan, { allowFields: [PARTICIPANTS_FIELD] }).ok).toBe(true);
  });

  it('accepts every library source when the library defaults are allowed', () => {
    const allowSources = Object.values(LIBRARY).map((d) => d.source);
    for (const d of Object.values(LIBRARY)) {
      const r = validateSource(d.source, emptyScan, { allowFields: [PARTICIPANTS_FIELD], allowSources });
      expect(r.ok, d.id).toBe(true);
      if (r.ok) expect(sameSource(r.source, d.source)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------

describe('form round trip', () => {
  it('rebuilds every library source exactly (so opening and saving never changes a measure)', () => {
    for (const d of Object.values(LIBRARY)) {
      const back = formToSource(sourceToForm(d.source));
      expect(sameSource(back, d.source), d.id).toBe(true);
    }
  });

  it('keeps "all of" labels as all-of and open status as open', () => {
    const gains = sourceToForm(LIBRARY.reading_level_gains!.source);
    expect(gains).toMatchObject({ labelMode: 'all', labels: ['assessment', 'improved'], status: 'done' });
    const open = sourceToForm(LIBRARY.work_open!.source);
    expect(open.status).toBe('open');
  });

  it('keeps a status the form cannot express, and both kinds of labels', () => {
    const odd: MetricSource = { kind: 'count', filter: { statusCategories: ['new'], labelsAny: ['a'], labelsAll: ['b'] }, windowOn: 'created' };
    const form = sourceToForm(odd);
    expect(form.status).toBe('keep');
    expect(sameSource(formToSource(form), odd)).toBe(true);
  });

  it('switching the label mode merges the kept labels', () => {
    const odd: MetricSource = { kind: 'count', filter: { labelsAny: ['a'], labelsAll: ['b'] }, windowOn: 'created' };
    const asAll = formToSource({ ...sourceToForm(odd), labelMode: 'all' });
    expect(asAll).toEqual({ kind: 'count', filter: { labelsAll: ['b', 'a'] }, windowOn: 'created' });
  });

  it('manual and people forms', () => {
    expect(formToSource(sourceToForm({ kind: 'manual' }))).toEqual({ kind: 'manual' });
    expect(sourceToForm(LIBRARY.volunteer_tutors!.source).how).toBe('people');
    expect(sourceToForm(LIBRARY.children_enrolled!.source)).toMatchObject({ how: 'field', field: 'Participants', agg: 'sum', window: 'created' });
  });
});

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe('property: a custom source selects what Jira search of the same JQL would', () => {
  const TYPES = ['Task', 'Story', 'Session', 'Assessment'];
  const LABELS = ['a', 'b', 'c', 'Enrolment', 'tutoring'];
  const CATS: StatusCategory[] = ['new', 'indeterminate', 'done'];
  const DAYS = ['2026-06-29', '2026-06-30', '2026-07-01', '2026-08-15', '2026-09-30', '2026-10-01'];

  const arbIssue = fc
    .record({
      n: fc.integer({ min: 1, max: 100000 }),
      type: fc.constantFrom(...TYPES, 'task', 'SESSION'),
      cat: fc.constantFrom(...CATS),
      labels: fc.subarray(LABELS),
      createdDay: fc.constantFrom(...DAYS),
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
        created: `${r.createdDay}T12:00:00.000+0000`,
        resolved: r.resolvedDay ? `${r.resolvedDay}T08:00:00.000+0000` : null,
        labels: r.labels,
        assigneeAccountId: r.assignee,
        assigneeName: null,
        parentKey: r.parent,
        fields: { Points: r.points },
      }),
    );
  const arbIssues = fc.array(arbIssue, { maxLength: 40 }).map((xs) => [...new Map(xs.map((i) => [i.key, i])).values()]);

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
  const arbSource: fc.Arbitrary<MetricSource> = fc.oneof(
    fc.record({ kind: fc.constant('count' as const), filter: arbFilter, windowOn: arbWindow }),
    fc.record({ kind: fc.constant('distinctAssignees' as const), filter: arbFilter, windowOn: arbWindow }),
    fc.record({ kind: fc.constant('field' as const), field: fc.constant('Points'), agg: fc.constantFrom('sum' as const, 'avg' as const, 'max' as const), filter: arbFilter, windowOn: arbWindow }),
  );
  const arbPeriod = fc.constantFrom(...DAYS).chain((from) =>
    fc.integer({ min: 0, max: 60 }).map((len) => {
      const end = new Date(new Date(`${from}T00:00:00Z`).getTime() + len * 86400000);
      return resolvePeriod({ kind: 'fixed', from, to: end.toISOString().slice(0, 10) }, '2026-12-09');
    }),
  );

  /** The JQL-equivalent oracle, written separately from the engine (same shape as test/engine.test.ts). */
  function oracle(i: IssueLite, f: IssueFilter, w: 'created' | 'resolved' | 'none', p: { from: string; toExclusive: string }): boolean {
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

  it('a validated source counts exactly the oracle selection, and its JQL names the same conditions', () => {
    fc.assert(
      fc.property(arbIssues, arbSource, arbPeriod, (issues, source, period) => {
        if (source.kind === 'manual') return;
        const v = validateSource(source, { labels: [], types: [], numericFields: [{ field: 'Points', count: 1 }] }, { allowSources: [source] });
        expect(v.ok).toBe(true);
        if (!v.ok || v.source.kind === 'manual') return;
        const c = ctx(issues, { period });
        const expected = issues.filter((i) => oracle(i, v.source.kind === 'manual' ? {} : v.source.filter, v.source.kind === 'manual' ? 'none' : v.source.windowOn, period));
        expect(selectIssues(v.source, c).map((i) => i.key).sort()).toEqual(expected.map((i) => i.key).sort());
        if (v.source.kind === 'count') {
          const r = evaluate(def(v.source), 'm', c);
          if (expected.length === 0) expect(r.status).toBe('missing');
          else expect(r.value).toBe(expected.length);
        }
        const jql = jqlFor(v.source, c);
        expect(jql.includes('issuetype in')).toBe(!!v.source.filter.types);
        expect(jql.includes('statusCategory in')).toBe(!!v.source.filter.statusCategories);
        expect(jql.includes('labels in')).toBe(!!v.source.filter.labelsAny);
      }),
      { numRuns: 300 },
    );
  });

  it('the form round trip never changes which issues a source selects', () => {
    fc.assert(
      fc.property(arbIssues, arbSource, arbPeriod, (issues, source, period) => {
        const back = formToSource(sourceToForm(source));
        expect(sameSource(back, source)).toBe(true);
        if (source.kind === 'manual' || back.kind === 'manual') return;
        const c = ctx(issues, { period });
        expect(selectIssues(back, c).map((i) => i.key)).toEqual(selectIssues(source, c).map((i) => i.key));
      }),
      { numRuns: 200 },
    );
  });

  it('every suggestion evaluates to a real number and its matches equal the selection', () => {
    fc.assert(
      fc.property(arbIssues, arbPeriod, (issues, period) => {
        const c = ctx(issues, { period });
        const r = suggestMappings({ issues, defs: READING_DEFS, library: LIBRARY, ctx: c });
        for (const [id, list] of Object.entries(r)) {
          expect(list.length).toBeLessThanOrEqual(3);
          for (const s of list) {
            expect(s.matches).toBeGreaterThan(0);
            if (s.source.kind === 'manual') throw new Error('manual suggested');
            const res = evaluate({ ...READING_DEFS[id]!, source: s.source }, id, c);
            expect(res.status).toBe('ok');
            expect(selectIssues(s.source, c).length).toBe(s.matches);
            expect(sameSource(s.source, READING_DEFS[id]!.source)).toBe(false);
            expect(validateSource(s.source, scanEpic(issues), { allowFields: ['Points'] }).ok || s.source.kind === 'field').toBe(true);
          }
        }
      }),
      { numRuns: 100 },
    );
  });

  it('canonicalSource ignores order, duplicates and empty lists', () => {
    const a: MetricSource = { kind: 'count', filter: { labelsAny: ['b', 'a', 'a'], types: ['Task'], labelsAll: [] }, windowOn: 'none' };
    const b: MetricSource = { kind: 'count', filter: { labelsAny: ['a', 'b'], types: ['task'] }, windowOn: 'none' };
    expect(canonicalSource(a)).toBe(canonicalSource(b));
    expect(canonicalSource({ kind: 'count', filter: { labelsAny: ['A'] }, windowOn: 'none' })).not.toBe(canonicalSource({ kind: 'count', filter: { labelsAny: ['a'] }, windowOn: 'none' }));
  });
});
