import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import * as copy from '../src/ui/funders-copy';
import {
  addQuestion,
  canAddMore,
  customProfiles,
  describeFunder,
  emptyForm,
  formProblems,
  limits,
  measureOptions,
  pickerLabel,
  removeQuestion,
  setQuestion,
  setRequired,
  setWording,
  toPayload,
  withChosen,
} from '../src/ui/funders-copy';
import { METRIC_LIBRARY, UNIVERSAL_METRIC_IDS } from '../src/core/profiles';
import { validateCustomFunder } from '../src/core/customFunders';
import type { ProfileOption } from '../src/ui/copy';

const mine = (n: number): ProfileOption[] =>
  Array.from({ length: n }, (_, i) => ({ id: `custom_aaaaaaa${i}`, name: `Trust ${i}`, shortName: `Trust ${i}`, custom: true, measureCount: 2, questionCount: 1 }));
const builtIns: ProfileOption[] = [
  { id: 'generic', name: 'Progress summary', shortName: 'Progress summary' },
  { id: 'community_foundation', name: 'Community Foundation: quarterly progress', shortName: 'Community Foundation' },
];

const filled = () => withChosen({ ...emptyForm(), name: 'Hope Trust' }, ['children_enrolled', 'sessions_delivered']);

describe('copy', () => {
  it('never says "template", and uses sentence case for headings and buttons', () => {
    const strings = (Object.values(copy) as unknown[]).filter((v): v is string => typeof v === 'string');
    expect(strings.length).toBeGreaterThan(20);
    for (const s of strings) expect(s.toLowerCase()).not.toContain('template');
    for (const s of [copy.ADD_BUTTON, copy.ADD_TITLE, copy.SUBMIT_LABEL, copy.CANCEL_LABEL, copy.ADD_QUESTION, copy.YOURS_HEADING, copy.NAME_LABEL, copy.MEASURES_LABEL]) {
      expect(s).toMatch(/^[A-Z][a-z]/);
      expect(s.slice(1)).not.toMatch(/\b[A-Z][a-z]+ [A-Z][a-z]+\b/); // no Title Case Words
    }
    expect(copy.addedNotice('Hope Trust')).toContain('Hope Trust');
    expect(copy.addedNotice('Hope Trust')).toContain('funder list above'); // the notice sits under the picker
    expect(copy.removedNotice('Hope Trust').toLowerCase()).not.toContain('template');
    expect(copy.removeAsk('Hope Trust')).toMatch(/Reports already built stay in Confluence/);
  });

  it('describes a funder in plain counts', () => {
    expect(describeFunder({ measureCount: 3, questionCount: 0 })).toBe('3 figures');
    expect(describeFunder({ measureCount: 1, questionCount: 1 })).toBe('1 figure, 1 written question');
    expect(describeFunder({ measureCount: 4, questionCount: 2 })).toBe('4 figures, 2 written questions');
    expect(describeFunder({})).toBe('0 figures');
  });

  it('marks the funders the user added in the picker, and counts them', () => {
    expect(pickerLabel(builtIns[0]!)).toBe('Progress summary');
    expect(pickerLabel(mine(1)[0]!)).toBe('Trust 0 (yours)');
    expect(customProfiles([...builtIns, ...mine(2)])).toHaveLength(2);
    expect(canAddMore([...builtIns, ...mine(9)])).toBe(true);
    expect(canAddMore([...builtIns, ...mine(10)])).toBe(false);
  });
});

describe('measure picker', () => {
  it('offers every library measure exactly once, program measures before the universal ones', () => {
    const opts = measureOptions();
    expect(opts.map((o) => o.value).sort()).toEqual(Object.keys(METRIC_LIBRARY).sort());
    const firstUniversal = opts.findIndex((o) => UNIVERSAL_METRIC_IDS.includes(o.value));
    expect(opts.slice(firstUniversal).every((o) => UNIVERSAL_METRIC_IDS.includes(o.value))).toBe(true);
    expect(opts.find((o) => o.value === 'children_enrolled')?.label).toBe('Children enrolled (children)');
  });

  it('keeps the wording and tick of measures that stay chosen, drops removed ones, ignores unknown ids and repeats', () => {
    let f = filled();
    f = setWording(f, 'children_enrolled', 'Young readers');
    f = setRequired(f, 'sessions_delivered', false);
    const next = withChosen(f, ['sessions_delivered', 'children_enrolled', 'children_enrolled', '__proto__', 'nope', 'work_open']);
    expect(next.measures).toEqual([
      { metricId: 'sessions_delivered', label: '', required: false },
      { metricId: 'children_enrolled', label: 'Young readers', required: true },
      { metricId: 'work_open', label: '', required: true },
    ]);
    expect(withChosen(next, ['work_open']).measures.map((m) => m.metricId)).toEqual(['work_open']);
    expect(withChosen(next, []).measures).toEqual([]);
  });
});

describe('questions', () => {
  it('adds up to six, edits, and removes', () => {
    let f = emptyForm();
    for (let i = 0; i < 9; i++) f = addQuestion(f);
    expect(f.questions).toHaveLength(limits.questions);
    f = setQuestion(f, 1, 'Why?');
    expect(f.questions[1]).toBe('Why?');
    f = removeQuestion(f, 1);
    expect(f.questions).toHaveLength(limits.questions - 1);
    expect(f.questions).not.toContain('Why?');
  });
});

describe('payload and problems', () => {
  it('drops blank questions and blank wording from what is sent', () => {
    let f = addQuestion(addQuestion(filled()));
    f = setQuestion(f, 1, '  Tell us more  ');
    f = setWording(f, 'sessions_delivered', '   ');
    expect(toPayload(f)).toEqual({
      name: 'Hope Trust',
      measures: [
        { metricId: 'children_enrolled', required: true },
        { metricId: 'sessions_delivered', required: true },
      ],
      questions: ['  Tell us more  '],
    });
  });

  it('a complete form has no problems; an empty one has a name and a measures problem in plain words', () => {
    expect(formProblems(filled(), [])).toMatchObject({ name: null, measures: null, count: 0 });
    const empty = formProblems(emptyForm(), []);
    expect(empty.name).toBe('Give the funder a name.');
    expect(empty.measures).toMatch(/at least one measure/);
    expect(empty.count).toBe(2);
  });

  it('puts a message under the box it came from, even when blank boxes sit in between', () => {
    let f = filled();
    for (let i = 0; i < 4; i++) f = addQuestion(f);
    f = setQuestion(f, 1, 'Same question?');
    f = setQuestion(f, 3, 'same   QUESTION?');
    const p = formProblems(f, []);
    expect(p.questions[3]).toBe('You already added that question.');
    expect(Object.keys(p.questions)).toEqual(['3']);
    f = setQuestion(f, 2, 'q'.repeat(limits.question + 1));
    expect(formProblems(f, []).questions[2]).toMatch(/300 characters/);
  });

  it('puts wording problems under the measure, and name clashes under the name', () => {
    let f = filled();
    f = setWording(f, 'children_enrolled', 'x'.repeat(limits.label + 1));
    expect(formProblems(f, []).wording.children_enrolled).toMatch(/80 characters/);
    f = setWording(f, 'children_enrolled', 'Sessions delivered');
    expect(formProblems(f, []).wording.sessions_delivered).toMatch(/both read/);
    expect(formProblems({ ...filled(), name: 'trust 0' }, mine(1)).name).toBe('You already added a funder with that name.');
    expect(formProblems({ ...filled(), name: 'City Council' }, []).name).toMatch(/built-in funder/);
  });

  it('agrees with the server check: no problems exactly when the server would accept it', () => {
    const text = fc.oneof(fc.string({ maxLength: 40 }), fc.string({ minLength: 70, maxLength: 90 }), fc.constantFrom('', ' ', 'Sessions delivered', 'People involved'));
    const form = fc.record({
      name: fc.oneof(text, fc.constantFrom('Hope Trust', 'City Council')),
      measures: fc.array(fc.record({ metricId: fc.constantFrom(...Object.keys(METRIC_LIBRARY)), label: text, required: fc.boolean() }), { maxLength: 6 }),
      questions: fc.array(fc.oneof(text, fc.string({ minLength: 290, maxLength: 310 })), { maxLength: 8 }),
    });
    fc.assert(
      fc.property(form, (f) => {
        const client = formProblems(f, []).count === 0;
        const server = validateCustomFunder(toPayload(f), { id: 'custom_00000000' }).ok;
        expect(client).toBe(server);
      }),
      { numRuns: 400 },
    );
  });
});
