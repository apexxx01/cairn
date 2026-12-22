import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { check, checkNarratives } from '../src/core/ci';
import { narrativeFlagSentence } from '../src/core/narrative';
import { toAdf, type AdfNode } from '../src/core/render/adf';
import { buildModel } from '../src/core/render/model';
import type { FunderProfile, GrantConfig, Period, Unclassified } from '../src/core/contracts';
import { ciFailBody, ciNarrativeFlagLines, ciNarrativeOkLine, CI_WORDS_NOTE } from '../src/ui/copy';
import { res, SITE } from './render-fixture';

const AT = '2026-12-09T11:00:00.000+0000';
const period: Period = { from: '2026-07-01', toExclusive: '2026-10-01', label: 'Q3 2026 (Jul 1 - Sep 30)' };
const none: Unclassified = { issueKeys: [], truncated: false, count: 0 };
const grant: GrantConfig = {
  epicKey: 'LIT-1', programmeName: 'Reading Buddies', funderIds: ['cf'], period: { kind: 'quarter', year: 2026, quarter: 3 },
  metrics: {}, manual: {}, owners: {}, gapTasks: {}, updatedAt: AT,
};
const profile: FunderProfile = {
  id: 'cf', name: 'Community Foundation: quarterly', shortName: 'Community Foundation', cadence: 'quarterly',
  sections: [
    {
      title: 'Reach',
      items: [
        { kind: 'metric', metricId: 'children_enrolled', label: 'Children enrolled', required: true },
        { kind: 'metric', metricId: 'reading_gains', label: 'Reading-level gains', required: true },
        { kind: 'metric', metricId: 'volunteers_active', label: 'Active volunteers', required: false },
        { kind: 'metric', metricId: 'drops', label: 'Book drops held', required: false },
        { kind: 'metric', metricId: 'schools_reached', label: 'Schools reached', required: false },
        { kind: 'narrative', id: 'story', heading: 'Story of change', prompt: 'Tell us about a child. 300 words.', required: false },
        { kind: 'narrative', id: 'challenge', heading: 'Challenges', prompt: 'What got in the way?', required: false },
      ],
    },
  ],
};

interface Opts { schools?: number | null; volunteers?: number }
function ledger(o: Opts = {}) {
  return buildModel({
    grant, profile, narratives: {}, unclassified: none, period, generatedAt: AT,
    results: {
      children_enrolled: res('children_enrolled', 214, { unit: 'children' }),
      reading_gains: res('reading_gains', 4, { unit: 'children' }),
      volunteers_active: res('volunteers_active', o.volunteers ?? 1, { unit: 'volunteers' }),
      drops: res('drops', 6, { unit: 'book drops' }),
      schools_reached: res('schools_reached', o.schools === undefined ? 3 : o.schools, { unit: 'schools' }),
    },
  });
}

const para = (t: string): AdfNode => ({ type: 'paragraph', content: [{ type: 'text', text: t }] });
type Doc = { content: AdfNode[] };
const headingIndex = (doc: Doc, heading: string) =>
  doc.content.findIndex((n) => n.type === 'heading' && (n.content ?? []).map((c) => c.text ?? '').join('') === heading);
/** A rendered page with answers typed under the given headings, as a person would in Confluence. */
function page(answers: Record<string, string[]>, o: Opts = {}, model = ledger(o)): Doc {
  const doc = JSON.parse(JSON.stringify(toAdf(model, { siteBaseUrl: SITE }))) as Doc;
  for (const [heading, paras] of Object.entries(answers)) {
    const i = headingIndex(doc, heading);
    expect(i).toBeGreaterThan(-1);
    doc.content.splice(i + 1, 1, ...paras.map(para));
  }
  return doc;
}
const story = (...t: string[]) => page({ 'Story of change': t });
const run = (doc: unknown, o: Opts = {}, model = ledger(o)) => check({ pageAdf: doc, ledger: model, checkedAt: AT });
const flagsOf = (doc: unknown, o: Opts = {}) => run(doc, o).narrative?.flags ?? [];

describe('written answers: figures Jira does not back are flagged', () => {
  it('flags a typo and names what Jira backs, with each measure label', () => {
    const r = run(story('This term 230 children joined Reading Buddies.'));
    expect(r.status).toBe('fail');
    expect(r.mismatches).toBe(1);
    expect(r.narrative!.flags).toEqual([
      {
        heading: 'Story of change',
        said: '230 children',
        number: 230,
        unit: 'children',
        backed: [{ label: 'Children enrolled', value: 214 }, { label: 'Reading-level gains', value: 4 }],
      },
    ]);
    expect(r.summary).toBe(
      "1 number on this page isn't backed by Jira: Story of change says 230 children; Jira backs 214 (Children enrolled) or 4 (Reading-level gains).",
    );
  });

  it('passes the correct figure and says so in the summary', () => {
    const r = run(story('214 children enrolled, and 4 children moved up a level.'));
    expect(r.status).toBe('pass');
    expect(r.mismatches).toBe(0);
    expect(r.narrative).toEqual({ checked: 2, flags: [] });
    expect(r.summary).toBe('All 5 numbers match Jira. 2 figures in the written answers also match Jira.');
  });

  it('reads thousands commas', () => {
    expect(flagsOf(story('1,204 children came.'))).toMatchObject([{ number: 1204, said: '1,204 children' }]);
    const big = buildModel({
      grant, profile, narratives: {}, unclassified: none, period, generatedAt: AT,
      results: { children_enrolled: res('children_enrolled', 1204, { unit: 'children' }) },
    });
    const p = page({ 'Story of change': ['1,204 children came.'] }, {}, big);
    expect(run(p, {}, big).narrative).toEqual({ checked: 1, flags: [] });
  });

  it('handles the singular form: "1 volunteer" passes, "5 volunteers" is flagged', () => {
    expect(flagsOf(story('1 volunteer ran every session.'))).toEqual([]);
    expect(flagsOf(story('5 volunteers ran every session.'))).toMatchObject([
      { said: '5 volunteers', unit: 'volunteers', backed: [{ label: 'Active volunteers', value: 1 }] },
    ]);
    expect(run(story('1 child, 1 volunteer, 1 book drop')).narrative!.flags.map((f) => f.said)).toEqual(['1 child', '1 book drop']);
  });

  it('two backed values for one unit: either one passes', () => {
    expect(flagsOf(story('214 children enrolled'))).toEqual([]);
    expect(flagsOf(story('4 children improved'))).toEqual([]);
    expect(flagsOf(story('5 children improved'))[0]!.backed.map((b) => b.value)).toEqual([214, 4]);
  });

  it('matches multi-word units and is case-insensitive', () => {
    expect(flagsOf(story('We held 6 book drops and 3 Schools took part.'))).toEqual([]);
    expect(flagsOf(story('We held 7 Book Drops.'))).toMatchObject([{ said: '7 Book Drops', unit: 'book drops' }]);
  });

  it('a measure that is missing backs nothing: the flag says Jira has no figure', () => {
    const r = run(story('4 schools joined us.'), { schools: null });
    expect(r.status).toBe('fail');
    expect(r.narrative!.flags[0]!.backed).toEqual([]);
    expect(r.summary).toContain('Story of change says 4 schools; Jira has no figure for schools yet.');
  });

  it('reads every written answer and names the heading it was under', () => {
    const r = run(page({ 'Story of change': ['214 children enrolled.'], Challenges: ['Only 9 volunteers turned up.'] }));
    expect(r.narrative).toMatchObject({ checked: 2, flags: [{ heading: 'Challenges', said: '9 volunteers' }] });
    expect(r.summary).toContain('Challenges says 9 volunteers; Jira backs 1 (Active volunteers)');
  });

  it('the same wrong figure repeated in one answer is one flag', () => {
    expect(flagsOf(story('230 children. Yes, 230 children!'))).toHaveLength(1);
  });

  it('a table mismatch and a prose flag are both counted and both in the summary', () => {
    const doc = story('230 children joined.');
    const find = (n: AdfNode): AdfNode | null => {
      if (n.type === 'text' && n.text === '214 children') return n;
      for (const c of n.content ?? []) {
        const f = find(c);
        if (f) return f;
      }
      return null;
    };
    find(doc as unknown as AdfNode)!.text = '250 children';
    const r = run(doc);
    expect(r.status).toBe('fail');
    expect(r.mismatches).toBe(2);
    expect(r.summary).toMatch(/^2 numbers on this page aren't backed by Jira: Children enrolled says 250, Jira says 214; Story of change says 230 children; Jira backs/);
  });

  it('accepts the page as a JSON string', () => {
    expect(run(JSON.stringify(story('230 children joined.'))).status).toBe('fail');
    expect(checkNarratives({ pageAdf: 'not json', ledger: ledger() })).toBeUndefined();
  });
});

describe('written answers: what is deliberately not flagged', () => {
  it('ignores years, dates, ordinals, percentages and money', () => {
    const r = run(story(
      'Year 3 children read together on 10 Dec 2026.',
      'In 2026 sessions ran weekly, and 36% of children moved up.',
      'We raised $500 children could use, from £1,200 schools gave.',
      'The 3rd children group met. Call 555-0100 volunteers.',
    ));
    expect(r.narrative).toEqual({ checked: 0, flags: [] });
    expect(r.status).toBe('pass');
  });

  it('a lowercase label word only hides a small number: "year 3 children" yes, "this term 230 children" no', () => {
    expect(flagsOf(story('Our year 3 children read well.'))).toEqual([]);
    expect(flagsOf(story('Last term 230 children read well.'))).toHaveLength(1);
    expect(flagsOf(story('Term 230 children read well.'))).toEqual([]);
  });

  it('ignores a number with no recognised unit after it', () => {
    expect(run(story('We ran 40 horses and 12 sessions, spoke to 230 parents and 99 teachers.')).narrative).toEqual({ checked: 0, flags: [] });
  });

  it('ignores labels: issue keys, times, grades', () => {
    expect(flagsOf(story('See LIT-12 children. At 10:30 volunteers arrived. Grade 4 children.'))).toEqual([]);
  });

  it('ignores the placeholder prompt, even when it mentions numbers and units', () => {
    const p = page({});
    expect(JSON.stringify(p)).toContain('Write your answer here');
    expect(run(p).narrative).toBeUndefined();
    // the prompt line stays next to something the person added
    const i = headingIndex(p, 'Story of change');
    p.content.splice(i + 1, 1, para('Write your answer here. The funder asks: how did 500 children feel?'), para('214 children enrolled.'));
    expect(run(p).narrative).toEqual({ checked: 1, flags: [] });
  });

  it('does not check numbers written as words', () => {
    const r = run(story('Two hundred and thirty children joined, with five volunteers and two workshops.'));
    expect(r.narrative).toEqual({ checked: 0, flags: [] });
    expect(r.status).toBe('pass');
  });

  it('a page with no written answers reports exactly as before', () => {
    const r = run(page({}));
    expect(r).not.toHaveProperty('narrative');
    expect(r.status).toBe('pass');
    expect(r.summary).toBe('All 5 numbers match Jira.');
  });

  it('a year that Jira happens to back still passes', () => {
    const l = buildModel({
      grant, profile, narratives: {}, unclassified: none, period, generatedAt: AT,
      results: { children_enrolled: res('children_enrolled', 2026, { unit: 'children' }) },
    });
    expect(run(page({ 'Story of change': ['2026 children enrolled.'] }, {}, l), {}, l).narrative).toEqual({ checked: 1, flags: [] });
  });
});

describe('flag wording', () => {
  const f = (backed: Array<{ label: string; value: number }>) => ({ heading: 'Story', said: '9 children', number: 9, unit: 'children', backed });
  it('one, two, three and none backed values', () => {
    expect(narrativeFlagSentence(f([{ label: 'A', value: 1 }]))).toBe('Story says 9 children; Jira backs 1 (A)');
    expect(narrativeFlagSentence(f([{ label: 'A', value: 1 }, { label: 'B', value: 2 }]))).toBe('Story says 9 children; Jira backs 1 (A) or 2 (B)');
    expect(narrativeFlagSentence(f([{ label: 'A', value: 1 }, { label: 'B', value: 2 }, { label: 'C', value: 1204 }]))).toBe(
      'Story says 9 children; Jira backs 1 (A), 2 (B) or 1,204 (C)',
    );
    expect(narrativeFlagSentence(f([]))).toBe('Story says 9 children; Jira has no figure for children yet');
  });
  it('byline copy reuses the sentence and keeps the honest note', () => {
    const flags = [f([{ label: 'A', value: 1 }])];
    expect(ciNarrativeFlagLines({ flags })).toEqual(['Story says 9 children; Jira backs 1 (A)']);
    expect(ciNarrativeFlagLines(undefined)).toEqual([]);
    expect(ciNarrativeOkLine(1)).toBe('1 figure in the written answers matches Jira.');
    expect(ciNarrativeOkLine(3)).toBe('3 figures in the written answers match Jira.');
    expect(CI_WORDS_NOTE).toBe("Numbers written as words aren't checked.");
    expect(ciFailBody(false, true)).toContain('written answers');
    expect(ciFailBody(true, true)).toContain('written answers');
    expect(ciFailBody(true, false)).not.toContain('written');
    for (const s of [CI_WORDS_NOTE, ciFailBody(true, true), ciFailBody(false, true), ciFailBody(true, false)]) expect(s).not.toMatch(/[–—]/);
  });
});

describe('properties', () => {
  const notYear = fc.integer({ min: 0, max: 99999 }).filter((n) => n < 1900 || n > 2100);
  it('a figure is flagged exactly when no children measure has that value', () => {
    fc.assert(
      fc.property(notYear, (n) => {
        const flags = flagsOf(story(`${n} children came.`));
        return n === 214 || n === 4 ? flags.length === 0 : flags.length === 1 && flags[0]!.number === n;
      }),
    );
  });
  it('thousands commas never change the value that is compared', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1000, max: 999999 }).filter((n) => n !== 214), (n) => {
        const flags = flagsOf(story(`${n.toLocaleString('en-US')} children came.`));
        return flags.length === 1 && flags[0]!.number === n;
      }),
    );
  });
  it('text with no digits is never flagged', () => {
    fc.assert(fc.property(fc.string().map((s) => s.replace(/\d/g, '')), (t) => flagsOf(story(`x ${t} children`)).length === 0));
  });
});
