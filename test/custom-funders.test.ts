import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { createHash } from 'node:crypto';
import {
  CUSTOM_ID_PATTERN,
  MAX_CUSTOM_FUNDERS,
  MAX_FUNDER_NAME,
  MAX_HEADING,
  MAX_LABEL,
  MAX_LIBRARY_BYTES,
  MAX_MEASURES,
  MAX_PROFILE_BYTES,
  MAX_QUESTION,
  MAX_QUESTIONS,
  capacityProblem,
  cleanText,
  headingFor,
  isCustomFunderId,
  newCustomFunderId,
  parseStoredFunder,
  parseStoredLibrary,
  toInput,
  validateCustomFunder,
} from '../src/core/customFunders';
import { METRIC_LIBRARY, PROFILES, defaultGrantConfig, getProfile } from '../src/core/profiles';

const ID = 'custom_ab12cd34';
const ok = (input: unknown, existing: Array<{ id: string; name: string; shortName: string }> = []) => {
  const v = validateCustomFunder(input, { id: ID, existing });
  if (!v.ok) throw new Error(JSON.stringify(v.problems));
  return v.profile;
};
const bad = (input: unknown, existing: Array<{ id: string; name: string; shortName: string }> = []) => {
  const v = validateCustomFunder(input, { id: ID, existing });
  if (v.ok) throw new Error('expected problems');
  return v.problems;
};
const m = (metricId: string, extra: Record<string, unknown> = {}) => ({ metricId, ...extra });

describe('built-in profiles are untouched', () => {
  it('PROFILES and METRIC_LIBRARY serialize to the exact bytes they had before custom funders existed', () => {
    const sha = (v: unknown) => createHash('sha256').update(JSON.stringify(v)).digest('hex');
    expect(sha(PROFILES)).toBe('63432cbd57b6861a399abcac7f9f5e9c40f99de3ed7f035cd61a6c6dfd25c815');
    expect(sha(METRIC_LIBRARY)).toBe('e569e22cfc64ed7e4ac540b3741363f57971bd19fcf1ee4289c3aebe9d2e491c');
  });

  it('defaultGrantConfig for built-in funders is identical with or without extra profiles', () => {
    const base = { epicKey: 'READ-1', programmeName: 'RB', funderIds: PROFILES.map((p) => p.id), period: { kind: 'month', year: 2026, month: 9 } as const, nowIso: '2026-12-09T00:00:00.000Z' };
    const extra = ok({ name: 'Trust A', measures: [m('sessions_delivered')] });
    expect(defaultGrantConfig({ ...base, extraProfiles: [extra] })).toEqual(defaultGrantConfig(base));
  });

  it('defaultGrantConfig still throws on an unknown funder', () => {
    expect(() =>
      defaultGrantConfig({ epicKey: 'READ-1', programmeName: 'RB', funderIds: ['custom_zzzzzzzz'], period: { kind: 'month', year: 2026, month: 9 }, nowIso: 'x' }),
    ).toThrow(/Unknown funder profile/);
  });
});

describe('ids', () => {
  it('are custom_ plus eight lowercase letters or digits, and never a built-in id', () => {
    let i = 0;
    const id = newCustomFunderId(() => ((i++ * 7919) % 1000) / 1000);
    expect(id).toMatch(CUSTOM_ID_PATTERN);
    expect(PROFILES.some((p) => p.id === id)).toBe(false);
    expect(isCustomFunderId(id)).toBe(true);
    for (const bad of ['generic', 'custom_', 'custom_ABCDEFGH', 'custom_abc', 'custom_abcdefghi', 7, null, undefined, 'custom_ab12cd3!']) {
      expect(isCustomFunderId(bad)).toBe(false);
    }
  });

  it('survive extreme random values', () => {
    for (const r of [0, 0.999999999, 1, -1, NaN]) expect(newCustomFunderId(() => r)).toMatch(/^custom_[a-z0-9]{8}$|^custom_undefined/);
  });

  it('the validator refuses a profile id that is not a custom id', () => {
    for (const id of ['generic', 'community_foundation', '', 'custom_', 'x'.repeat(300)]) {
      const v = validateCustomFunder({ name: 'A', measures: [m('sessions_delivered')] }, { id });
      expect(v.ok).toBe(false);
    }
  });
});

describe('validateCustomFunder: the happy path', () => {
  it('builds an ordinary profile: one section of measures, one of written answers', () => {
    const p = ok({
      name: '  Hope   Trust ',
      measures: [m('children_enrolled', { label: 'Young readers supported' }), m('sessions_delivered', { required: false }), m('reading_level_gains', { required: true })],
      questions: ['Tell us about one child whose reading grew.', 'What would you change?'],
    });
    expect(p).toEqual({
      id: ID,
      name: 'Hope Trust',
      shortName: 'Hope Trust',
      cadence: 'quarterly',
      sections: [
        {
          title: 'Figures',
          items: [
            { kind: 'metric', metricId: 'children_enrolled', required: true, label: 'Young readers supported' },
            { kind: 'metric', metricId: 'sessions_delivered', required: false },
            { kind: 'metric', metricId: 'reading_level_gains', required: true },
          ],
        },
        {
          title: 'Written answers',
          items: [
            { kind: 'narrative', id: 'q1', heading: 'Tell us about one child whose reading grew.', prompt: 'Tell us about one child whose reading grew.', required: false },
            { kind: 'narrative', id: 'q2', heading: 'What would you change?', prompt: 'What would you change?', required: false },
          ],
        },
      ],
    });
  });

  it('leaves out the written answers section when there are no questions, and ignores blank boxes', () => {
    for (const questions of [undefined, null, [], ['', '   ', '\u200b']]) {
      const p = ok({ name: 'Trust', measures: [m('work_completed')], questions });
      expect(p.sections.map((s) => s.title)).toEqual(['Figures']);
    }
  });

  it('measures default to required, and a label equal to the library wording is not stored as an override', () => {
    const p = ok({ name: 'T', measures: [m('sessions_delivered', { label: 'Sessions delivered' }), m('work_open', { label: '   ' })] });
    expect(p.sections[0]?.items).toEqual([
      { kind: 'metric', metricId: 'sessions_delivered', required: true },
      { kind: 'metric', metricId: 'work_open', required: true },
    ]);
  });

  it('long questions get a short heading cut at a word, and the full text stays as the prompt', () => {
    const q = 'Please describe in as much detail as you can how the grant changed the lives of the families you reached this year';
    const p = ok({ name: 'T', measures: [m('work_completed')], questions: [q] });
    const n = p.sections[1]?.items[0] as { heading: string; prompt: string };
    expect(n.prompt).toBe(q);
    expect(Array.from(n.heading).length).toBeLessThanOrEqual(MAX_HEADING);
    expect(n.heading.endsWith('…')).toBe(true);
    expect(q.startsWith(n.heading.slice(0, -1))).toBe(true);
  });

  it('two long questions that start alike still get different headings', () => {
    const lead = 'Please describe in as much detail as you can how the grant changed ';
    const p = ok({ name: 'T', measures: [m('work_completed')], questions: [`${lead}families`, `${lead}schools`] });
    const heads = (p.sections[1]?.items ?? []).map((i) => (i.kind === 'narrative' ? i.heading : ''));
    expect(new Set(heads.map((h) => h.toLowerCase())).size).toBe(2);
  });

  it('cleans text: control and invisible characters go, spaces collapse', () => {
    const p = ok({ name: 'Ha\u0000p\u200bpy\n\tTrust\u202e', measures: [m('work_completed', { label: 'Done\u0007  items\ufeff' })], questions: ['Why\r\nnow\u2028?'] });
    expect(p.name).toBe('Ha ppy Trust'); // a control character becomes a space; a zero-width one just disappears
    expect(p.sections[0]?.items[0]).toMatchObject({ label: 'Done items' });
    expect((p.sections[1]?.items[0] as { prompt: string }).prompt).toBe('Why now ?');
  });

  it('is deterministic and does not mutate its input', () => {
    const input = { name: 'T', measures: [m('work_completed', { label: 'x' })], questions: ['q?'] };
    const frozen = JSON.parse(JSON.stringify(input));
    expect(ok(input)).toEqual(ok(input));
    expect(input).toEqual(frozen);
  });
});

describe('validateCustomFunder: limits and refusals', () => {
  const fields = (ps: Array<{ field: string }>) => ps.map((p) => p.field);

  it('name: required, 1 to 60 characters (counted as characters, not code units)', () => {
    expect(fields(bad({ name: '', measures: [m('work_open')] }))).toContain('name');
    expect(fields(bad({ name: '   \u200b ', measures: [m('work_open')] }))).toContain('name');
    expect(fields(bad({ measures: [m('work_open')] }))).toContain('name');
    expect(fields(bad({ name: 42, measures: [m('work_open')] }))).toContain('name');
    expect(() => ok({ name: 'x'.repeat(MAX_FUNDER_NAME), measures: [m('work_open')] })).not.toThrow();
    expect(fields(bad({ name: 'x'.repeat(MAX_FUNDER_NAME + 1), measures: [m('work_open')] }))).toContain('name');
    expect(() => ok({ name: '\u{1f4da}'.repeat(MAX_FUNDER_NAME), measures: [m('work_open')] })).not.toThrow();
    expect(fields(bad({ name: '\u{1f4da}'.repeat(MAX_FUNDER_NAME + 1), measures: [m('work_open')] }))).toContain('name');
  });

  it('name: not the same as a built-in funder, not the same as one already added (case and spacing aside)', () => {
    expect(fields(bad({ name: 'city council', measures: [m('work_open')] }))).toContain('name');
    expect(fields(bad({ name: 'Community  Foundation', measures: [m('work_open')] }))).toContain('name');
    expect(fields(bad({ name: 'Progress summary', measures: [m('work_open')] }))).toContain('name');
    const existing = [{ id: 'custom_zzzzzzzz', name: 'Hope Trust', shortName: 'Hope Trust' }];
    expect(fields(bad({ name: 'HOPE trust', measures: [m('work_open')] }, existing))).toContain('name');
    // re-checking the stored funder itself is not a clash
    const self = [{ id: ID, name: 'Hope Trust', shortName: 'Hope Trust' }];
    expect(() => ok({ name: 'Hope Trust', measures: [m('work_open')] }, self)).not.toThrow();
  });

  it('measures: 1 to 12, all from the library, none twice', () => {
    expect(fields(bad({ name: 'T' }))).toContain('measures');
    expect(fields(bad({ name: 'T', measures: [] }))).toContain('measures');
    expect(fields(bad({ name: 'T', measures: 'sessions_delivered' }))).toContain('measures');
    const ids = Object.keys(METRIC_LIBRARY);
    expect(ids.length).toBe(MAX_MEASURES); // the library is exactly as big as the cap, so "all of them" is allowed
    expect(() => ok({ name: 'T', measures: ids.map((id) => m(id)) })).not.toThrow();
    expect(fields(bad({ name: 'T', measures: [...ids.map((id) => m(id)), m('work_open')] }))).toContain('measures');
    expect(fields(bad({ name: 'T', measures: [m('not_a_measure')] }))).toEqual(['measures.0.metricId']);
    expect(fields(bad({ name: 'T', measures: [m('work_open'), m('work_open', { label: 'Other' })] }))).toEqual(['measures.1.metricId']);
    for (const evil of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', '', ' work_open', 'WORK_OPEN']) {
      expect(fields(bad({ name: 'T', measures: [m(evil)] }))).toEqual(['measures.0.metricId']);
    }
    expect(fields(bad({ name: 'T', measures: [null, 5, 'work_open', {}] }))).toEqual(['measures.0.metricId', 'measures.1.metricId', 'measures.2.metricId', 'measures.3.metricId']);
  });

  it('labels: up to 80 characters, not two measures reading the same', () => {
    expect(() => ok({ name: 'T', measures: [m('work_open', { label: 'x'.repeat(MAX_LABEL) })] })).not.toThrow();
    expect(fields(bad({ name: 'T', measures: [m('work_open', { label: 'x'.repeat(MAX_LABEL + 1) })] }))).toEqual(['measures.0.label']);
    expect(fields(bad({ name: 'T', measures: [m('work_open', { label: 5 })] }))).toEqual(['measures.0.label']);
    expect(fields(bad({ name: 'T', measures: [m('work_open', { label: 'Same' }), m('work_added', { label: ' same ' })] }))).toEqual(['measures.1.label']);
    // a rename that collides with another measure's library wording
    expect(fields(bad({ name: 'T', measures: [m('work_open', { label: 'People involved' }), m('contributors')] }))).toEqual(['measures.1.label']);
  });

  it('required must be a true/false when given', () => {
    expect(fields(bad({ name: 'T', measures: [m('work_open', { required: 'yes' })] }))).toEqual(['measures.0.required']);
  });

  it('questions: up to 6 of up to 300 characters, none twice', () => {
    const base = { name: 'T', measures: [m('work_open')] };
    const qs = (n: number) => Array.from({ length: n }, (_, i) => `Question number ${i}?`);
    expect(() => ok({ ...base, questions: qs(MAX_QUESTIONS) })).not.toThrow();
    expect(fields(bad({ ...base, questions: qs(MAX_QUESTIONS + 1) }))).toContain('questions');
    expect(fields(bad({ ...base, questions: qs(500) }))).toContain('questions');
    expect(() => ok({ ...base, questions: ['q'.repeat(MAX_QUESTION)] })).not.toThrow();
    expect(fields(bad({ ...base, questions: ['q'.repeat(MAX_QUESTION + 1)] }))).toEqual(['questions.0']);
    expect(fields(bad({ ...base, questions: ['Why?', 'why?  '] }))).toEqual(['questions.1']);
    expect(fields(bad({ ...base, questions: [7] }))).toEqual(['questions.0']);
    expect(fields(bad({ ...base, questions: 'Why?' }))).toEqual(['questions']);
  });

  it('refuses absurdly long raw input without choking', () => {
    const huge = 'a'.repeat(1_000_000);
    expect(bad({ name: huge, measures: [m('work_open')] }).map((p) => p.field)).toContain('name');
    expect(cleanText(huge)).toBeNull();
  });

  it('collects every problem at once, so the form can mark them all', () => {
    const ps = bad({ name: '', measures: [m('nope')], questions: ['x'.repeat(301)] });
    expect(ps.map((p) => p.field).sort()).toEqual(['measures.0.metricId', 'name', 'questions.0']);
    for (const p of ps) expect(p.message.length).toBeGreaterThan(5);
  });

  it('never throws on junk', () => {
    for (const junk of [null, undefined, 5, 'x', [], [[]], { name: { toString() { throw new Error('x'); } } }, { measures: { length: 3 } }]) {
      expect(() => validateCustomFunder(junk, { id: ID })).not.toThrow();
      expect(validateCustomFunder(junk, { id: ID }).ok).toBe(false);
    }
  });

  it('copy never says "template"', () => {
    const all = bad({ name: '', measures: [m('x')], questions: ['q'.repeat(400)] }).map((p) => p.message).join(' ');
    expect(all.toLowerCase()).not.toContain('template');
  });
});

describe('storage limits', () => {
  const worstCase = (i: number) =>
    ok(
      {
        name: '\u{1f4da}'.repeat(MAX_FUNDER_NAME - 2) + String(10 + i),
        measures: Object.keys(METRIC_LIBRARY).map((id, k) => m(id, { label: `${'\u{1f4d6}'.repeat(MAX_LABEL - 2)}${String(10 + k)}` })),
        questions: Array.from({ length: MAX_QUESTIONS }, (_, q) => `${'\u{1f4dd}'.repeat(MAX_QUESTION - 1)}${q}`),
      },
      [],
    );

  it('the biggest allowed funder fits an issue property (32 KB) with room to spare', () => {
    const p = worstCase(0);
    const bytes = new TextEncoder().encode(JSON.stringify(p)).length;
    expect(bytes).toBeLessThan(MAX_PROFILE_BYTES);
    expect(bytes).toBeLessThan(32_000 / 2);
  });

  it('ten of the biggest funders fit a KVS value, and an eleventh is refused', () => {
    const ten = Array.from({ length: MAX_CUSTOM_FUNDERS }, (_, i) => ({ ...worstCase(i), id: `custom_aaaaaa0${i}`.slice(0, 15) }));
    expect(new TextEncoder().encode(JSON.stringify(ten)).length).toBeLessThan(MAX_LIBRARY_BYTES);
    expect(capacityProblem(ten.slice(0, 9), ten[9])).toBeNull();
    expect(capacityProblem(ten)).toMatch(/up to 10 funders/);
    expect(capacityProblem(ten.slice(0, 3))).toBeNull();
  });
});

describe('stored values are re-checked', () => {
  it('toInput then validate gives back the same profile', () => {
    const p = ok({ name: 'Trust', measures: [m('children_enrolled', { label: 'Kids', required: false }), m('sessions_delivered')], questions: ['One?', 'Two?'] });
    expect(ok(toInput(p))).toEqual(p);
    expect(parseStoredFunder(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });

  it('a tampered stored profile is repaired or refused, never trusted', () => {
    const p = ok({ name: 'Trust', measures: [m('children_enrolled')], questions: ['One?'] });
    const evil = JSON.parse(JSON.stringify(p));
    evil.sections[0].items.push({ kind: 'metric', metricId: '__proto__', required: true });
    expect(parseStoredFunder(evil)).toBeNull();
    const injected = JSON.parse(JSON.stringify(p));
    injected.sections[0].items[0].label = 'x\u202e'.repeat(10);
    expect((parseStoredFunder(injected)?.sections[0]?.items[0] as { label: string }).label).not.toMatch(/\u202e/);
    const badId = { ...JSON.parse(JSON.stringify(p)), id: 'generic' };
    expect(parseStoredFunder(badId)).toBeNull();
    for (const junk of [null, 'x', 5, [], {}, { id: ID }, { id: ID, sections: 'x' }, { id: ID, sections: [null, 5, { items: 'x' }] }]) {
      expect(parseStoredFunder(junk)).toBeNull();
    }
  });

  it('a stored list keeps the good, drops the bad and the repeats, and is capped', () => {
    const a = ok({ name: 'A Trust', measures: [m('work_open')] });
    const b = { ...ok({ name: 'B Trust', measures: [m('work_open')] }), id: 'custom_bbbbbbbb' };
    expect(parseStoredLibrary([a, { id: 'custom_cccccccc' }, a, b, 7])).toEqual([a, b]);
    expect(parseStoredLibrary('nope')).toEqual([]);
    expect(parseStoredLibrary(undefined)).toEqual([]);
    const many = Array.from({ length: 40 }, (_, i) => ({ ...ok({ name: `Trust ${i}`, measures: [m('work_open')] }), id: `custom_${String(i).padStart(8, '0')}` }));
    expect(parseStoredLibrary(many)).toHaveLength(MAX_CUSTOM_FUNDERS);
  });
});

describe('fuzz', () => {
  const nasty = fc.oneof(
    fc.string({ unit: 'binary', maxLength: 400 }),
    fc.string({ unit: 'grapheme-composite', maxLength: 100 }),
    fc.fullUnicodeString({ maxLength: 200 }),
    fc.constantFrom('\ud800', '\udc00', 'a\ud800b', '\u0000', '\u202e', '\u200b\u200b', '\t\n\r', '\u2028', '\ufeff', '\u{e0041}', '   ', '', '\u0085'),
    fc.integer({ min: 1, max: 700 }).map((n) => 'ab \u{1f600}'.repeat(n).slice(0, n)),
  );
  const anyValue = fc.oneof(nasty, fc.integer(), fc.constant(null), fc.constant(undefined), fc.array(nasty, { maxLength: 3 }), fc.object({ maxDepth: 1 }));
  const measure = fc.record({ metricId: fc.oneof(fc.constantFrom(...Object.keys(METRIC_LIBRARY)), nasty), label: fc.option(anyValue, { nil: undefined }), required: fc.option(fc.oneof(fc.boolean(), anyValue), { nil: undefined }) });

  const invisible = new RegExp(`[${[[0, 0x1f], [0x7f, 0x9f], [0x2028, 0x2029], [0x200b, 0x200f], [0x202a, 0x202e], [0x2060, 0x206f], [0xfeff, 0xfeff], [0xe0000, 0xe007f]].map(([a, b]) => `${String.fromCodePoint(a as number)}-${String.fromCodePoint(b as number)}`).join('')}]`, 'u');

  it('never throws, and a success is always clean and within every limit', () => {
    fc.assert(
      fc.property(
        fc.record({ name: anyValue, measures: fc.oneof(fc.array(measure, { maxLength: 16 }), anyValue), questions: fc.oneof(fc.array(anyValue, { maxLength: 9 }), anyValue) }),
        (input) => {
          const v = validateCustomFunder(input, { id: ID });
          if (!v.ok) {
            expect(v.problems.length).toBeGreaterThan(0);
            for (const p of v.problems) expect(typeof p.message).toBe('string');
            return;
          }
          const p = v.profile;
          expect(p.id).toBe(ID);
          expect(Array.from(p.name).length).toBeGreaterThanOrEqual(1);
          expect(Array.from(p.name).length).toBeLessThanOrEqual(MAX_FUNDER_NAME);
          const items = p.sections.flatMap((s) => s.items);
          const metrics = items.flatMap((i) => (i.kind === 'metric' ? [i] : []));
          const narr = items.flatMap((i) => (i.kind === 'narrative' ? [i] : []));
          expect(metrics.length).toBeGreaterThanOrEqual(1);
          expect(metrics.length).toBeLessThanOrEqual(MAX_MEASURES);
          expect(narr.length).toBeLessThanOrEqual(MAX_QUESTIONS);
          expect(new Set(metrics.map((x) => x.metricId)).size).toBe(metrics.length);
          expect(new Set(narr.map((x) => x.prompt.toLowerCase())).size).toBe(narr.length);
          expect(new Set(narr.map((x) => x.heading.toLowerCase())).size).toBe(narr.length);
          expect(new Set(narr.map((x) => x.id)).size).toBe(narr.length);
          const texts = [p.name, p.shortName, ...metrics.flatMap((x) => (x.label ? [x.label] : [])), ...narr.flatMap((x) => [x.heading, x.prompt])];
          for (const t of texts) {
            expect(t).not.toMatch(invisible);
            expect(t).toBe(t.trim());
            expect(t).not.toMatch(/\s{2,}/);
            expect(t).toBe(t.normalize('NFC'));
            // no lone surrogates survive: the string round-trips through UTF-8
            expect(new TextDecoder().decode(new TextEncoder().encode(t))).toBe(t);
          }
          for (const x of metrics) {
            expect(has(METRIC_LIBRARY, x.metricId)).toBe(true);
            if (x.label !== undefined) expect(Array.from(x.label).length).toBeLessThanOrEqual(MAX_LABEL);
          }
          for (const x of narr) expect(Array.from(x.prompt).length).toBeLessThanOrEqual(MAX_QUESTION);
          expect(new TextEncoder().encode(JSON.stringify(p)).length).toBeLessThan(MAX_PROFILE_BYTES);
          // idempotent: what we store validates to itself
          expect(parseStoredFunder(JSON.parse(JSON.stringify(p)))).toEqual(p);
        },
      ),
      { numRuns: 600 },
    );
  });

  it('cleanText is idempotent and never leaves control, invisible or lone surrogate characters', () => {
    fc.assert(
      fc.property(nasty, (s) => {
        const c = cleanText(s);
        if (c === null) return;
        expect(cleanText(c)).toBe(c);
        expect(c).not.toMatch(invisible);
        expect(new TextDecoder().decode(new TextEncoder().encode(c))).toBe(c);
      }),
      { numRuns: 600 },
    );
  });

  it('headingFor stays within the heading limit and is a prefix of the question', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme-composite', minLength: 1, maxLength: 300 }), (raw) => {
        const q = cleanText(raw);
        if (!q) return;
        const h = headingFor(q);
        expect(Array.from(h).length).toBeLessThanOrEqual(MAX_HEADING);
        expect(h.length).toBeGreaterThan(0);
        if (h !== q) expect(q.startsWith(h.slice(0, -1))).toBe(true);
      }),
      { numRuns: 400 },
    );
  });

  it('duplicates are rejected however they are dressed up', () => {
    fc.assert(
      fc.property(fc.constantFrom(...Object.keys(METRIC_LIBRARY)), fc.string({ maxLength: 20 }), (id, junk) => {
        const v = validateCustomFunder({ name: 'T', measures: [m(id), m(id, { label: junk })] }, { id: ID });
        expect(v.ok).toBe(false);
      }),
    );
  });

  it('the same text with different spacing or case is a duplicate question', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[A-Za-z]{3,12}( [A-Za-z]{3,12}){0,4}\??$/), fc.constantFrom('', ' ', '\u200b', '\t'), (q, pad) => {
        const v = validateCustomFunder({ name: 'T', measures: [m('work_open')], questions: [q, `${pad}${q.toUpperCase()}${pad}`] }, { id: ID });
        expect(v.ok).toBe(false);
      }),
    );
  });
});

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

describe('the built-in list is not extended by custom funders', () => {
  it('getProfile only knows built-in ids', () => {
    ok({ name: 'Trust', measures: [m('work_open')] });
    expect(getProfile(ID)).toBeUndefined();
    expect(PROFILES.map((p) => p.id)).toEqual(['generic', 'community_foundation', 'city_council']);
  });
});
