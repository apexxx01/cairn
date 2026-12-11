/**
 * Period resolution and site-local date handling. Pure: the current date is always passed in.
 *
 * Conventions (documented here because funders disagree):
 *  - Every resolved Period is a half-open window [from, toExclusive) of site-local calendar dates.
 *  - 'quarter' without fiscalStartMonth is a calendar quarter: Q1 = Jan-Mar ... Q4 = Oct-Dec of `year`.
 *  - 'quarter' with fiscalStartMonth = M uses `year` as the calendar year in which the fiscal year
 *    BEGINS (so a fiscal year starting April 2026 and ending March 2027 is "FY2026"). Q1 starts on the
 *    1st of month M of `year`; each following quarter is three months later and may fall in year + 1.
 *    Example: fiscalStartMonth 4, year 2026, quarter 4 = 1 Jan 2027 - 31 Mar 2027, labeled
 *    "Q4 FY2026 (1 Jan 2027 – 31 Mar 2027)". Fiscal labels always carry explicit years on both dates.
 *  - 'fixed' takes an inclusive `to` as a human reads it, so toExclusive = to + 1 day.
 *  - 'grantToDate' runs from `start` through today inclusive, so toExclusive = today + 1 day.
 *  - Invalid input (bad dates, month/quarter out of range, to before from, start after today) throws RangeError:
 *    a mis-configured period must be loud, not a silently empty report.
 */
import type { IsoDate, IsoDateTime, Period, PeriodSpec } from './contracts';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

function toIso(y: number, m: number, d: number): IsoDate {
  return `${pad(y, 4)}-${pad(m)}-${pad(d)}`;
}

/** Parse and validate "YYYY-MM-DD" (rejects 2026-02-30 and friends). */
function parseIso(date: IsoDate): { y: number; m: number; d: number } {
  const match = ISO_DATE.exec(date);
  if (!match) throw new RangeError(`Invalid date "${date}": expected YYYY-MM-DD`);
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const probe = new Date(Date.UTC(2000, m - 1, d));
  probe.setUTCFullYear(y);
  if (probe.getUTCFullYear() !== y || probe.getUTCMonth() !== m - 1 || probe.getUTCDate() !== d) {
    throw new RangeError(`Invalid calendar date "${date}"`);
  }
  return { y, m, d };
}

function addDays(date: IsoDate, days: number): IsoDate {
  const { y, m, d } = parseIso(date);
  const t = new Date(Date.UTC(2000, m - 1, d));
  t.setUTCFullYear(y);
  t.setUTCDate(t.getUTCDate() + days);
  return toIso(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}

/** "1 Jul" or, with withYear, "1 Jul 2026". */
function human(date: IsoDate, withYear: boolean): string {
  const { y, m, d } = parseIso(date);
  return `${d} ${MONTHS[m - 1]}${withYear ? ` ${y}` : ''}`;
}

/**
 * The reporting window as a reader would say it, built from the same dates the engine filters on (not from the label):
 * "between 1 Oct and 11 Dec 2026", "between 15 Dec 2026 and 10 Jan 2027" or "on 12 Dec 2026". Dates are inclusive. A period
 * whose dates cannot be read falls back to "during <label>".
 */
export function periodRangePhrase(period: Period): string {
  try {
    const first = parseIso(period.from);
    const last = parseIso(addDays(period.toExclusive, -1));
    if (period.from === addDays(period.toExclusive, -1)) return `on ${human(period.from, true)}`;
    const lastText = human(addDays(period.toExclusive, -1), true);
    return `between ${human(period.from, first.y !== last.y)} and ${lastText}`;
  } catch (e) {
    if (e instanceof RangeError) return `during ${period.label}`;
    throw e;
  }
}

function assertInt(name: string, value: number, min: number, max: number): void {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer between ${min} and ${max}, got ${value}`);
  }
}

export function resolvePeriod(spec: PeriodSpec, today: IsoDate): Period {
  switch (spec.kind) {
    case 'fixed': {
      parseIso(spec.from);
      parseIso(spec.to);
      if (spec.to < spec.from) throw new RangeError(`Period ends (${spec.to}) before it starts (${spec.from})`);
      const label =
        spec.from === spec.to ? human(spec.from, true) : `${human(spec.from, true)} – ${human(spec.to, true)}`;
      return { from: spec.from, toExclusive: addDays(spec.to, 1), label };
    }
    case 'quarter': {
      const fsm = spec.fiscalStartMonth ?? 1;
      assertInt('year', spec.year, 1000, 9999);
      assertInt('quarter', spec.quarter, 1, 4);
      assertInt('fiscalStartMonth', fsm, 1, 12);
      const startIdx = fsm - 1 + 3 * (spec.quarter - 1); // months since January of `year`
      const from = toIso(spec.year + Math.floor(startIdx / 12), (startIdx % 12) + 1, 1);
      const endIdx = startIdx + 3;
      const toExclusive = toIso(spec.year + Math.floor(endIdx / 12), (endIdx % 12) + 1, 1);
      const last = addDays(toExclusive, -1);
      const label =
        fsm === 1
          ? `Q${spec.quarter} ${spec.year} (${human(from, false)} – ${human(last, false)})`
          : `Q${spec.quarter} FY${spec.year} (${human(from, true)} – ${human(last, true)})`;
      return { from, toExclusive, label };
    }
    case 'month': {
      assertInt('year', spec.year, 1000, 9999);
      assertInt('month', spec.month, 1, 12);
      const from = toIso(spec.year, spec.month, 1);
      const toExclusive = spec.month === 12 ? toIso(spec.year + 1, 1, 1) : toIso(spec.year, spec.month + 1, 1);
      return { from, toExclusive, label: `${MONTHS[spec.month - 1]} ${spec.year}` };
    }
    case 'grantToDate': {
      parseIso(spec.start);
      parseIso(today);
      if (spec.start > today) throw new RangeError(`Grant starts (${spec.start}) after today (${today})`);
      const label =
        spec.start === today ? human(today, true) : `${human(spec.start, true)} – ${human(today, true)}`;
      return { from: spec.start, toExclusive: addDays(today, 1), label };
    }
  }
}

const formatters = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timezone: string): Intl.DateTimeFormat {
  let f = formatters.get(timezone);
  if (!f) {
    // Throws RangeError for an unknown IANA zone, which is the right failure.
    f = new Intl.DateTimeFormat('en-US', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
    formatters.set(timezone, f);
  }
  return f;
}

/** Jira writes offsets as "+0530"; the ECMAScript parser is only guaranteed to take "+05:30". */
function parseInstant(instant: IsoDateTime): Date {
  const normalised = instant.replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const t = new Date(normalised);
  if (Number.isNaN(t.getTime())) throw new RangeError(`Invalid instant "${instant}"`);
  return t;
}

/** Site-local calendar date of an instant. */
export function localDate(instant: IsoDateTime, timezone: string): IsoDate {
  const parts = formatterFor(timezone).formatToParts(parseInstant(instant));
  const get = (type: string): string => parts.find((p) => p.type === type)?.value ?? '';
  return `${get('year').padStart(4, '0')}-${get('month')}-${get('day')}`;
}

/** True when the instant's site-local date lies in [from, toExclusive). A null instant is never in a period. */
export function inPeriod(instant: IsoDateTime | null, period: Period, timezone: string): boolean {
  if (instant === null) return false;
  const d = localDate(instant, timezone);
  return d >= period.from && d < period.toExclusive;
}
