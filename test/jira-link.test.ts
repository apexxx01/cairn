import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { EvalContext, IssueLite, MetricSource } from '../src/core/contracts';
import { evaluate, jqlFor } from '../src/core/engine';
import { OPEN_IN_JIRA, OPEN_THE_SOURCE, evidenceLink, jiraSearchUrl } from '../src/core/jiraLink';
import { resolvePeriod } from '../src/core/period';
import { METRIC_LIBRARY } from '../src/core/profiles';

const SITE = 'https://example.atlassian.net';

/** The search a reader gets back out of an address, the way a browser reads it. */
const jqlOf = (url: string): string | null => new URL(url).searchParams.get('jql');

describe('jiraSearchUrl', () => {
  it('builds <site>/issues/?jql=<encoded search>', () => {
    expect(jiraSearchUrl(SITE, 'parent = RB-1 AND labels in ("session")')).toBe(
      `${SITE}/issues/?jql=parent%20%3D%20RB-1%20AND%20labels%20in%20(%22session%22)`,
    );
  });

  it('drops trailing slashes on the site', () => {
    expect(jiraSearchUrl(`${SITE}/`, 'a = b')).toBe(jiraSearchUrl(SITE, 'a = b'));
    expect(jiraSearchUrl(`${SITE}///`, 'a = b')).toBe(jiraSearchUrl(SITE, 'a = b'));
  });

  it('keeps a site with a path (a site served under /jira)', () => {
    expect(jiraSearchUrl('https://host.example/jira/', 'x')).toBe('https://host.example/jira/issues/?jql=x');
  });

  it('is byte-identical to the address the engine used before the helper existed', () => {
    const jql = 'parent = RB-1 AND labels in ("partner-school") AND resolved >= "2026-10-01"';
    expect(jiraSearchUrl(SITE, jql)).toBe(`${SITE}/issues/?jql=${encodeURIComponent(jql)}`);
  });

  it('survives quotes, backslashes, ampersands, hashes, plus signs, percent signs and unicode', () => {
    for (const jql of ['labels = "a\\"b"', 'summary ~ "R&D #1 + 100%"', 'labels = "ünï-çødé 子供 📚"', 'labels in ("a b", "c,d")', "labels = 'x'", 'a = "\\u0041"']) {
      expect(jqlOf(jiraSearchUrl(SITE, jql))).toBe(jql);
    }
  });

  it('does not throw on a lone surrogate, and says U+FFFD in its place', () => {
    const url = jiraSearchUrl(SITE, 'labels = "a\ud800b"');
    expect(jqlOf(url)).toBe('labels = "a�b"');
    expect(() => jiraSearchUrl(SITE, '\udc00')).not.toThrow();
  });

  it('handles a very long search and an empty one', () => {
    const long = `labels in (${Array.from({ length: 2000 }, (_, i) => `"label-${i}"`).join(', ')})`;
    expect(jqlOf(jiraSearchUrl(SITE, long))).toBe(long);
    expect(jiraSearchUrl(SITE, '')).toBe(`${SITE}/issues/?jql=`);
  });

  it('FUZZ: any well-formed search reads back exactly from the address, and the address is plain ASCII with no spaces', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary', maxLength: 400 }), (raw) => {
        const jql = raw.replace(/[\ud800-\udfff]/g, '');
        const url = jiraSearchUrl(SITE, jql);
        expect(jqlOf(url)).toBe(jql);
        expect(url).toMatch(/^[\x21-\x7e]+$/);
        expect(url.startsWith(`${SITE}/issues/?jql=`)).toBe(true);
        // One query parameter only: nothing in the search can add or end a parameter.
        expect([...new URL(url).searchParams.keys()]).toEqual(['jql']);
      }),
      { numRuns: 500 },
    );
  });

  it('FUZZ: with lone surrogates in the text it still returns an address and never throws', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'binary-ascii', maxLength: 50 }), fc.string({ unit: 'grapheme', maxLength: 50 }), fc.array(fc.integer({ min: 0xd800, max: 0xdfff }), { maxLength: 5 }), (a, b, lone) => {
        const jql = a + String.fromCharCode(...lone) + b;
        const url = jiraSearchUrl(SITE, jql);
        expect(new URL(url).searchParams.get('jql')).toBe(jql.replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�'));
      }),
      { numRuns: 300 },
    );
  });

  it('FUZZ: a trailing-slash site gives the same address as the plain one', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }).map((s) => s.replace(/[\ud800-\udfff]/g, '')), fc.integer({ min: 0, max: 4 }), (jql, slashes) => {
        expect(jiraSearchUrl(SITE + '/'.repeat(slashes), jql)).toBe(jiraSearchUrl(SITE, jql));
      }),
    );
  });
});

describe('every figure the engine counts carries the address of the search it counted with', () => {
  const period = resolvePeriod({ kind: 'fixed', from: '2026-10-01', to: '2026-12-11' }, '2026-12-12');
  const ctx = (issues: IssueLite[], over: Partial<EvalContext> = {}): EvalContext => ({
    epicKey: 'RB-1',
    issues,
    period,
    siteBaseUrl: SITE,
    parentJql: 'parent',
    timezone: 'UTC',
    ...over,
  });

  for (const d of Object.values(METRIC_LIBRARY)) {
    if (d.source.kind === 'manual') continue;
    it(`${d.id}: evidence.url is exactly the navigator address of evidence.jql, and that is the search the engine selects with`, () => {
      for (const parentJql of ['parent', 'epicLink'] as const) {
        const r = evaluate(d, d.id, ctx([], { parentJql }));
        const expected = jqlFor(d.source as Exclude<MetricSource, { kind: 'manual' }>, { epicKey: 'RB-1', period, parentJql });
        expect(r.evidence.jql).toBe(expected);
        expect(r.evidence.url).toBe(jiraSearchUrl(SITE, expected));
        expect(jqlOf(r.evidence.url as string)).toBe(expected);
      }
    });
  }

  it('a site address with trailing slashes still gives one clean address', () => {
    const d = METRIC_LIBRARY.work_added!;
    const r = evaluate(d, d.id, ctx([], { siteBaseUrl: `${SITE}//` }));
    expect(r.evidence.url).toBe(jiraSearchUrl(SITE, r.evidence.jql as string));
  });
});

describe('evidenceLink', () => {
  it('a Jira figure gets "Open in Jira" on the engine address', () => {
    const url = jiraSearchUrl(SITE, 'parent = RB-1');
    expect(evidenceLink({ jql: 'parent = RB-1', url })).toEqual({ href: url, label: OPEN_IN_JIRA, isJira: true });
    expect(OPEN_IN_JIRA).toBe('Open in Jira');
  });

  it('a hand-entered figure is never presented as a Jira search', () => {
    expect(evidenceLink({ jql: null, url: 'https://example.org/signin-sheet' })).toEqual({
      href: 'https://example.org/signin-sheet',
      label: OPEN_THE_SOURCE,
      isJira: false,
    });
  });

  it('gives nothing when there is no address, or one that is not http(s)', () => {
    expect(evidenceLink(null)).toBeNull();
    expect(evidenceLink(undefined)).toBeNull();
    expect(evidenceLink({ jql: null, url: null })).toBeNull();
    expect(evidenceLink({ jql: 'a', url: 'javascript:alert(1)' })).toBeNull();
    expect(evidenceLink({ jql: 'a', url: '' })).toBeNull();
    expect(evidenceLink({ jql: 'a', url: 'https://x.example/a b' })).toBeNull();
  });
});

describe('the screens never build a search address themselves', () => {
  const dir = path.join(__dirname, '..', 'src', 'ui');
  const files = fs.readdirSync(dir).filter((f) => /\.tsx?$/.test(f));

  it('no UI file writes /issues/?jql= or encodes a search', () => {
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      const text = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(text, f).not.toContain('/issues/?jql=');
      expect(text, f).not.toContain('encodeURIComponent');
    }
  });

  it('every screen that shows a figure result offers its link through the shared helper', () => {
    for (const f of ['ci.tsx', 'measures.tsx', 'panel.tsx']) {
      expect(fs.readFileSync(path.join(dir, f), 'utf8'), f).toContain('evidenceLink');
    }
  });
});
