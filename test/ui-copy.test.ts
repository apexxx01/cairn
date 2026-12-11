import { describe, expect, it } from 'vitest';
import {
  askLabel,
  buildLabel,
  builtAtText,
  ciFailTitle,
  ciPassHeadline,
  ciUnknownTitle,
  ciView,
  formatReadiness,
  formatValue,
  groupGaps,
  isNotCairnPage,
  neededFor,
  periodOptions,
  periodSpecFor,
  plural,
  progressValue,
  readyLozenge,
  reasonText,
  setupProblem,
  toApiError,
} from '../src/ui/copy';
import type { CiRow } from '../src/core/contracts';

const ev = { jql: null, url: null, issueKeys: [], truncated: false, note: null };
const row = (status: CiRow['status'], id = 'm'): CiRow => ({
  metricId: id, label: id, ledgerValue: 1, pageValue: 1, pageText: '1', status, evidence: ev,
});

describe('readiness copy', () => {
  it('formats counts and the zero case', () => {
    expect(formatReadiness(7, 8)).toBe('7 of 8 ready');
    expect(formatReadiness(0, 3)).toBe('0 of 3 ready');
    expect(formatReadiness(0, 0)).toBe('Nothing required yet');
  });
  it('progress is clamped and a funder requiring nothing reads as full', () => {
    expect(progressValue(7, 8)).toBeCloseTo(0.875);
    expect(progressValue(0, 0)).toBe(1);
    expect(progressValue(9, 8)).toBe(1);
  });
  it('lozenge is Ready only when every required measure is ok', () => {
    expect(readyLozenge(8, 8)).toEqual({ label: 'Ready', appearance: 'success' });
    expect(readyLozenge(7, 8)).toEqual({ label: 'Gaps', appearance: 'moved' });
    expect(readyLozenge(0, 0).label).toBe('Ready');
  });
});

describe('gap copy', () => {
  it('reasons are plain words; unknown codes never leak', () => {
    expect(reasonText('noData')).toBe('No data in Jira yet');
    expect(reasonText('unmapped')).toMatch(/tracking/);
    expect(reasonText('noValue')).toMatch(/Waiting/);
    expect(reasonText('SOME_CODE')).toBe('No data in Jira yet');
    expect(reasonText('Needs a number from the field team')).toBe('Needs a number from the field team');
    expect(reasonText(null)).toBe('No data in Jira yet');
  });
  it('ask button names the owner, "them", or "someone"', () => {
    expect(askLabel('Amara')).toBe('Ask Amara to log it');
    expect(askLabel(null, true)).toBe('Ask them to log it');
    expect(askLabel()).toBe('Ask someone to log it');
  });
  it('build button flips to Refresh once a report exists', () => {
    expect(buildLabel(false)).toBe('Build report');
    expect(buildLabel(true)).toBe('Refresh');
  });
  it('groups one gap per measure across funders and keeps an existing task', () => {
    const miss = (gapTaskKey: string | null) => ({ metricId: 'gains', label: 'Reading gains', reason: 'noData', ownerAccountId: null, gapTaskKey });
    const g = groupGaps(['a', 'b'], {
      a: { pct: 0, requiredOk: 0, requiredTotal: 1, missing: [miss(null)] },
      b: { pct: 0, requiredOk: 0, requiredTotal: 1, missing: [miss('READ-9')] },
    });
    expect(g).toHaveLength(1);
    expect(g[0]?.funderIds).toEqual(['a', 'b']);
    expect(g[0]?.gapTaskKey).toBe('READ-9');
    expect(groupGaps([], {})).toEqual([]);
  });
  it('a gap carries the Jira search behind it (the first one any funder has), or null', () => {
    const miss = (searchUrl?: string | null) => ({ metricId: 'gains', label: 'Reading gains', reason: 'noData', ownerAccountId: null, gapTaskKey: null, ...(searchUrl === undefined ? {} : { searchUrl }) });
    const state = (u1?: string | null, u2?: string | null) =>
      groupGaps(['a', 'b'], {
        a: { pct: 0, requiredOk: 0, requiredTotal: 1, missing: [miss(u1)] },
        b: { pct: 0, requiredOk: 0, requiredTotal: 1, missing: [miss(u2)] },
      });
    expect(state('https://x/issues/?jql=a', 'https://x/issues/?jql=b')[0]?.searchUrl).toBe('https://x/issues/?jql=a');
    expect(state(null, 'https://x/issues/?jql=b')[0]?.searchUrl).toBe('https://x/issues/?jql=b');
    expect(state()[0]?.searchUrl).toBeNull();
  });
  it('neededFor handles 0, 1, 2 and many', () => {
    expect(neededFor([])).toBe('');
    expect(neededFor(['A'])).toBe('Needed for A');
    expect(neededFor(['A', 'B'])).toBe('Needed for A and B');
    expect(neededFor(['A', 'B', 'C', 'D'])).toBe('Needed for A, B and 2 more');
  });
});

describe('time and numbers', () => {
  const now = new Date('2026-12-09T12:00:00Z');
  it('builtAtText', () => {
    expect(builtAtText('2026-12-09T11:59:40Z', now)).toBe('built just now');
    expect(builtAtText('2026-12-09T11:48:00Z', now)).toBe('built 12 min ago');
    expect(builtAtText('2026-12-09T09:00:00Z', now)).toBe('built 3 h ago');
    expect(builtAtText('2026-12-08T10:00:00Z', now)).toBe('built yesterday');
    expect(builtAtText('2026-12-01T10:00:00Z', now)).toBe('built 1 Dec');
    expect(builtAtText('garbage', now)).toBe('built earlier');
  });
  it('formatValue and plural', () => {
    expect(formatValue(1234)).toBe('1,234');
    expect(formatValue(0)).toBe('0');
    expect(formatValue(null)).toBe('—');
    expect(formatValue(12.345)).toBe('12.35');
    expect(plural(1, 'number', 'numbers')).toBe('number');
    expect(plural(0, 'number', 'numbers')).toBe('numbers');
  });
});

describe('period picker', () => {
  const today = new Date('2026-02-10T00:00:00Z');
  it('labels this and last quarter, rolling back across a year', () => {
    const o = periodOptions(today);
    expect(o[0]?.label).toBe('This quarter (Q1 2026)');
    expect(o[1]?.label).toBe('Last quarter (Q4 2025)');
    expect(o.map((x) => x.value)).toEqual(['thisQuarter', 'lastQuarter', 'grantToDate', 'custom']);
  });
  it('builds specs and explains problems', () => {
    const base = { grantStart: '2026-01-01', from: '', to: '' };
    expect(periodSpecFor({ ...base, choice: 'thisQuarter' }, today)).toEqual({ spec: { kind: 'quarter', year: 2026, quarter: 1 } });
    expect(periodSpecFor({ ...base, choice: 'lastQuarter' }, today)).toEqual({ spec: { kind: 'quarter', year: 2025, quarter: 4 } });
    expect(periodSpecFor({ ...base, choice: 'grantToDate' }, today)).toEqual({ spec: { kind: 'grantToDate', start: '2026-01-01' } });
    expect(periodSpecFor({ ...base, choice: 'custom' }, today)).toHaveProperty('problem');
    expect(periodSpecFor({ ...base, choice: 'custom', from: '2026-03-01', to: '2026-02-01' }, today)).toHaveProperty('problem');
    expect(periodSpecFor({ ...base, choice: 'custom', from: '2026-02-01', to: '2026-03-01' }, today)).toEqual({
      spec: { kind: 'fixed', from: '2026-02-01', to: '2026-03-01' },
    });
  });
  it('setupProblem', () => {
    expect(setupProblem(0, 'x')).toMatch(/funder profile/);
    expect(setupProblem(1, '  ')).toMatch(/name/);
    expect(setupProblem(1, 'Reading Buddies')).toBeNull();
  });
});

describe('report CI copy', () => {
  it('pass headline: zero, singular, plural', () => {
    expect(ciPassHeadline(0)).toBe('No numbers to check yet');
    expect(ciPassHeadline(1)).toBe('✓ The 1 number matches Jira');
    expect(ciPassHeadline(8)).toBe('✓ All 8 numbers match Jira');
  });
  it('fail and unknown titles agree with the count', () => {
    expect(ciFailTitle(1)).toBe("1 number on this page isn't backed by Jira");
    expect(ciFailTitle(3)).toBe("3 numbers on this page aren't backed by Jira");
    expect(ciUnknownTitle(1)).toBe('1 number lost its Jira link when edited');
    expect(ciUnknownTitle(2)).toBe('2 numbers lost their Jira link when edited');
  });
  it('ciView: fail beats unknown beats pass', () => {
    expect(ciView({ status: 'fail', checked: 5, mismatches: 2, rows: [row('mismatch'), row('mismatch', 'b'), row('match', 'c')] }).headline).toMatch(/^2 numbers/);
    const u = ciView({ status: 'unknown', checked: 3, mismatches: 0, rows: [row('unlinked'), row('unlinked', 'b'), row('match', 'c')] });
    expect(u.kind).toBe('unknown');
    expect(u.unlinked).toBe(2);
    expect(u.matched).toBe(1);
    expect(ciView({ status: 'pass', checked: 0, mismatches: 0, rows: [] }).headline).toBe('No numbers to check yet');
  });
  it('detects "not a Cairn page" error codes', () => {
    expect(isNotCairnPage('NOT_CAIRN_PAGE')).toBe(true);
    expect(isNotCairnPage('NOT_A_CAIRN_PAGE')).toBe(true);
    expect(isNotCairnPage('JIRA_DOWN')).toBe(false);
    expect(isNotCairnPage(undefined)).toBe(false);
  });
});

describe('error shaping', () => {
  it('keeps the backend message and hint', () => {
    expect(toApiError({ ok: false, error: { code: 'X', message: 'Nope', hint: 'Try later' } })).toEqual({ code: 'X', message: 'Nope', hint: 'Try later' });
  });
  it('falls back to a calm message', () => {
    expect(toApiError(undefined).message).toMatch(/couldn't reach/);
    expect(toApiError(new Error('boom')).message).toBe('boom');
  });
});

import { FIRST_RUN_STEPS } from '../src/ui/copy';
describe('first-run steps', () => {
  it('are three, plain, and never say "template"', () => {
    expect(FIRST_RUN_STEPS).toHaveLength(3);
    for (const st of FIRST_RUN_STEPS) {
      expect(`${st.title} ${st.body}`).not.toMatch(/template|jql|ADF|KVS|resolver/i);
      expect(st.body.length).toBeLessThan(200);
    }
  });
});
