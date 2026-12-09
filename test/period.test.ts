import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { inPeriod, localDate, resolvePeriod } from '../src/core/period';

const TODAY = '2026-12-09';

describe('resolvePeriod: quarter', () => {
  it('calendar quarters', () => {
    expect(resolvePeriod({ kind: 'quarter', year: 2026, quarter: 1 }, TODAY)).toEqual({
      from: '2026-01-01',
      toExclusive: '2026-04-01',
      label: 'Q1 2026 (1 Jan – 31 Mar)',
    });
    expect(resolvePeriod({ kind: 'quarter', year: 2026, quarter: 3 }, TODAY)).toEqual({
      from: '2026-07-01',
      toExclusive: '2026-10-01',
      label: 'Q3 2026 (1 Jul – 30 Sep)',
    });
    expect(resolvePeriod({ kind: 'quarter', year: 2026, quarter: 4 }, TODAY)).toEqual({
      from: '2026-10-01',
      toExclusive: '2027-01-01',
      label: 'Q4 2026 (1 Oct – 31 Dec)',
    });
  });

  it('explicit fiscalStartMonth 1 equals the default', () => {
    expect(resolvePeriod({ kind: 'quarter', year: 2026, quarter: 2, fiscalStartMonth: 1 }, TODAY)).toEqual(
      resolvePeriod({ kind: 'quarter', year: 2026, quarter: 2 }, TODAY),
    );
  });

  it('fiscal year starting April: year is the year the fiscal year begins', () => {
    const q = (quarter: 1 | 2 | 3 | 4) =>
      resolvePeriod({ kind: 'quarter', year: 2026, quarter, fiscalStartMonth: 4 }, TODAY);
    expect(q(1)).toEqual({ from: '2026-04-01', toExclusive: '2026-07-01', label: 'Q1 FY2026 (1 Apr 2026 – 30 Jun 2026)' });
    expect(q(2).from).toBe('2026-07-01');
    expect(q(3)).toMatchObject({ from: '2026-10-01', toExclusive: '2027-01-01' });
    expect(q(4)).toEqual({ from: '2027-01-01', toExclusive: '2027-04-01', label: 'Q4 FY2026 (1 Jan 2027 – 31 Mar 2027)' });
  });

  it('fiscal start in the awkward months (Feb, Nov, Dec) wraps years and ends on leap days', () => {
    expect(resolvePeriod({ kind: 'quarter', year: 2027, quarter: 4, fiscalStartMonth: 2 }, TODAY)).toMatchObject({
      from: '2027-11-01',
      toExclusive: '2028-02-01',
    });
    expect(resolvePeriod({ kind: 'quarter', year: 2027, quarter: 2, fiscalStartMonth: 11 }, TODAY)).toMatchObject({
      from: '2028-02-01',
      toExclusive: '2028-05-01',
    });
    const dec = resolvePeriod({ kind: 'quarter', year: 2026, quarter: 1, fiscalStartMonth: 12 }, TODAY);
    expect(dec).toMatchObject({ from: '2026-12-01', toExclusive: '2027-03-01' });
    expect(dec.label).toContain('28 Feb 2027');
    const leap = resolvePeriod({ kind: 'quarter', year: 2027, quarter: 1, fiscalStartMonth: 12 }, TODAY);
    expect(leap.label).toContain('29 Feb 2028');
  });

  it('rejects invalid input', () => {
    expect(() => resolvePeriod({ kind: 'quarter', year: 2026, quarter: 5 as 1 }, TODAY)).toThrow(RangeError);
    expect(() => resolvePeriod({ kind: 'quarter', year: 2026, quarter: 1, fiscalStartMonth: 13 }, TODAY)).toThrow(RangeError);
    expect(() => resolvePeriod({ kind: 'quarter', year: 2026, quarter: 1, fiscalStartMonth: 0 }, TODAY)).toThrow(RangeError);
    expect(() => resolvePeriod({ kind: 'quarter', year: 2026.5, quarter: 1 }, TODAY)).toThrow(RangeError);
  });

  it('four consecutive quarters tile a year with no gaps or overlaps (any fiscal start)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1990, max: 2100 }), fc.integer({ min: 1, max: 12 }), (year, fsm) => {
        const ps = ([1, 2, 3, 4] as const).map((quarter) =>
          resolvePeriod({ kind: 'quarter', year, quarter, fiscalStartMonth: fsm }, TODAY),
        );
        for (let i = 0; i < 3; i++) expect(ps[i]!.toExclusive).toBe(ps[i + 1]!.from);
        for (const p of ps) expect(p.from < p.toExclusive).toBe(true);
        expect(ps[0]!.from.slice(0, 4)).toBe(String(year));
        expect(ps[0]!.from.slice(5)).toBe(`${String(fsm).padStart(2, '0')}-01`);
      }),
    );
  });
});

describe('resolvePeriod: month', () => {
  it('resolves a month with its label', () => {
    expect(resolvePeriod({ kind: 'month', year: 2026, month: 11 }, TODAY)).toEqual({
      from: '2026-11-01',
      toExclusive: '2026-12-01',
      label: 'Nov 2026',
    });
  });
  it('December rolls the year', () => {
    expect(resolvePeriod({ kind: 'month', year: 2026, month: 12 }, TODAY)).toMatchObject({
      from: '2026-12-01',
      toExclusive: '2027-01-01',
    });
  });
  it('February in leap and non-leap years', () => {
    expect(resolvePeriod({ kind: 'month', year: 2028, month: 2 }, TODAY).toExclusive).toBe('2028-03-01');
    expect(resolvePeriod({ kind: 'month', year: 2027, month: 2 }, TODAY).toExclusive).toBe('2027-03-01');
  });
  it('rejects month 0 and 13', () => {
    expect(() => resolvePeriod({ kind: 'month', year: 2026, month: 0 }, TODAY)).toThrow(RangeError);
    expect(() => resolvePeriod({ kind: 'month', year: 2026, month: 13 }, TODAY)).toThrow(RangeError);
  });
});

describe('resolvePeriod: fixed', () => {
  it('treats `to` as inclusive', () => {
    expect(resolvePeriod({ kind: 'fixed', from: '2026-04-01', to: '2026-12-09' }, TODAY)).toEqual({
      from: '2026-04-01',
      toExclusive: '2026-12-10',
      label: '1 Apr 2026 – 9 Dec 2026',
    });
  });
  it('rolls over month, year and leap-day boundaries', () => {
    expect(resolvePeriod({ kind: 'fixed', from: '2026-12-01', to: '2026-12-31' }, TODAY).toExclusive).toBe('2027-01-01');
    expect(resolvePeriod({ kind: 'fixed', from: '2028-02-01', to: '2028-02-28' }, TODAY).toExclusive).toBe('2028-02-29');
    expect(resolvePeriod({ kind: 'fixed', from: '2028-02-01', to: '2028-02-29' }, TODAY).toExclusive).toBe('2028-03-01');
    expect(resolvePeriod({ kind: 'fixed', from: '2027-02-01', to: '2027-02-28' }, TODAY).toExclusive).toBe('2027-03-01');
  });
  it('single-day period has a single-date label', () => {
    expect(resolvePeriod({ kind: 'fixed', from: '2026-12-09', to: '2026-12-09' }, TODAY)).toEqual({
      from: '2026-12-09',
      toExclusive: '2026-12-10',
      label: '9 Dec 2026',
    });
  });
  it('rejects reversed ranges and impossible dates', () => {
    expect(() => resolvePeriod({ kind: 'fixed', from: '2026-12-09', to: '2026-12-08' }, TODAY)).toThrow(RangeError);
    expect(() => resolvePeriod({ kind: 'fixed', from: '2026-02-30', to: '2026-03-05' }, TODAY)).toThrow(RangeError);
    expect(() => resolvePeriod({ kind: 'fixed', from: '2026-2-3', to: '2026-03-05' }, TODAY)).toThrow(RangeError);
  });
});

describe('resolvePeriod: grantToDate', () => {
  it('runs from start through today inclusive', () => {
    expect(resolvePeriod({ kind: 'grantToDate', start: '2026-04-01' }, TODAY)).toEqual({
      from: '2026-04-01',
      toExclusive: '2026-12-10',
      label: '1 Apr 2026 – 9 Dec 2026',
    });
  });
  it('today at year end rolls over', () => {
    expect(resolvePeriod({ kind: 'grantToDate', start: '2026-01-01' }, '2026-12-31').toExclusive).toBe('2027-01-01');
  });
  it('start equal to today is a one-day window', () => {
    expect(resolvePeriod({ kind: 'grantToDate', start: TODAY }, TODAY)).toMatchObject({ toExclusive: '2026-12-10', label: '9 Dec 2026' });
  });
  it('rejects a start in the future', () => {
    expect(() => resolvePeriod({ kind: 'grantToDate', start: '2027-01-01' }, TODAY)).toThrow(RangeError);
  });
});

describe('localDate', () => {
  it('converts across timezones (Jira +0530 offset format)', () => {
    const t = '2026-12-09T23:30:00.000+0530'; // 18:00 UTC
    expect(localDate(t, 'Asia/Kolkata')).toBe('2026-12-09');
    expect(localDate(t, 'UTC')).toBe('2026-12-09');
    expect(localDate(t, 'America/Los_Angeles')).toBe('2026-12-09'); // 10:00 PST
    expect(localDate(t, 'Pacific/Auckland')).toBe('2026-12-10'); // 07:00 NZDT next day
  });
  it('IST: 20:00 UTC is already the next day', () => {
    expect(localDate('2026-09-30T20:00:00.000Z', 'Asia/Kolkata')).toBe('2026-10-01');
    expect(localDate('2026-09-30T20:00:00.000Z', 'UTC')).toBe('2026-09-30');
  });
  it('US zones: early UTC is the previous local day', () => {
    expect(localDate('2026-10-01T03:00:00.000Z', 'America/New_York')).toBe('2026-09-30'); // EDT, 23:00
    expect(localDate('2026-12-01T03:00:00.000Z', 'America/New_York')).toBe('2026-11-30'); // EST, 22:00
    expect(localDate('2026-07-01T06:59:59.000Z', 'America/Los_Angeles')).toBe('2026-06-30');
    expect(localDate('2026-07-01T07:00:00.000Z', 'America/Los_Angeles')).toBe('2026-07-01');
  });
  it('handles DST transition days', () => {
    expect(localDate('2026-03-08T06:59:59Z', 'America/New_York')).toBe('2026-03-08'); // 01:59 EST
    expect(localDate('2026-03-08T07:00:00Z', 'America/New_York')).toBe('2026-03-08'); // 03:00 EDT
    expect(localDate('2026-11-01T05:30:00Z', 'America/New_York')).toBe('2026-11-01'); // 01:30 EDT
  });
  it('accepts negative and colon offsets and Z', () => {
    expect(localDate('2026-07-01T00:30:00.000-0700', 'America/Los_Angeles')).toBe('2026-07-01');
    expect(localDate('2026-07-01T00:30:00.000-07:00', 'America/Los_Angeles')).toBe('2026-07-01');
    expect(localDate('2026-07-01T00:30:00Z', 'UTC')).toBe('2026-07-01');
  });
  it('throws on a bad instant or timezone', () => {
    expect(() => localDate('not a date', 'UTC')).toThrow(RangeError);
    expect(() => localDate('2026-07-01T00:30:00Z', 'Mars/Olympus')).toThrow(RangeError);
  });
});

describe('inPeriod', () => {
  const q3 = resolvePeriod({ kind: 'quarter', year: 2026, quarter: 3 }, TODAY);

  it('null is never in a period', () => {
    expect(inPeriod(null, q3, 'UTC')).toBe(false);
  });

  it('edges in UTC: first instant in, last minute in, next midnight out', () => {
    expect(inPeriod('2026-07-01T00:00:00.000+0000', q3, 'UTC')).toBe(true);
    expect(inPeriod('2026-06-30T23:59:59.999+0000', q3, 'UTC')).toBe(false);
    expect(inPeriod('2026-09-30T23:59:00.000+0000', q3, 'UTC')).toBe(true);
    expect(inPeriod('2026-10-01T00:00:00.000+0000', q3, 'UTC')).toBe(false);
  });

  it('edges in IST (UTC+5:30): local 23:59 on the last day is in, local midnight is out', () => {
    expect(inPeriod('2026-09-30T23:59:00.000+0530', q3, 'Asia/Kolkata')).toBe(true);
    expect(inPeriod('2026-10-01T00:00:00.000+0530', q3, 'Asia/Kolkata')).toBe(false);
    expect(inPeriod('2026-07-01T00:00:00.000+0530', q3, 'Asia/Kolkata')).toBe(true);
    expect(inPeriod('2026-06-30T23:59:59.000+0530', q3, 'Asia/Kolkata')).toBe(false);
    // Same instants seen from UTC land on different sides.
    expect(inPeriod('2026-10-01T00:00:00.000+0530', q3, 'UTC')).toBe(true); // 18:30 UTC on 30 Sep
  });

  it('edges in US Pacific (DST, UTC-7)', () => {
    expect(inPeriod('2026-09-30T23:59:00.000-0700', q3, 'America/Los_Angeles')).toBe(true);
    expect(inPeriod('2026-10-01T00:00:00.000-0700', q3, 'America/Los_Angeles')).toBe(false);
    expect(inPeriod('2026-07-01T00:00:00.000-0700', q3, 'America/Los_Angeles')).toBe(true);
    expect(inPeriod('2026-06-30T23:59:00.000-0700', q3, 'America/Los_Angeles')).toBe(false);
  });

  it('fixed and grantToDate windows include the whole inclusive end day', () => {
    const fixed = resolvePeriod({ kind: 'fixed', from: '2026-12-01', to: '2026-12-09' }, TODAY);
    expect(inPeriod('2026-12-09T23:59:59.000+0530', fixed, 'Asia/Kolkata')).toBe(true);
    expect(inPeriod('2026-12-10T00:00:00.000+0530', fixed, 'Asia/Kolkata')).toBe(false);
    const gtd = resolvePeriod({ kind: 'grantToDate', start: '2026-01-01' }, TODAY);
    expect(inPeriod('2026-12-09T23:59:59.000+0530', gtd, 'Asia/Kolkata')).toBe(true);
    expect(inPeriod('2026-12-10T00:00:00.000+0530', gtd, 'Asia/Kolkata')).toBe(false);
  });

  it('property: agrees with comparing the UTC date for the UTC zone', () => {
    const p = resolvePeriod({ kind: 'fixed', from: '2026-03-10', to: '2026-03-20' }, TODAY);
    fc.assert(
      fc.property(
        fc.date({ min: new Date('2026-03-01T00:00:00Z'), max: new Date('2026-03-31T23:59:59Z') }),
        (d) => {
          const iso = d.toISOString();
          const day = iso.slice(0, 10);
          expect(inPeriod(iso, p, 'UTC')).toBe(day >= p.from && day < p.toExclusive);
        },
      ),
    );
  });
});
