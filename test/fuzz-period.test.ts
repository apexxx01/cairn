/**
 * Break-it pass on period boundaries: the in-memory period filter and the JQL the same source produces must
 * select the same issues, including for instants within +-14h of a period edge at awkward site offsets.
 *
 * The oracles here use plain offset arithmetic (no Intl, no engine code) so they can disagree with the code.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { EvalContext, IssueLite, MetricSource } from '../src/core/contracts';
import { jqlFor, selectIssues } from '../src/core/engine';
import { inPeriod, localDate, resolvePeriod } from '../src/core/period';

const HOUR = 3_600_000;
const MIN = 60_000;

/** Fixed-offset IANA zones (no DST), with their offset in minutes. Etc/GMT+8 is UTC-8 (the sign is inverted). */
const ZONES: Array<{ tz: string; off: number }> = [
  { tz: 'Asia/Kolkata', off: 330 },
  { tz: 'Etc/GMT+8', off: -480 },
  { tz: 'UTC', off: 0 },
  { tz: 'Asia/Kathmandu', off: 345 },
  { tz: 'Pacific/Kiritimati', off: 840 },
  { tz: 'Etc/GMT+12', off: -720 },
];

type Style = 'compact' | 'colon' | 'z';

/** The way Jira writes timestamps ("+0530"), plus the other legal spellings of the same instant. */
function format(utcMs: number, off: number, style: Style): string {
  const useZ = style === 'z' && off === 0;
  const local = new Date(utcMs + off * MIN).toISOString().slice(0, -1); // YYYY-MM-DDTHH:mm:ss.SSS
  if (useZ) return `${local}Z`;
  const sign = off < 0 ? '-' : '+';
  const a = Math.abs(off);
  const hh = String(Math.floor(a / 60)).padStart(2, '0');
  const mm = String(a % 60).padStart(2, '0');
  return `${local}${sign}${hh}${style === 'colon' ? ':' : ''}${mm}`;
}

const dayMs = (iso: string): number => Date.parse(`${iso}T00:00:00.000Z`);

/** Does an instant fall in [from, toExclusive) when days are read in a zone with this fixed offset? */
function oracleIn(utcMs: number, off: number, from: string, toExclusive: string): boolean {
  return utcMs >= dayMs(from) - off * MIN && utcMs < dayMs(toExclusive) - off * MIN;
}

const arbZone = fc.constantFrom(...ZONES);
const arbStyle = fc.constantFrom<Style>('compact', 'colon', 'z');
const arbPeriodSpec = fc.oneof(
  fc.record({ kind: fc.constant('quarter' as const), year: fc.integer({ min: 2020, max: 2030 }), quarter: fc.constantFrom(1, 2, 3, 4) as fc.Arbitrary<1 | 2 | 3 | 4>, fiscalStartMonth: fc.integer({ min: 1, max: 12 }) }),
  fc.record({ kind: fc.constant('month' as const), year: fc.integer({ min: 2020, max: 2030 }), month: fc.integer({ min: 1, max: 12 }) }),
);
/** An instant within +-14h of one of the two edges of the period, down to the millisecond. */
const arbNearEdge = fc.record({
  edge: fc.constantFrom<'from' | 'to'>('from', 'to'),
  delta: fc.oneof(
    fc.integer({ min: -14 * HOUR, max: 14 * HOUR }),
    fc.constantFrom(-1, 0, 1, -MIN, MIN, -HOUR, HOUR, -14 * HOUR, 14 * HOUR),
  ),
});

describe('fuzz: period edges at fixed site offsets', () => {
  it('inPeriod agrees with plain offset arithmetic within +-14h of either edge (+05:30, -08:00, +05:45, +14, -12, UTC)', () => {
    fc.assert(
      fc.property(arbPeriodSpec, arbZone, arbZone, arbStyle, arbNearEdge, (spec, site, stampZone, style, near) => {
        const period = resolvePeriod(spec, '2030-12-31');
        const edgeDay = near.edge === 'from' ? period.from : period.toExclusive;
        // The edge as a site-local midnight, nudged by delta, then written in an unrelated zone's offset.
        const utcMs = dayMs(edgeDay) - site.off * MIN + near.delta;
        const stamp = format(utcMs, stampZone.off, style);
        expect(inPeriod(stamp, period, site.tz)).toBe(oracleIn(utcMs, site.off, period.from, period.toExclusive));
      }),
      { numRuns: 2000 },
    );
  });

  it('localDate is the site calendar day: one ms before local midnight is yesterday, midnight is today', () => {
    fc.assert(
      fc.property(arbZone, arbStyle, fc.integer({ min: 0, max: 3000 }), (site, style, d) => {
        const midnight = Date.UTC(2020, 0, 1) + d * 86_400_000 - site.off * MIN;
        const today = new Date(midnight + site.off * MIN).toISOString().slice(0, 10);
        const yesterday = new Date(midnight - 1 + site.off * MIN).toISOString().slice(0, 10);
        expect(localDate(format(midnight, 0, style), site.tz)).toBe(today);
        expect(localDate(format(midnight - 1, 0, style), site.tz)).toBe(yesterday);
      }),
      { numRuns: 500 },
    );
  });

  it('a real DST zone (America/Los_Angeles, -08:00 winter / -07:00 summer) puts the edge instants on the right side', () => {
    const q = resolvePeriod({ kind: 'quarter', year: 2026, quarter: 3 }, '2026-12-09'); // 1 Jul - 30 Sep: PDT, -07:00
    const win = resolvePeriod({ kind: 'month', year: 2026, month: 1 }, '2026-12-09'); // January: PST, -08:00
    const LA = 'America/Los_Angeles';
    expect(inPeriod('2026-07-01T00:00:00.000-0700', q, LA)).toBe(true);
    expect(inPeriod('2026-06-30T23:59:59.999-0700', q, LA)).toBe(false);
    expect(inPeriod('2026-10-01T00:00:00.000-0700', q, LA)).toBe(false);
    expect(inPeriod('2026-09-30T23:59:59.999-0700', q, LA)).toBe(true);
    expect(inPeriod('2026-01-01T00:00:00.000-0800', win, LA)).toBe(true);
    expect(inPeriod('2025-12-31T23:59:59.999-0800', win, LA)).toBe(false);
    // The same instants, written in UTC, move across the edge exactly when the local date does.
    expect(inPeriod('2026-07-01T06:59:59.999+0000', q, LA)).toBe(false);
    expect(inPeriod('2026-07-01T07:00:00.000+0000', q, LA)).toBe(true);
    // Spring-forward day (8 Mar 2026) and fall-back day (1 Nov 2026) keep a whole calendar day each.
    const march = resolvePeriod({ kind: 'fixed', from: '2026-03-08', to: '2026-03-08' }, '2026-12-09');
    expect(inPeriod('2026-03-08T00:00:00.000-0800', march, LA)).toBe(true);
    expect(inPeriod('2026-03-08T23:59:59.999-0700', march, LA)).toBe(true);
    expect(inPeriod('2026-03-09T00:00:00.000-0700', march, LA)).toBe(false);
    const nov = resolvePeriod({ kind: 'fixed', from: '2026-11-01', to: '2026-11-01' }, '2026-12-09');
    expect(inPeriod('2026-11-01T00:00:00.000-0700', nov, LA)).toBe(true);
    expect(inPeriod('2026-11-01T23:59:59.999-0800', nov, LA)).toBe(true);
    expect(inPeriod('2026-11-02T00:00:00.000-0800', nov, LA)).toBe(false);
  });

  it('a null timestamp is never in a period, and a garbage timestamp is loud, not silently in or out', () => {
    const p = resolvePeriod({ kind: 'month', year: 2026, month: 7 }, '2026-12-09');
    expect(inPeriod(null, p, 'UTC')).toBe(false);
    expect(() => inPeriod('', p, 'UTC')).toThrow(RangeError);
    expect(() => inPeriod('not a date', p, 'UTC')).toThrow(RangeError);
  });
});

// ---------------------------------------------------------------------------
// JQL <-> in-memory equivalence
// ---------------------------------------------------------------------------

/**
 * A tiny evaluator for the date clauses jqlFor writes, as Jira reads them: `created >= "2026-07-01"` means
 * "at or after 00:00 on that date in the VIEWER's time zone". Written from the Jira docs, not from the engine.
 */
function jqlSelectsByDate(jql: string, field: 'created' | 'resolved', utcMs: number | null, viewerOff: number): boolean {
  if (!jql.includes(`${field} >=`)) return true; // no window clause
  if (utcMs === null) return false; // an empty date never satisfies a comparison
  const ge = new RegExp(`${field} >= "(\\d{4}-\\d{2}-\\d{2})"`).exec(jql)![1]!;
  const lt = new RegExp(`${field} < "(\\d{4}-\\d{2}-\\d{2})"`).exec(jql)![1]!;
  return utcMs >= dayMs(ge) - viewerOff * MIN && utcMs < dayMs(lt) - viewerOff * MIN;
}

const arbWindow = fc.constantFrom<'created' | 'resolved'>('created', 'resolved');

function makeIssue(n: number, createdUtc: number, resolvedUtc: number | null, off: number, style: Style): IssueLite {
  return {
    id: String(n),
    key: `FZ-${n}`,
    summary: 's',
    type: 'Task',
    status: 'Done',
    statusCategory: 'done',
    created: format(createdUtc, off, style),
    resolved: resolvedUtc === null ? null : format(resolvedUtc, off, style),
    labels: [],
    assigneeAccountId: null,
    assigneeName: null,
    parentKey: 'FZ-1',
    fields: {},
  };
}

describe('fuzz: in-code selection and JQL select the same issues at period edges', () => {
  it('when the Jira viewer is in the site time zone, selectIssues === what the generated JQL means (created and resolved)', () => {
    fc.assert(
      fc.property(
        arbPeriodSpec,
        arbZone,
        arbWindow,
        fc.array(fc.record({ near: arbNearEdge, createdOff: arbZone, style: arbStyle, hasResolved: fc.boolean() }), { minLength: 1, maxLength: 12 }),
        (spec, site, windowOn, rows) => {
          const period = resolvePeriod(spec, '2030-12-31');
          const issues = rows.map((r, n) => {
            const edgeDay = r.near.edge === 'from' ? period.from : period.toExclusive;
            const utc = dayMs(edgeDay) - site.off * MIN + r.near.delta;
            return {
              issue: makeIssue(n + 1, windowOn === 'created' ? utc : utc - 3 * HOUR, windowOn === 'resolved' && r.hasResolved ? utc : windowOn === 'resolved' ? null : utc + HOUR, r.createdOff.off, r.style),
              utc,
              hasResolved: r.hasResolved,
            };
          });
          const source: MetricSource = { kind: 'count', filter: {}, windowOn };
          const ctx: EvalContext = { epicKey: 'FZ-1', issues: issues.map((i) => i.issue), period, siteBaseUrl: 'https://x.atlassian.net', parentJql: 'parent', timezone: site.tz };
          const inCode = new Set(selectIssues(source, ctx).map((i) => i.key));
          const jql = jqlFor(source, ctx);
          const viaJql = new Set(
            issues
              .filter((i) => jqlSelectsByDate(jql, windowOn, windowOn === 'created' ? i.utc : i.hasResolved ? i.utc : null, site.off))
              .map((i) => i.issue.key),
          );
          expect([...inCode].sort()).toEqual([...viaJql].sort());
        },
      ),
      { numRuns: 1000 },
    );
  });

  it('DESIGN TRADE-OFF (documented in engine.ts): when the viewer is NOT in the site zone, the edges can differ by up to a day', () => {
    // JQL dates are read in the viewer's zone; Cairn counts in the site zone. Site IST, viewer in Los Angeles (-08:00).
    // 1 Jul 2026 02:00 IST is 30 Jun 12:30 in Los Angeles: Cairn counts it for July, Jira's `created >= "2026-07-01"` does not.
    const period = resolvePeriod({ kind: 'month', year: 2026, month: 7 }, '2026-12-09');
    const i = makeIssue(1, Date.parse('2026-07-01T02:00:00.000+05:30'), null, 330, 'compact');
    const ctx: EvalContext = { epicKey: 'FZ-1', issues: [i], period, siteBaseUrl: 'https://x.atlassian.net', parentJql: 'parent', timezone: 'Asia/Kolkata' };
    const source: MetricSource = { kind: 'count', filter: {}, windowOn: 'created' };
    expect(selectIssues(source, ctx)).toHaveLength(1);
    expect(jqlSelectsByDate(jqlFor(source, ctx), 'created', Date.parse('2026-07-01T02:00:00.000+05:30'), -480)).toBe(false);
  });

  it('the JQL window clauses are the period edges verbatim, quoted, and never time-of-day', () => {
    fc.assert(
      fc.property(arbPeriodSpec, arbWindow, (spec, windowOn) => {
        const period = resolvePeriod(spec, '2030-12-31');
        const jql = jqlFor({ kind: 'count', filter: {}, windowOn }, { epicKey: 'FZ-1', period, parentJql: 'parent' });
        expect(jql).toBe(`parent = FZ-1 AND ${windowOn} >= "${period.from}" AND ${windowOn} < "${period.toExclusive}"`);
      }),
    );
  });
});
