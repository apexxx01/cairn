import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { check, parseNumber } from '../src/core/ci';
import { toAdf } from '../src/core/render/adf';
import { buildModel } from '../src/core/render/model';
import type { FunderProfile, GrantConfig, MetricResult } from '../src/core/contracts';
import { res, sampleModel, SITE, walk } from './render-fixture';

type N = { type: string; text?: string; attrs?: any; content?: N[]; marks?: any[] };
const AT = '2026-12-09T11:00:00.000+0000';
const model = sampleModel();
const fresh = () => JSON.parse(JSON.stringify(toAdf(model, { siteBaseUrl: SITE }))) as N;
const run = (adf: unknown, ledger = model) => check({ pageAdf: adf, ledger, checkedAt: AT });
const textNode = (doc: N, pred: (t: string) => boolean) => {
  let hit: N | null = null;
  walk(doc, (n) => { if (!hit && n.type === 'text' && pred(n.text!)) hit = n; });
  return hit as unknown as N;
};

describe('parseNumber', () => {
  it.each([
    ['1,204', 1204], ['1 204', 1204], ['1 204', 1204], ['86 children', 86], ['12.5%', 12.5],
    ['−5', -5], ['-1,204.5', -1204.5], ['250', 250], ['0', 0],
  ])('%s', (t, v) => expect(parseNumber(t)).toBe(v));
  it.each(['250 or 214', '12 of 30', '', 'abc', '1,20', 'about 250', '1,2045', '12–15'])('rejects %j', (t) =>
    expect(parseNumber(t)).toBeNull());
});

describe('check round trip and mutations', () => {
  it('pristine page passes', () => {
    const r = run(fresh());
    expect(r).toMatchObject({ status: 'pass', mismatches: 0, checked: 4, checkedAt: AT });
    expect(r.summary).toBe('All 4 numbers match Jira.');
    expect(r.rows.map((x) => x.status)).toEqual(['match', 'match', 'match', 'match']);
  });
  it('accepts the string form and survives formatting changes', () => {
    const d = fresh();
    textNode(d, (t) => t === '1,204 children').text = '1 204 children';
    expect(run(JSON.stringify(d)).status).toBe('pass');
    textNode(d, (t) => t === '1 204 children').text = '1204';
    expect(run(d).status).toBe('pass');
  });
  it('edited number fails with exact summary', () => {
    const d = fresh();
    textNode(d, (t) => t === '86 sessions').text = '250';
    const r = run(d);
    expect(r.status).toBe('fail');
    expect(r.mismatches).toBe(1);
    expect(r.summary).toBe("1 number on this page isn't backed by Jira: sessions run says 250, Jira says 86.");
    const row = r.rows.find((x) => x.metricId === 'sessions_run')!;
    expect(row).toMatchObject({ status: 'mismatch', pageValue: 250, ledgerValue: 86 });
  });
  it('ambiguous text fails', () => {
    const d = fresh();
    textNode(d, (t) => t === '86 sessions').text = '86 or 90';
    const r = run(d);
    expect(r.status).toBe('fail');
    expect(r.rows.find((x) => x.metricId === 'sessions_run')).toMatchObject({ pageValue: null, status: 'mismatch' });
  });
  it('stripped link mark -> unlinked -> unknown', () => {
    const d = fresh();
    delete textNode(d, (t) => t === '86 sessions').marks;
    const r = run(d);
    expect(r.status).toBe('unknown');
    expect(r.rows.find((x) => x.metricId === 'sessions_run')).toMatchObject({ status: 'unlinked', pageValue: 86 });
    expect(r.summary).toContain('could not be verified');
  });
  it('stripped link AND wrong number -> fail', () => {
    const d = fresh();
    const n = textNode(d, (t) => t === '86 sessions');
    delete n.marks; n.text = '99';
    expect(run(d).status).toBe('fail');
  });
  it('deleted row -> missingOnPage, still pass', () => {
    const d = fresh();
    const table = d.content!.find((n) => n.type === 'table')!;
    table.content = table.content!.filter((r) => !JSON.stringify(r).includes('sessions run'));
    const r = run(d);
    expect(r.rows.find((x) => x.metricId === 'sessions_run')!.status).toBe('missingOnPage');
    expect(r.status).toBe('pass');
    expect(r.summary).toContain("sessions run");
  });
  it('missing row matches the Missing status; number typed over it fails', () => {
    const r = run(fresh());
    expect(r.rows.find((x) => x.metricId === 'reading_gains')).toMatchObject({ status: 'match', pageValue: null });
    const d = fresh();
    walk(d, (n) => {
      if (n.type === 'tableRow' && JSON.stringify(n).includes('reading_gains')) {
        n.content![1] = { type: 'tableCell', content: [{ type: 'paragraph', content: [{ type: 'text', text: '40' }] }] };
      }
    });
    const r2 = run(d);
    expect(r2.status).toBe('fail');
    expect(r2.summary).toContain('reading gains says 40, Jira says no value yet');
  });
  it('stale page: ledger now has a value but page says Missing -> fail', () => {
    const d = fresh();
    const m2 = buildModel({ grant: { epicKey: 'LIT-1', programmeName: 'P', funderIds: [], period: { kind: 'month', year: 2026, month: 1 }, metrics: {}, manual: {}, owners: {}, gapTasks: {}, updatedAt: AT },
      profile: { id: 'cf', name: 'n', shortName: 'n', cadence: 'monthly', sections: [{ title: 'S', items: [{ kind: 'metric', metricId: 'reading_gains', required: true }] }] },
      results: { reading_gains: res('reading_gains', 7) }, narratives: {}, unclassified: model.unclassified, period: model.period, generatedAt: AT });
    const r = run(d, m2);
    expect(r.status).toBe('fail');
    expect(r.summary).toBe("1 number on this page isn't backed by Jira: reading gains says Missing, Jira says 7.");
  });
  it('empty or garbage page: everything missingOnPage, no crash', () => {
    expect(run(null).rows.every((x) => x.status === 'missingOnPage' || x.metricId === 'reading_gains')).toBe(true);
    expect(run('not json').status).toBe('pass');
  });
});

describe('property: random ledgers', () => {
  const metricArb = fc.record({
    int: fc.boolean(),
    iv: fc.integer({ min: -2_000_000, max: 2_000_000_000 }),
    cents: fc.integer({ min: -9_999_999, max: 9_999_999 }),
    missing: fc.boolean(),
    unit: fc.constantFrom(null, '%', 'children', 'sessions'),
  });
  function build(specs: { int: boolean; iv: number; cents: number; missing: boolean; unit: string | null }[]) {
    const metrics: MetricResult[] = specs.map((s, i) => {
      const id = `metric_${i}`;
      const value = s.missing ? null : s.int ? s.iv : s.cents / 100;
      return res(id, value, { label: `Measure ${i}`, unit: s.unit });
    });
    const profile: FunderProfile = { id: 'f', name: 'F', shortName: 'F', cadence: 'annual',
      sections: [{ title: 'All', items: metrics.map((m) => ({ kind: 'metric' as const, metricId: m.metricId, required: true })) }] };
    const grant: GrantConfig = { epicKey: 'LIT-1', programmeName: 'P', funderIds: ['f'], period: { kind: 'month', year: 2026, month: 1 }, metrics: {}, manual: {}, owners: {}, gapTasks: {}, updatedAt: AT };
    const ledger = buildModel({ grant, profile, results: Object.fromEntries(metrics.map((m) => [m.metricId, m])), narratives: {}, unclassified: { issueKeys: [], truncated: false, count: 0 }, period: model.period, generatedAt: AT });
    return { metrics, ledger };
  }
  it('render then check passes', () => {
    fc.assert(fc.property(fc.array(metricArb, { minLength: 1, maxLength: 12 }), (specs) => {
      const { ledger } = build(specs);
      const adf = JSON.parse(JSON.stringify(toAdf(ledger, { siteBaseUrl: SITE })));
      const r = check({ pageAdf: adf, ledger, checkedAt: AT });
      return r.status === 'pass' && r.mismatches === 0 && r.rows.every((x) => x.status === 'match');
    }), { numRuns: 200 });
  });
  it('any single numeric mutation fails and names the metric', () => {
    fc.assert(fc.property(fc.array(metricArb, { minLength: 1, maxLength: 12 }), fc.nat(), fc.integer({ min: 1, max: 1000 }), (specs, pickRaw, delta) => {
      const { metrics, ledger } = build(specs);
      const oks = metrics.filter((m) => m.status === 'ok');
      fc.pre(oks.length > 0);
      const target = oks[pickRaw % oks.length]!;
      const adf = JSON.parse(JSON.stringify(toAdf(ledger, { siteBaseUrl: SITE }))) as N;
      let done = false;
      walk(adf, (n) => {
        const href = n.marks?.[0]?.attrs?.href as string | undefined;
        if (!done && n.type === 'text' && href?.includes(`cairnMetric=${target.metricId}`)) {
          n.text = String(target.value! + delta);
          done = true;
        }
      });
      const r = check({ pageAdf: adf, ledger, checkedAt: AT });
      const row = r.rows.find((x) => x.metricId === target.metricId)!;
      return done && r.status === 'fail' && r.mismatches === 1 && row.status === 'mismatch' && r.summary.includes(`Measure ${target.metricId.slice(7)} says`);
    }), { numRuns: 200 });
  });
});
