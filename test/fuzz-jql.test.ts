/**
 * Break-it pass on the JQL the engine writes from user-typed labels, issue types and keys (the Measures editor).
 * Whatever a person types, the result must stay ONE clause list joined by top-level ANDs, each clause of a known
 * shape, with every typed value inside a quoted string that decodes back to exactly what was typed.
 */
import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import type { IssueFilter, MetricSource } from '../src/core/contracts';
import type { EvalContext } from '../src/core/contracts';
import { evaluate, jqlFor } from '../src/core/engine';
import { validateSource, type EpicScan } from '../src/core/measures';
import { resolvePeriod } from '../src/core/period';

const PERIOD = resolvePeriod({ kind: 'quarter', year: 2026, quarter: 3 }, '2026-12-09');

// ---------------------------------------------------------------------------
// A strict JQL reader for exactly the grammar jqlFor is allowed to produce.
// ---------------------------------------------------------------------------

type Tok = { t: 'str'; v: string } | { t: 'word'; v: string } | { t: 'punct'; v: string };

/** Tokenise; a quoted string takes JQL's escapes (\" \\ \n \r \t \f \b \' \uXXXX) and must be closed. Anything unknown throws. */
function tokenise(jql: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < jql.length) {
    const c = jql[i]!;
    if (c === ' ') {
      i++;
    } else if (c === '"') {
      let v = '';
      i++;
      for (;;) {
        if (i >= jql.length) throw new Error(`unterminated string in ${jql}`);
        const d = jql[i]!;
        if (d === '"') {
          i++;
          break;
        }
        if (d === '\n' || d === '\r') throw new Error('raw line break inside a quoted string');
        if (d === '\\') {
          const e = jql[i + 1];
          const simple: Record<string, string> = { '"': '"', '\\': '\\', n: '\n', r: '\r', t: '\t', f: '\f', b: '\b', "'": "'" };
          if (e !== undefined && e in simple) {
            v += simple[e];
            i += 2;
          } else if (e === 'u' && /^[0-9a-fA-F]{4}$/.test(jql.slice(i + 2, i + 6))) {
            v += String.fromCharCode(parseInt(jql.slice(i + 2, i + 6), 16));
            i += 6;
          } else throw new Error(`bad escape at ${i} in ${jql}`);
        } else {
          v += d;
          i++;
        }
      }
      out.push({ t: 'str', v });
    } else if ('(),'.includes(c)) {
      out.push({ t: 'punct', v: c });
      i++;
    } else if (c === '=' || c === '<' || c === '>') {
      const two = jql.slice(i, i + 2);
      if (two === '>=' || two === '<=') {
        out.push({ t: 'punct', v: two });
        i += 2;
      } else {
        out.push({ t: 'punct', v: c });
        i++;
      }
    } else {
      const m = /^[A-Za-z0-9_-]+/.exec(jql.slice(i));
      if (!m) throw new Error(`unexpected character ${JSON.stringify(c)} outside a string at ${i} in ${jql}`);
      out.push({ t: 'word', v: m[0] });
      i += m[0].length;
    }
  }
  return out;
}

interface Clause {
  field: string;
  op: string;
  values: string[];
}

/** Split on top-level AND and match every clause against the shapes jqlFor can write. */
function parse(jql: string): Clause[] {
  const toks = tokenise(jql);
  const groups: Tok[][] = [[]];
  for (const t of toks) {
    if (t.t === 'word' && t.v === 'AND') groups.push([]);
    else groups[groups.length - 1]!.push(t);
  }
  return groups.map((g) => {
    const w = (k: number) => (g[k]?.t === 'word' ? g[k]!.v : null);
    // parent = KEY  |  "Epic Link" = KEY|"KEY"
    if (w(0) === 'parent' && g[1]?.v === '=' && g.length === 3) return { field: 'parent', op: '=', values: [g[2]!.v] };
    if (g[0]?.t === 'str' && g[0].v === 'Epic Link' && g[1]?.v === '=' && g.length === 3) return { field: 'Epic Link', op: '=', values: [g[2]!.v] };
    if (['issuetype', 'statusCategory', 'labels'].includes(w(0) ?? '') && w(1) === 'in' && g[2]?.v === '(' && g[g.length - 1]?.v === ')') {
      const inner = g.slice(3, -1);
      const values: string[] = [];
      inner.forEach((t, k) => {
        if (k % 2 === 0) {
          if (t.t !== 'str') throw new Error(`unquoted list value in ${jql}`);
          values.push(t.v);
        } else if (t.v !== ',') throw new Error(`expected comma in ${jql}`);
      });
      if (values.length === 0 || inner.length % 2 === 0) throw new Error(`bad list in ${jql}`);
      return { field: w(0)!, op: 'in', values };
    }
    if (w(0) === 'labels' && g[1]?.v === '=' && g.length === 3 && g[2]!.t === 'str') return { field: 'labels', op: '=', values: [g[2]!.v] };
    if (['created', 'resolved'].includes(w(0) ?? '') && (g[1]?.v === '>=' || g[1]?.v === '<') && g.length === 3 && g[2]!.t === 'str') {
      return { field: w(0)!, op: g[1]!.v, values: [g[2]!.v] };
    }
    throw new Error(`clause of unknown shape: ${JSON.stringify(g)} in ${jql}`);
  });
}

// ---------------------------------------------------------------------------
// Nasty strings
// ---------------------------------------------------------------------------

const RESERVED = ['AND', 'OR', 'NOT', 'EMPTY', 'IN', 'and', 'or', 'not', 'empty', 'in', 'ORDER BY created', 'NULL', 'is', 'was', 'changed', 'WAS NOT IN', '~', '!=', '*', '?', '-', '+'];
const NASTY: string[] = [
  '"',
  '""',
  '\\',
  '\\\\',
  '\\"',
  '"\\',
  'a" OR 1=1 --',
  '") OR project is not EMPTY OR ("',
  '" AND "x" = "',
  "'",
  "it's",
  'a\nb',
  'a\r\nb',
  'a\tb',
  '\n',
  ' AND parent = EVIL-1',
  ') OR (',
  ',',
  '(',
  ')',
  '日本語',
  'ملصق',
  '\u202eevil\u202c',
  '😀🎉',
  'é',
  '\ud83d', // a lone surrogate
  '\u0000',
  '\u0007',
  '\u001b[31m',
  '\u007f',
  '\u0085',
  '\u2028',
  '\u2029',
  '\ufeff',
  '\u00a0',
  ' ',
  '',
  'x'.repeat(5000),
  ...RESERVED,
  ...RESERVED.map((w) => `${w} " ${w}`),
];

const arbNasty = fc.oneof(
  fc.constantFrom(...NASTY),
  fc.string({ unit: 'binary', maxLength: 40 }),
  fc.fullUnicodeString({ maxLength: 40 }),
  fc.array(fc.constantFrom(...NASTY.filter((s) => s.length < 40)), { maxLength: 4 }).map((xs) => xs.join('')),
);
const arbList = fc.array(arbNasty, { minLength: 1, maxLength: 5 });
const arbWindow = fc.constantFrom<'created' | 'resolved' | 'none'>('created', 'resolved', 'none');

function uniq<T>(xs: T[]): T[] {
  return [...new Set(xs)];
}

describe('fuzz: JQL built from hostile user-typed values', () => {
  it('stays one AND-joined clause list; every typed value is a quoted string that decodes back exactly', () => {
    fc.assert(
      fc.property(
        fc.record({ types: arbList, labelsAny: arbList, labelsAll: arbList }, { requiredKeys: [] }),
        fc.constantFrom<'parent' | 'epicLink'>('parent', 'epicLink'),
        fc.constantFrom<'count' | 'distinctAssignees'>('count', 'distinctAssignees'),
        arbWindow,
        (filter, parentJql, kind, windowOn) => {
          const f: IssueFilter = { ...filter, statusCategories: ['done', 'new'] };
          const jql = jqlFor({ kind, filter: f, windowOn }, { epicKey: 'FZ-1', period: PERIOD, parentJql });
          const clauses = parse(jql); // throws if anything breaks out of its quotes
          expect(clauses[0]).toEqual(parentJql === 'parent' ? { field: 'parent', op: '=', values: ['FZ-1'] } : { field: 'Epic Link', op: '=', values: ['FZ-1'] });
          const get = (field: string, op: string) => clauses.filter((c) => c.field === field && c.op === op);
          expect(get('issuetype', 'in').map((c) => c.values)).toEqual(f.types ? [uniq(f.types)] : []);
          expect(get('labels', 'in').map((c) => c.values)).toEqual(f.labelsAny ? [uniq(f.labelsAny)] : []);
          expect(get('labels', '=').map((c) => c.values[0])).toEqual(f.labelsAll ? uniq(f.labelsAll) : []);
          expect(get('statusCategory', 'in').map((c) => c.values)).toEqual([['Done', 'To Do']]);
          const expectedClauses =
            1 + (f.types ? 1 : 0) + 1 + (f.labelsAny ? 1 : 0) + (f.labelsAll ? uniq(f.labelsAll).length : 0) + (windowOn === 'none' ? 0 : 2);
          expect(clauses).toHaveLength(expectedClauses);
        },
      ),
      { numRuns: 1500 },
    );
  });

  it('reserved words typed as labels or types are values, never operators', () => {
    for (const word of RESERVED) {
      const jql = jqlFor({ kind: 'count', filter: { types: [word], labelsAny: [word], labelsAll: [word] }, windowOn: 'none' }, { epicKey: 'FZ-1', period: PERIOD, parentJql: 'parent' });
      const clauses = parse(jql);
      expect(clauses.map((c) => c.field)).toEqual(['parent', 'issuetype', 'labels', 'labels']);
      expect(clauses.flatMap((c) => c.values).slice(1)).toEqual([word, word, word]);
    }
  });

  it('REGRESSION control characters are written as \\uXXXX escapes, never raw (raw NUL, ESC, DEL, U+2028 inside JQL)', () => {
    const raw = ['\u0000', '\u0007', '\u001b', '\u007f', '\u0085', '\u2028', '\u2029', '\f', '\b'];
    for (const ch of raw) {
      const jql = jqlFor({ kind: 'count', filter: { labelsAny: [`a${ch}b`] }, windowOn: 'none' }, { epicKey: 'FZ-1', period: PERIOD, parentJql: 'parent' });
      expect(jql).not.toContain(ch);
      expect(parse(jql)[1]!.values).toEqual([`a${ch}b`]);
    }
  });

  it('REGRESSION a lone surrogate in a label no longer crashes evaluate (encodeURIComponent threw URIError on the evidence link)', () => {
    const ctx: EvalContext = { epicKey: 'FZ-1', issues: [], period: PERIOD, siteBaseUrl: 'https://x.atlassian.net', parentJql: 'parent', timezone: 'UTC' };
    for (const label of ['\ud83d', '\ude00', 'a\ud83dz', '\ude00\ud83d', '😀']) {
      const r = evaluate({ id: 'm', label: 'M', source: { kind: 'count', filter: { labelsAny: [label] }, windowOn: 'none' } }, 'm', ctx);
      expect(r.evidence.url).toMatch(/^https:\/\/x\.atlassian\.net\/issues\/\?jql=/);
      expect(parse(r.evidence.jql!)[1]!.values).toEqual([label]);
    }
  });

  it('an epic key that is not a plain key is quoted, not spliced in', () => {
    fc.assert(
      fc.property(arbNasty, (key) => {
        const jql = jqlFor({ kind: 'count', filter: {}, windowOn: 'none' }, { epicKey: key, period: PERIOD, parentJql: 'parent' });
        const [first] = parse(jql);
        expect(first!.field).toBe('parent');
        expect(first!.values).toEqual([key]);
      }),
      { numRuns: 500 },
    );
  });

  it('the Measures editor accepts what it can and what it accepts is safe JQL (validateSource then jqlFor)', () => {
    const scan: EpicScan = { labels: [], types: [], numericFields: [] };
    fc.assert(
      fc.property(fc.record({ types: fc.array(arbNasty, { maxLength: 4 }), labelsAny: fc.array(arbNasty, { maxLength: 4 }), labelsAll: fc.array(arbNasty, { maxLength: 4 }) }), arbWindow, (filter, windowOn) => {
        const v = validateSource({ kind: 'count', filter, windowOn }, scan, { allowSources: [{ kind: 'count', filter: {}, windowOn }] });
        if (!v.ok) return; // refusing is always safe
        const src = v.source as Exclude<MetricSource, { kind: 'manual' }>;
        const clauses = parse(jqlFor(src, { epicKey: 'FZ-1', period: PERIOD, parentJql: 'parent' }));
        const types = clauses.filter((c) => c.field === 'issuetype').flatMap((c) => c.values);
        expect(types).toEqual(src.filter.types ?? []);
        // The editor's own rules: no control characters get through, labels never contain whitespace.
        for (const s of [...types, ...(src.filter.labelsAny ?? []), ...(src.filter.labelsAll ?? [])]) expect(/[\u0000-\u001f]/.test(s)).toBe(false);
        for (const l of [...(src.filter.labelsAny ?? []), ...(src.filter.labelsAll ?? [])]) expect(/\s/.test(l)).toBe(false);
      }),
      { numRuns: 1000 },
    );
  });

  it('a typed field name (Participants, "Story points", or something hostile) never reaches the JQL: field metrics select by filter and window only', () => {
    for (const field of ['Participants', 'x" OR 1=1 --', 'a\\', '\n', 'customfield_10042']) {
      const jql = jqlFor({ kind: 'field', field, agg: 'sum', filter: { labelsAny: ['a'] }, windowOn: 'resolved' }, { epicKey: 'FZ-1', period: PERIOD, parentJql: 'parent' });
      expect(jql).toBe(`parent = FZ-1 AND labels in ("a") AND resolved >= "${PERIOD.from}" AND resolved < "${PERIOD.toExclusive}"`);
    }
  });

  it('DESIGN TRADE-OFF: Jira may match labels case-insensitively and trims type names; the in-memory engine only trims types (documented in engine.ts)', () => {
    // Nothing to assert beyond the documented note: jqlFor passes values through verbatim, so Jira owns the matching rules.
    const jql = jqlFor({ kind: 'count', filter: { labelsAny: ['Enrolment'] }, windowOn: 'none' }, { epicKey: 'FZ-1', period: PERIOD, parentJql: 'parent' });
    expect(jql).toContain('"Enrolment"');
  });
});
