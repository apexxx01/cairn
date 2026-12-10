/**
 * Break-it pass on hand-entered values: the "Link to the source" box becomes an ADF link mark on the page, and the
 * value box becomes a number a funder reads. Only plain http(s) links may through; blank or oddly punctuated numbers
 * must not turn into a silent 0 or a 10x error.
 */
import { describe, expect, it, vi } from 'vitest';
import fc from 'fast-check';
import type { MetricResult, ReportModel } from '../src/core/contracts';

vi.mock('../src/adapters/jira', () => ({}));
vi.mock('../src/adapters/confluence', () => ({}));
vi.mock('../src/adapters/store', () => ({}));

import { httpUrlOrNull, toAdf, type AdfNode } from '../src/core/render/adf';
import { parseTypedNumber } from '../src/core/measures';
import { evaluate } from '../src/core/engine';
import { resolvePeriod } from '../src/core/period';
import { checkedManual } from '../src/service';

const NOW = '2026-12-09T12:00:00.000+0530';
const SITE = 'https://reading-buddies.atlassian.net';

const BAD_LINKS = [
  'javascript:alert(1)',
  'JavaScript:alert(1)',
  'JAVASCRIPT:alert(1)',
  ' javascript:alert(1)',
  'java\nscript:alert(1)',
  'java\tscript:alert(1)',
  'java\u0000script:alert(1)',
  'jav&#x61;script:alert(1)',
  '&#106;avascript:alert(1)',
  'javascript://example.com/%0aalert(1)',
  'https://x.com\njavascript:alert(1)',
  'https://x.com/ javascript:alert(1)',
  'data:text/html,<script>alert(1)</script>',
  'DATA:text/html;base64,PHNjcmlwdD4=',
  'vbscript:msgbox(1)',
  'VBScript:msgbox(1)',
  'file:///etc/passwd',
  'ftp://example.com/x',
  'mailto:a@b.com',
  'tel:+1234',
  'blob:https://example.com/uuid',
  '//example.com/x',
  '/relative/path',
  './x',
  '../x',
  'example.com',
  'www.example.com',
  'https:example.com',
  'https:/example.com',
  'https//example.com',
  'http://',
  'https://',
  'https:// example.com',
  'https://exa mple.com',
  'https://example.com/a b',
  'https://\u2028example.com',
  'https://example.com\u202e/fdp',
  'https://user:pass@example.com',
  'https://example.com@evil.com',
  'https://trusted.org:443@evil.com/',
  'https://[::1',
  'https://%00',
  '',
  '   ',
  'https://' + 'a'.repeat(600) + '.com',
];

// An absolute address padded or shouted is still a fine link once normalised.
const GOOD_LINKS: Array<[string, string]> = [
  ['https://example.org/sheet', 'https://example.org/sheet'],
  ['http://example.org/sheet', 'http://example.org/sheet'],
  ['  https://example.org/sheet  ', 'https://example.org/sheet'],
  ['\thttps://example.org/sheet\n', 'https://example.org/sheet'],
  ['HTTPS://Example.ORG/Sheet', 'https://example.org/Sheet'],
  ['HtTp://example.org', 'http://example.org/'],
  ['https://example.org/a?b=c&d=e#frag', 'https://example.org/a?b=c&d=e#frag'],
  ['https://docs.google.com/spreadsheets/d/1AbC/edit#gid=0', 'https://docs.google.com/spreadsheets/d/1AbC/edit#gid=0'],
  ['https://example.org/café', 'https://example.org/caf%C3%A9'],
  ['https://münchen.example/x', 'https://xn--mnchen-3ya.example/x'],
];

function linkHrefs(node: unknown, out: string[] = []): string[] {
  const n = node as AdfNode;
  for (const m of n.marks ?? []) if (m.type === 'link') out.push(String(m.attrs?.href));
  for (const c of n.content ?? []) linkHrefs(c, out);
  return out;
}

describe('fuzz: the Link to the source field', () => {
  it('rejects every javascript:, data:, vbscript:, relative, scheme-less, padded-inside and credentialed variant', () => {
    for (const bad of BAD_LINKS) expect(httpUrlOrNull(bad, 500), JSON.stringify(bad)).toBeNull();
  });

  it('accepts real http(s) links (trimmed, upper-case scheme and host normalised, unicode percent/punycode-encoded)', () => {
    for (const [raw, want] of GOOD_LINKS) expect(httpUrlOrNull(raw, 500), raw).toBe(want);
  });

  it('REGRESSION the old check was only /^https?:\\/\\//i: whitespace inside, credentials and unparseable hosts got through', () => {
    // Every one of these matched the old regex yet is not a clean link.
    for (const slipped of ['https://example.com/a b', 'https://example.com\njavascript:alert(1)', 'https://user:pass@example.com', 'https://', 'https://[::1', 'https://x\u202e.com']) {
      expect(/^https?:\/\//i.test(slipped)).toBe(true);
      expect(httpUrlOrNull(slipped, 500), JSON.stringify(slipped)).toBeNull();
    }
  });

  it('property: whatever comes out is an http(s) URL with no whitespace, control or bidi characters, and is idempotent', () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string({ unit: 'binary' }), fc.fullUnicodeString(), fc.constantFrom(...BAD_LINKS, ...GOOD_LINKS.map((g) => g[0])), fc.tuple(fc.constantFrom('http://', 'https://', 'HTTPS://', ' https://'), fc.fullUnicodeString()).map(([a, b]) => a + b)),
        (raw) => {
          const out = httpUrlOrNull(raw);
          if (out === null) return;
          expect(out).toMatch(/^https?:\/\/[^\s]+$/);
          expect(/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(out)).toBe(false);
          expect(out).not.toMatch(/^https?:\/\/[^/]*@/);
          expect(httpUrlOrNull(out)).toBe(out);
        },
      ),
      { numRuns: 3000 },
    );
  });

  it('non-strings are rejected, not coerced', () => {
    for (const v of [null, undefined, 5, {}, [], ['https://a.com'], { toString: () => 'https://a.com' }]) expect(httpUrlOrNull(v)).toBeNull();
  });

  it('checkedManual (the Measures editor path) throws for every bad link and stores the normalised good one', () => {
    for (const bad of BAD_LINKS.filter((b) => b.trim() !== '')) {
      expect(() => checkedManual({ value: 5, evidenceUrl: bad }, 'T', 'acct', NOW), JSON.stringify(bad)).toThrow(/does not look right/);
    }
    for (const [raw, want] of GOOD_LINKS) expect(checkedManual({ value: 5, evidenceUrl: raw }, 'T', 'acct', NOW)?.evidenceUrl).toBe(want);
    expect(checkedManual({ value: 5, evidenceUrl: '   ' }, 'T', 'acct', NOW)?.evidenceUrl).toBeNull(); // blank = no link
    expect(checkedManual({ value: 5 }, 'T', 'acct', NOW)?.evidenceUrl).toBeNull();
  });

  it('REGRESSION a stored value that already carries a bad link (old data, edited storage) never becomes a link mark on the page', () => {
    for (const bad of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', ' https://a.com/x y', '/relative', 'vbscript:x']) {
      const model = modelWithManual(bad);
      const adf = toAdf(model, { siteBaseUrl: SITE });
      const hrefs = linkHrefs(adf);
      expect(hrefs.length).toBeGreaterThan(0); // the CI marker link is still there
      for (const h of hrefs) expect(h, bad).toMatch(/^https:\/\/reading-buddies\.atlassian\.net\//);
      // and the page can still be checked: the marker survives on the fallback address
      expect(hrefs.some((h) => h.includes('cairnMetric=books_distributed'))).toBe(true);
    }
  });

  it('a good hand-entered link becomes the evidence link and carries the CI marker', () => {
    const adf = toAdf(modelWithManual('HTTPS://Example.org/sheet'), { siteBaseUrl: SITE });
    const hrefs = linkHrefs(adf);
    expect(hrefs).toContain('https://example.org/sheet');
    expect(hrefs).toContain('https://example.org/sheet?cairnMetric=books_distributed');
  });
});

function modelWithManual(evidenceUrl: string): ReportModel {
  const def = { id: 'books_distributed', label: 'Books distributed', unit: 'books', source: { kind: 'manual' as const } };
  const period = resolvePeriod({ kind: 'quarter', year: 2026, quarter: 3 }, '2026-12-09');
  const result: MetricResult = evaluate(
    def,
    'books_distributed',
    { epicKey: 'READ-1', issues: [], period, siteBaseUrl: SITE, parentJql: 'parent', timezone: 'UTC' },
    { value: 1250, ownerAccountId: 'a', enteredBy: 'Tendai', evidenceUrl, note: 'sign-in sheets', updatedAt: NOW },
  );
  return {
    schemaVersion: 1,
    title: 't',
    programmeName: 'P',
    epicKey: 'READ-1',
    funder: { id: 'f', name: 'F', shortName: 'F' },
    period,
    generatedAt: NOW,
    sections: [{ title: 'S', rows: [{ item: { kind: 'metric', metricId: 'books_distributed', required: true }, result }], narratives: [] }],
    readiness: { pct: 100, requiredTotal: 1, requiredOk: 1, missing: [] },
    unclassified: { issueKeys: [], truncated: false, count: 0 },
    fingerprint: 'x',
  } as ReportModel;
}

describe('fuzz: the value box', () => {
  it('REGRESSION blank or whitespace-only text is "nothing typed", not 0', () => {
    for (const blank of ['', ' ', '   ', '\t', '\n', '\u00a0', ' ']) {
      expect(checkedManual({ value: blank }, 'T', 'a', NOW), JSON.stringify(blank)).toBeNull();
    }
  });

  it('REGRESSION a decimal comma ("37,5") is refused instead of silently becoming 375; thousands commas still work', () => {
    expect(() => checkedManual({ value: '37,5' }, 'T', 'a', NOW)).toThrow(/not a number/);
    expect(() => checkedManual({ value: '1,2,3' }, 'T', 'a', NOW)).toThrow(/not a number/);
    expect(() => checkedManual({ value: '1,25' }, 'T', 'a', NOW)).toThrow(/not a number/);
    expect(checkedManual({ value: '1,250' }, 'T', 'a', NOW)?.value).toBe(1250);
    expect(checkedManual({ value: '1,250,000.5' }, 'T', 'a', NOW)?.value).toBe(1250000.5);
    expect(checkedManual({ value: ' 120 ' }, 'T', 'a', NOW)?.value).toBe(120);
    expect(checkedManual({ value: '37.5' }, 'T', 'a', NOW)?.value).toBe(37.5);
    expect(checkedManual({ value: '-4' }, 'T', 'a', NOW)?.value).toBe(-4);
  });

  it('refuses hex, exponent, words, arrays, objects, booleans, NaN and Infinity, and anything past 1e12', () => {
    for (const bad of ['0x10', '1e3', '1e400', 'twelve', '12 children', '--5', '5-', '1.2.3', '', 'Infinity', 'NaN', true, false, {}, [], [5], ['5'], NaN, Infinity, -Infinity, 1e13, '1000000000001']) {
      if (bad === '') continue; // blank is "no value", covered above
      expect(parseTypedNumber(bad) === null || Math.abs(parseTypedNumber(bad) as number) > 1e12, String(bad)).toBe(true);
      if (typeof bad !== 'string' || bad.trim() !== '') expect(() => checkedManual({ value: bad }, 'T', 'a', NOW), JSON.stringify(bad)).toThrow(/not a number/);
    }
  });

  it('property: every plain decimal round-trips exactly through parseTypedNumber', () => {
    fc.assert(
      fc.property(fc.integer({ min: -1_000_000_000, max: 1_000_000_000 }), fc.nat({ max: 999 }), fc.boolean(), (i, frac, grouped) => {
        const text = `${grouped ? i.toLocaleString('en-US') : String(i)}${frac > 0 ? `.${frac}` : ''}`;
        const want = Number(`${i}${frac > 0 ? `.${frac}` : ''}`);
        // "-0.5" style: integer part -0 prints as "0"; skip the sign-loss corner, which is not a parsing question
        if (i === 0 && text.startsWith('-')) return;
        expect(parseTypedNumber(text)).toBe(want);
      }),
      { numRuns: 1000 },
    );
  });
});
