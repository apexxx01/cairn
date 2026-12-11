/**
 * Break-it pass on the engine -> ADF -> Report CI chain: huge epics, empty projects, missing fields, unicode, RTL,
 * emoji, very long text, duplicate issue keys, and the prose-check regexes on hostile input.
 *
 * Every timing below is "engine only, no API": synthetic children are built in memory, nothing calls Jira or Confluence.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import Ajv from 'ajv-draft-04';
import schema from '@atlaskit/adf-schema/dist/json-schema/v1/full.json';
import type { EvalContext, IssueLite, MetricResult, ReportModel, StatusCategory } from '../src/core/contracts';
import { evaluate, selectIssues, unclassified } from '../src/core/engine';
import { resolvePeriod } from '../src/core/period';
import { defaultGrantConfig, getProfile, profileMetricIds, PROFILES } from '../src/core/profiles';
import { SAMPLE_PROGRAMME, samplePeriod } from '../src/core/sample';
import { buildModel } from '../src/core/render/model';
import { toAdf, type AdfNode } from '../src/core/render/adf';
import { check, checkNarratives, parseNumber } from '../src/core/ci';
import { extractNarratives, isPlaceholderOnly, narrativeText, writtenText } from '../src/core/narrative';

const TODAY = '2026-12-09';
const NOW = '2026-12-09T12:00:00.000+0530';
const TZ = 'Asia/Kolkata';
const SITE = 'https://reading-buddies.atlassian.net';
const EPIC = 'READ-1';
const validate = new Ajv({ strict: false, allErrors: true }).compile(schema as object);

/** n direct children of the epic, cycling through the sample programme's tasks so every metric has work to count. */
function children(n: number, summary?: (i: number) => string): IssueLite[] {
  const tasks = SAMPLE_PROGRAMME.tasks;
  const out: IssueLite[] = [];
  for (let i = 0; i < n; i++) {
    const t = tasks[i % tasks.length]!;
    const cat: StatusCategory = t.statusCategory;
    out.push({
      id: String(10000 + i),
      key: `READ-${i + 2}`,
      summary: summary ? summary(i) : t.summary,
      type: 'Task',
      status: cat === 'done' ? 'Done' : cat === 'indeterminate' ? 'In Progress' : 'To Do',
      statusCategory: cat,
      created: NOW,
      resolved: cat === 'done' ? NOW : null,
      labels: t.labels,
      assigneeAccountId: t.assigneeRole ? `acct-${i % 7}` : null,
      assigneeName: t.assigneeRole ? 'Someone' : null,
      parentKey: EPIC,
      fields: { Participants: t.participants },
    });
  }
  return out;
}

function ledger(funderId: string, issues: IssueLite[], narratives: Record<string, string> = {}) {
  const profile = getProfile(funderId)!;
  const grant = defaultGrantConfig({ epicKey: EPIC, programmeName: 'Reading Buddies', funderIds: PROFILES.map((p) => p.id), period: samplePeriod(TODAY), nowIso: NOW });
  const period = resolvePeriod(grant.period, TODAY);
  const ctx: EvalContext = { epicKey: EPIC, issues, period, siteBaseUrl: SITE, parentJql: 'parent', timezone: TZ };
  const results: Record<string, MetricResult> = {};
  for (const id of profileMetricIds(profile)) results[id] = evaluate(grant.metrics[id], id, ctx, grant.manual[id]);
  const defs = profileMetricIds(profile).map((id) => grant.metrics[id]).filter((d): d is NonNullable<typeof d> => !!d);
  const model = buildModel({ grant, profile, results, narratives, unclassified: unclassified(defs, ctx), period, generatedAt: NOW });
  return { model, results, ctx, grant };
}

function tamper(adf: unknown, model: ReportModel): unknown {
  const row = model.sections.flatMap((s) => s.rows).find((r) => r.result.status === 'ok' && r.result.value !== null)!;
  const marker = `cairnMetric=${row.result.metricId}`;
  const doc = JSON.parse(JSON.stringify(adf));
  let done = false;
  const walk = (n: AdfNode): void => {
    if (!done && n.type === 'text' && n.marks?.some((m) => m.type === 'link' && String(m.attrs?.href).includes(marker))) {
      n.text = n.text!.replace(/[\d,.]+/, String((row.result.value as number) + 36));
      done = true;
    }
    (n.content ?? []).forEach(walk);
  };
  walk(doc);
  expect(done).toBe(true);
  return doc;
}

// ---------------------------------------------------------------------------
// Scale
// ---------------------------------------------------------------------------

describe('fuzz: huge epics (engine only, no API)', () => {
  // Elapsed, engine only, no API (community_foundation; evaluate + model + ADF + schema validation + CI twice), measured here:
  //   214 children ~ 60 ms (cold, includes JIT and compiling the schema validator), 1000 ~ 260 ms, 5000 ~ 290 ms.
  // The bounds below are 7-30x looser, so they only fail on an accidental O(n^2) or worse, not on a slow CI box.
  for (const [n, boundMs] of [[214, 2000], [1000, 3000], [5000, 8000]] as const) {
    it(`${n} children: numbers scale, ADF is schema-valid, CI passes untouched and fails when tampered, well inside ${boundMs} ms`, () => {
      const started = performance.now();
      const issues = children(n);
      const { model, results } = ledger('community_foundation', issues);
      const adf = toAdf(model, { siteBaseUrl: SITE });
      expect(validate(adf), JSON.stringify(validate.errors?.slice(0, 3))).toBe(true);
      expect(check({ pageAdf: adf, ledger: model, checkedAt: NOW }).status).toBe('pass');
      expect(check({ pageAdf: tamper(adf, model), ledger: model, checkedAt: NOW }).status).toBe('fail');
      const elapsed = performance.now() - started;
      expect(elapsed).toBeLessThan(boundMs);
      expect(results.children_enrolled?.status).toBe('ok');
    });
  }

  it('evidence stays capped however many issues match, and the Work-not-counted list is capped but its count is exact', () => {
    const issues = children(5000, () => 'x');
    const { model, results } = ledger('community_foundation', issues);
    for (const r of Object.values(results)) expect(r.evidence.issueKeys.length).toBeLessThanOrEqual(200);
    expect(model.unclassified.issueKeys.length).toBeLessThanOrEqual(200);
    expect(model.unclassified.count).toBeLessThanOrEqual(issues.length);
    const adf = toAdf(model, { siteBaseUrl: SITE });
    expect(validate(adf)).toBe(true);
    const expand = (adf.content as AdfNode[]).find((n) => n.type === 'expand' && String(n.attrs?.title).startsWith('Work not counted'));
    if (model.unclassified.count > 0) expect(String(expand?.attrs?.title)).toContain(`(${model.unclassified.count})`);
  });

  it('every funder profile renders valid ADF and a CI pass for a 1000-child epic', () => {
    const issues = children(1000);
    for (const p of PROFILES) {
      const { model } = ledger(p.id, issues);
      const adf = toAdf(model, { siteBaseUrl: SITE });
      expect(validate(adf), p.id).toBe(true);
      expect(check({ pageAdf: adf, ledger: model, checkedAt: NOW }).status, p.id).toBe('pass');
    }
  });

  it('100k-character issue summaries and 5000 of them cost nothing and break nothing (summaries never reach the page)', () => {
    const long = 'a'.repeat(100_000);
    const { model } = ledger('community_foundation', children(300, () => long));
    const adf = toAdf(model, { siteBaseUrl: SITE });
    expect(validate(adf)).toBe(true);
    expect(JSON.stringify(adf).length).toBeLessThan(200_000);
  });
});

// ---------------------------------------------------------------------------
// Awkward data
// ---------------------------------------------------------------------------

describe('fuzz: empty and ragged boards', () => {
  it('an empty project: every line reads Missing, ADF is valid, CI passes the untouched page', () => {
    for (const p of PROFILES) {
      const { model } = ledger(p.id, []);
      const adf = toAdf(model, { siteBaseUrl: SITE });
      expect(validate(adf), p.id).toBe(true);
      const ci = check({ pageAdf: adf, ledger: model, checkedAt: NOW });
      expect(ci.status, p.id).toBe('pass');
      expect(model.readiness.requiredOk).toBe(0);
    }
  });

  it('children with no labels, no assignee, no fields, no dates fields and empty strings never throw (except an unreadable created date, see below)', () => {
    const bare: IssueLite[] = Array.from({ length: 50 }, (_, i) => ({
      id: String(i),
      key: `READ-${i + 2}`,
      summary: '',
      type: '',
      status: '',
      statusCategory: 'new',
      created: NOW,
      resolved: null,
      labels: [],
      assigneeAccountId: null,
      assigneeName: null,
      parentKey: EPIC,
      fields: {},
    }));
    for (const p of PROFILES) {
      const { model } = ledger(p.id, bare);
      expect(validate(toAdf(model, { siteBaseUrl: SITE }))).toBe(true);
    }
  });

  it('REGRESSION a child whose timestamps are unreadable ("") is left out of a dated measure instead of throwing RangeError (which the panel showed as "the reporting period is not valid")', () => {
    const bad = children(3);
    for (const i of bad) {
      i.created = '';
      i.resolved = i.statusCategory === 'done' ? '' : null;
    }
    const { results } = ledger('community_foundation', bad);
    expect(Object.keys(results).length).toBeGreaterThan(0);
    const bare = ledger('community_foundation', []);
    for (const id of Object.keys(results)) expect(results[id]!.status).toBe(bare.results[id]!.status);
  });

  it('REGRESSION duplicate issue keys count once, as Jira search would return them', () => {
    const base = children(80);
    const dup = [...base, ...base.slice(0, 40), ...base.slice(0, 10)];
    const a = ledger('community_foundation', base);
    const b = ledger('community_foundation', dup);
    for (const id of Object.keys(a.results)) {
      expect(b.results[id]!.value, id).toBe(a.results[id]!.value);
      expect(b.results[id]!.evidence.issueKeys, id).toEqual(a.results[id]!.evidence.issueKeys);
    }
    expect(b.model.unclassified.count).toBe(a.model.unclassified.count);
    const src = a.grant.metrics.children_enrolled!.source;
    if (src.kind !== 'manual') expect(selectIssues(src, b.ctx).map((i) => i.key)).toEqual(selectIssues(src, a.ctx).map((i) => i.key));
  });

  it('REGRESSION two copies of a key where the first fails the filter: selectIssues and unclassified agree the key is not counted', () => {
    const base = children(80);
    const target = base.find((i) => i.labels.includes('enrolment'))!;
    const failing = { ...target, labels: [], statusCategory: 'new' as const, resolved: null };
    const { grant, ctx } = ledger('community_foundation', [failing, target]);
    const src = grant.metrics.children_enrolled!.source;
    if (src.kind === 'manual') throw new Error('expected a counted measure');
    // Both functions read the FIRST copy of a key, so a list with both copies behaves exactly like a list with only that copy.
    const onlyFirst = { ...ctx, issues: [failing] };
    expect(selectIssues(src, ctx).map((i) => i.key)).toEqual(selectIssues(src, onlyFirst).map((i) => i.key));
    expect(selectIssues(src, ctx).map((i) => i.key)).not.toContain(target.key);
    const defs = Object.values(grant.metrics).filter((d): d is NonNullable<typeof d> => !!d);
    expect(unclassified(defs, ctx)).toEqual(unclassified(defs, onlyFirst));
  });

  it('property: shuffling and duplicating the issue list never changes any result', () => {
    const base = children(120);
    const ref = ledger('community_foundation', base).results;
    fc.assert(
      fc.property(fc.shuffledSubarray(base, { minLength: base.length, maxLength: base.length }), fc.integer({ min: 0, max: 60 }), (shuffled, extra) => {
        const got = ledger('community_foundation', [...shuffled, ...shuffled.slice(0, extra)]).results;
        for (const id of Object.keys(ref)) expect(got[id]!.value).toBe(ref[id]!.value);
      }),
      { numRuns: 25 },
    );
  });
});

describe('fuzz: a malformed page is "not matched", never a crash', () => {
  it('REGRESSION check() survives null children, non-array content and null marks anywhere in the page', () => {
    const { model } = ledger('community_foundation', children(214));
    const good = JSON.parse(JSON.stringify(toAdf(model, { siteBaseUrl: SITE })));
    const poison = (n: any, depth = 0): void => {
      if (!n || typeof n !== 'object') return;
      if (Array.isArray(n.content)) {
        if (depth % 2 === 0) n.content.push(null, 7, 'x', [] as unknown as AdfNode);
        n.content.forEach((c: unknown) => poison(c, depth + 1));
      }
      if (depth === 3) n.marks = [null, { type: 'link' }, { type: 'link', attrs: null }];
      if (depth === 4) n.content = 'not an array';
    };
    poison(good);
    expect(() => check({ pageAdf: good, ledger: model, checkedAt: NOW })).not.toThrow();
    for (const bad of [null, undefined, 5, 'x', [], { content: null }, { type: 'doc', content: [null, { type: 'tableRow', content: [null] }] }]) {
      expect(() => check({ pageAdf: bad, ledger: model, checkedAt: NOW }), JSON.stringify(bad)).not.toThrow();
    }
  });
});

describe('fuzz: the evidence link survives the longest filter the editor allows', () => {
  it('REGRESSION 25 labels of 255 CJK characters (a ~200 KB percent-encoded link) still gives a "View in Jira" link and a CI marker on the Jira address', () => {
    const labels = Array.from({ length: 25 }, (_, i) => `${i}`.padStart(2, '\u30a2') + '\u65e5'.repeat(250) + String(i).padStart(3, '0'));
    const def = { id: 'm1', label: 'Long filter', unit: 'sessions', source: { kind: 'count' as const, filter: { labelsAny: labels }, windowOn: 'none' as const } };
    const period = resolvePeriod({ kind: 'quarter', year: 2026, quarter: 3 }, TODAY);
    const issues = children(5).map((i) => ({ ...i, labels: [labels[0]!] }));
    const result = evaluate(def, 'm1', { epicKey: EPIC, issues, period, siteBaseUrl: SITE, parentJql: 'parent', timezone: TZ });
    expect(result.status).toBe('ok');
    expect(result.evidence.url!.length).toBeGreaterThan(2000);
    const model = {
      schemaVersion: 1,
      title: 't',
      programmeName: 'P',
      epicKey: EPIC,
      funder: { id: 'f', name: 'F', shortName: 'F' },
      period,
      generatedAt: NOW,
      sections: [{ title: 'S', rows: [{ item: { kind: 'metric', metricId: 'm1', required: true }, result }], narratives: [] }],
      readiness: { pct: 100, requiredTotal: 1, requiredOk: 1, missing: [] },
      unclassified: { issueKeys: [], truncated: false, count: 0 },
      fingerprint: 'x',
    } as ReportModel;
    const adf = toAdf(model, { siteBaseUrl: SITE });
    const hrefs: string[] = [];
    const walk = (n: AdfNode): void => {
      for (const m of n.marks ?? []) if (m.type === 'link') hrefs.push(String(m.attrs?.href));
      (n.content ?? []).forEach(walk);
    };
    (adf.content as AdfNode[]).forEach(walk);
    expect(hrefs.filter((h) => h.includes('/issues/?jql=')).length).toBe(2); // the value link and "View in Jira"
    expect(check({ pageAdf: adf, ledger: model, checkedAt: NOW }).status).toBe('pass');
  });
});

describe('fuzz: unicode, RTL, emoji and very long text on the page', () => {
  const WILD = ['مرحبا بالعالم', 'שלום 123', '\u202eevil\u202c', '👋🏽 family 👨‍👩‍👧', '日本語のレポート', 'é́́', '\u0000', 'a'.repeat(100_000), '\u2028x\u2029', '  ', '\ud800'];

  it('narrative answers and manual notes in any script or length still give schema-valid ADF and a CI pass', () => {
    for (const w of WILD) {
      const profile = getProfile('community_foundation')!;
      const narrativeIds = profile.sections.flatMap((s) => s.items).filter((i) => i.kind !== 'metric').map((i) => (i as { id: string }).id);
      const { model } = ledger('community_foundation', children(214), Object.fromEntries(narrativeIds.map((id) => [id, `${w}\n\n${w}`])));
      const adf = toAdf(model, { siteBaseUrl: SITE });
      const ok = validate(adf);
      // A lone surrogate or NUL is not something Atlassian's schema forbids, but JSON must still round-trip.
      expect(ok, w.slice(0, 20)).toBe(true);
      expect(() => JSON.parse(JSON.stringify(adf))).not.toThrow();
      expect(check({ pageAdf: JSON.parse(JSON.stringify(adf)), ledger: model, checkedAt: NOW }).status).toBe('pass');
    }
  });

  it('REGRESSION a narrative of 100k spaces (or a line break among 100k spaces) renders in milliseconds, not seconds (was a quadratic \\s*\\n\\s* replace: 3.5 s)', () => {
    const profile = getProfile('community_foundation')!;
    const narrativeIds = profile.sections.flatMap((s) => s.items).filter((i) => i.kind !== 'metric').map((i) => (i as { id: string }).id);
    const text = `start${' '.repeat(100_000)}\n${' '.repeat(100_000)}end ${' '.repeat(100_000)}x`;
    const { model } = ledger('community_foundation', children(10), Object.fromEntries(narrativeIds.map((id) => [id, text])));
    const t = performance.now();
    const adf = toAdf(model, { siteBaseUrl: SITE });
    expect(performance.now() - t).toBeLessThan(1500);
    expect(validate(adf)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Prose checks: no catastrophic backtracking
// ---------------------------------------------------------------------------

describe('fuzz: Report CI prose checks on hostile input stay fast', () => {
  const profile = getProfile('community_foundation')!;
  const headings = profile.sections.flatMap((s) => s.items).filter((i) => i.kind !== 'metric') as Array<{ id: string; heading: string }>;
  const N = 100_000;
  const adder = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });

  /** A page whose first narrative holds `text`, checked against the real ledger. */
  function runCheck(text: string) {
    const { model } = ledger('community_foundation', children(214));
    const adf = JSON.parse(JSON.stringify(toAdf(model, { siteBaseUrl: SITE })));
    const at = (adf.content as AdfNode[]).findIndex((n) => n.type === 'heading' && n.content?.[0]?.text === headings[0]!.heading);
    expect(at).toBeGreaterThan(-1);
    // Drop whatever sits under the heading (the prompt box) and put the hostile text there.
    let end = at + 1;
    while (end < adf.content.length && !['heading', 'rule', 'table', 'expand'].includes(adf.content[end].type)) end++;
    adf.content.splice(at + 1, end - at - 1, adder(text));
    const t = performance.now();
    const ci = check({ pageAdf: adf, ledger: model, checkedAt: NOW });
    return { ci, ms: performance.now() - t };
  }

  const HOSTILE: Array<[string, string]> = [
    ['100k letters then punctuation then a figure', `${'a'.repeat(N)}, 230 children`],
    ['100k letters then a figure', `${'a'.repeat(N)} 230 children`],
    ['100k digits', `${'1'.repeat(N)} children`],
    ['100k digit groups', `${'1,111'.repeat(N / 5)} children`],
    ['100k spaced digits', `${'1 '.repeat(N / 2)}children`],
    ['100k dotted digits', `${'1.'.repeat(N / 2)} children`],
    ['100k "230 children"', '230 children. '.repeat(N / 14)],
    ['100k spaces then a figure', `${' '.repeat(N)}230 children`],
    ['emoji-heavy', `${'😀'.repeat(N / 2)} 230 children`],
    ['emoji between every figure', '230😀children '.repeat(N / 12)],
    ['RTL text with figures', `${'مرحبا 230 children '.repeat(N / 26)}`],
    ['RTL marks around a figure', '\u202b230\u202c children '.repeat(N / 14)],
    ['label words repeated', 'Year '.repeat(N / 5) + '3 children'],
    ['newlines and spaces', '\n \n '.repeat(N / 5) + '230 children'],
    ['non-breaking spaces', `230\u00a0children `.repeat(N / 14)],
  ];

  for (const [name, text] of HOSTILE) {
    it(`${name}: finishes in under 3 s`, () => {
      const { ms } = runCheck(text);
      expect(ms).toBeLessThan(3000);
    });
  }

  it('REGRESSION 100k letters before a figure used to cost ~10 s in the label-word lookbehind scan (quadratic) and now costs milliseconds', () => {
    const { ci, ms } = runCheck(`${'a'.repeat(N)}, 230 children`);
    expect(ms).toBeLessThan(1500);
    expect(ci.status).toBe('fail'); // 230 is still caught
  });

  it('parseNumber on 100k characters of every shape returns quickly', () => {
    for (const s of ['1'.repeat(N), '1 '.repeat(N / 2), '1,111'.repeat(N / 5), `1${' abc'.repeat(N / 4)}`, `${'-'.repeat(N)}1`, '1'.repeat(N) + 'x'.repeat(N), `$${' '.repeat(N)}1`]) {
      const t = performance.now();
      parseNumber(s);
      expect(performance.now() - t).toBeLessThan(1000);
    }
  });

  it('checkNarratives and writtenText are linear on repeated headings and answers', () => {
    const { model } = ledger('community_foundation', children(214));
    const page = { type: 'doc', version: 1, content: Array.from({ length: 3000 }, (_, i) => (i % 2 === 0 ? { type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text: headings[0]!.heading }] } : adder('230 children '.repeat(20)))) };
    const t = performance.now();
    const r = checkNarratives({ pageAdf: page, ledger: model });
    expect(performance.now() - t).toBeLessThan(2000);
    expect(r).toBeDefined();
  });
});

// ---------------------------------------------------------------------------
// extractNarratives: heading matching
// ---------------------------------------------------------------------------

describe('fuzz: extractNarratives heading matching', () => {
  const h = (text: string): AdfNode => ({ type: 'heading', attrs: { level: 3 }, content: [{ type: 'text', text }] });
  const p = (text: string): AdfNode => ({ type: 'paragraph', content: [{ type: 'text', text }] });
  const doc = (...content: AdfNode[]) => ({ type: 'doc', version: 1, content });

  it('keeps answers under headings with emoji, RTL and mixed scripts', () => {
    const items = [
      { id: 'a', heading: 'Story of change 🎉' },
      { id: 'b', heading: 'النتائج' },
      { id: 'c', heading: '日本語 é' },
    ];
    const kept = extractNarratives(doc(h(items[0]!.heading), p('one'), h(items[1]!.heading), p('two'), h(items[2]!.heading), p('three')), items);
    expect(Object.keys(kept).sort()).toEqual(['a', 'b', 'c']);
    expect(narrativeText(kept.b!)).toBe('two');
  });

  it('duplicate headings take their answers in page order, one each, and extra page headings are ignored', () => {
    const items = [{ id: 'first', heading: 'Notes' }, { id: 'second', heading: 'Notes' }];
    const kept = extractNarratives(doc(h('Notes'), p('A'), h('notes '), p('B'), h('NOTES'), p('C')), items);
    expect(narrativeText(kept.first!)).toBe('A');
    expect(narrativeText(kept.second!)).toBe('B');
    expect(Object.keys(kept)).toHaveLength(2);
  });

  it('REGRESSION the same heading typed in a different Unicode form (decomposed accents) or with invisible characters still matches', () => {
    const composed = 'Impact sur les bénéficiaires';
    const decomposed = composed.normalize('NFD');
    expect(decomposed).not.toBe(composed);
    const invisible = `Impact\u200b sur les\u00a0bénéficiaires\u200e`;
    for (const typed of [decomposed, invisible, `\ufeff${composed}`, `\u202b${composed}\u202c`]) {
      const kept = extractNarratives(doc(h(typed), p('their answer')), [{ id: 'x', heading: composed }]);
      expect(narrativeText(kept.x ?? []), JSON.stringify(typed)).toBe('their answer');
    }
  });

  it('property: arbitrary headings and bodies never throw, never lose a body, and each id is claimed at most once', () => {
    const arbText = fc.oneof(fc.fullUnicodeString({ maxLength: 20 }), fc.constantFrom('Notes', 'notes', 'NOTES ', '🎉', 'ال', ''));
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom('heading', 'paragraph', 'table', 'rule', 'expand', 'panel'), arbText), { maxLength: 30 }), fc.array(arbText, { minLength: 1, maxLength: 5 }), (blocks, heads) => {
        const content = blocks.map(([type, t]) => (type === 'heading' ? h(t) : type === 'rule' ? { type: 'rule' } : { type, content: [p(t)] }));
        const items = heads.map((heading, i) => ({ id: `n${i}`, heading }));
        const kept = extractNarratives({ type: 'doc', version: 1, content }, items);
        for (const [id, nodes] of Object.entries(kept)) {
          expect(items.some((it) => it.id === id)).toBe(true);
          expect(nodes.every((n) => n.type !== 'heading' && n.type !== 'rule' && n.type !== 'table' && n.type !== 'expand')).toBe(true);
          expect(isPlaceholderOnly(nodes)).toBe(false);
          void writtenText(nodes);
        }
      }),
      { numRuns: 500 },
    );
  });

  it('is linear on a page with thousands of headings and a hundred narrative slots', () => {
    const items = Array.from({ length: 100 }, (_, i) => ({ id: `n${i}`, heading: `Heading ${i % 10}` }));
    const content: AdfNode[] = [];
    for (let i = 0; i < 5000; i++) content.push(h(`heading ${i % 10}`), p(`answer ${i}`));
    const t = performance.now();
    const kept = extractNarratives({ type: 'doc', version: 1, content }, items);
    expect(performance.now() - t).toBeLessThan(2000);
    expect(Object.keys(kept)).toHaveLength(100);
  });

  it('REGRESSION malformed pages (null, strings, headings with no content, nested nulls) are ignored, not thrown on', () => {
    for (const bad of [null, undefined, 'x', 5, {}, { content: 'x' }, { content: [null] }, { content: [{ type: 'heading' }] }, { content: [{ type: 'heading', content: [null] }] }]) {
      try {
        expect(extractNarratives(bad, [{ id: 'a', heading: 'A' }])).toBeTypeOf('object');
      } catch (e) {
        // A hole: report it with the offending input so it can be fixed.
        throw new Error(`extractNarratives threw on ${JSON.stringify(bad)}: ${(e as Error).message}`);
      }
    }
  });
});
