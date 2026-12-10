import { describe, expect, it } from 'vitest';
import type { MetricSource } from '../src/core/contracts';
import type { EpicScan, Suggestion } from '../src/core/measures';
import {
  AGG_OPTIONS,
  HOW_OPTIONS,
  LABEL_MODE_OPTIONS,
  MANUAL_NOTE,
  NO_NUMBER_FIELDS_NOTE,
  NUDGE_TEXT,
  WINDOW_OPTIONS,
  customCount,
  fieldChoices,
  labelChoices,
  likelyNeedsNudge,
  measureValueText,
  needsMeasureNudge,
  nudgeChips,
  previewLine,
  savedText,
  shortSource,
  statusOptions,
  suggestionText,
  typeChoices,
  valueWithUnit,
  type MeasureRowView,
  type PreviewView,
} from '../src/ui/measures-copy';

const preview = (over: Partial<PreviewView> = {}): PreviewView => ({
  status: 'ok',
  value: 12,
  reason: null,
  count: 12,
  sampleKeys: ['ABC-4', 'ABC-9', 'ABC-11', 'ABC-12', 'ABC-15'],
  evidenceUrl: null,
  evidenceJql: null,
  describe: 'x',
  unit: 'sessions',
  ...over,
});

const sessions: MetricSource = { kind: 'count', filter: { labelsAny: ['tutoring'], statusCategories: ['done'] }, windowOn: 'resolved' };
const suggestion = (matches = 12): Suggestion => ({ source: sessions, reason: 'r', matches, confidence: 'high' });

const row = (over: Partial<MeasureRowView> = {}): MeasureRowView => ({
  id: 'm',
  label: 'Sessions delivered',
  unit: 'sessions',
  required: true,
  status: 'missing',
  value: null,
  reason: 'noData',
  describe: '',
  source: sessions,
  evidenceUrl: null,
  evidenceJql: null,
  suggestions: [suggestion()],
  isCustom: false,
  ...over,
});

describe('previewLine', () => {
  it('lists the first matches and how many more, then the number', () => {
    expect(previewLine(preview())).toBe('Matches 12 items: ABC-4, ABC-9, ABC-11, ABC-12, ABC-15 and 7 more. The number would be 12 sessions.');
  });

  it('is singular for one item and does not say "and 0 more"', () => {
    expect(previewLine(preview({ count: 1, value: 1, sampleKeys: ['ABC-4'], unit: null }))).toBe('Matches 1 item: ABC-4. The number would be 1.');
    expect(previewLine(preview({ count: 3, sampleKeys: ['A-1', 'A-2', 'A-3'], value: 3 }))).not.toMatch(/more/);
  });

  it('says so when nothing matches', () => {
    expect(previewLine(preview({ count: 0, sampleKeys: [], status: 'missing', value: null, reason: 'noData' }))).toBe(
      'Matches 0 items. This measure would show as missing.',
    );
  });

  it('says so when items match but none has a number', () => {
    const line = previewLine(preview({ count: 4, sampleKeys: ['A-1'], status: 'missing', value: null, reason: 'noData' }));
    expect(line).toMatch(/Matches 4 items: A-1 and 3 more\./);
    expect(line).toMatch(/None of them has a number to add up/);
  });

  it('explains the by-hand choice', () => {
    expect(previewLine(preview({ count: 0, sampleKeys: [], status: 'missing', value: null, reason: 'noValue' }))).toMatch(/enter this by hand/);
    expect(previewLine(preview({ count: 0, sampleKeys: [], status: 'ok', value: 7 }))).toBe('Entered by hand. Current value: 7 sessions.');
  });

  it('formats big numbers', () => {
    expect(valueWithUnit(1234.5, 'children')).toBe('1,234.5 children');
    expect(valueWithUnit(3, null)).toBe('3');
  });
});

describe('suggestion and definition text', () => {
  it('drops the date clause for a chip', () => {
    expect(shortSource(sessions)).toBe('Done items labeled tutoring');
    expect(shortSource({ kind: 'field', field: 'Pupils', agg: 'sum', filter: {}, windowOn: 'created' })).toBe('Sum of Pupils across all items');
    expect(shortSource({ kind: 'count', filter: { statusCategories: ['new', 'indeterminate'] }, windowOn: 'none' })).toBe('Open items');
    expect(shortSource({ kind: 'manual' })).toBe('Entered by hand. Cairn does not count this from Jira');
  });

  it('writes the chip with a match count', () => {
    expect(suggestionText(suggestion(12))).toBe('Done items labeled tutoring (12 matches)');
    expect(suggestionText(suggestion(1))).toBe('Done items labeled tutoring (1 match)');
  });

  it('shows the value, or the plain reason it is missing', () => {
    expect(measureValueText({ status: 'ok', value: 214, unit: 'children', reason: null })).toBe('214 children');
    expect(measureValueText({ status: 'missing', value: null, unit: 'children', reason: 'noData' })).toBe('No data in Jira yet');
    expect(measureValueText({ status: 'missing', value: null, unit: null, reason: 'noValue' })).toBe('Waiting for someone to enter it');
  });

  it('after saving: new number plus the refresh note when a report exists', () => {
    const saved = { status: 'ok' as const, value: 9, unit: 'sessions', reason: null, reportsToRefresh: ['community_foundation'], note: 'Refresh the report to update the page.' };
    expect(savedText('Sessions delivered', saved)).toBe('Sessions delivered now reads 9 sessions. Refresh the report to update the page.');
    expect(savedText('Sessions delivered', { ...saved, reportsToRefresh: [] })).toBe('Sessions delivered now reads 9 sessions. The next report you build will use it.');
    expect(savedText('Sessions delivered', { ...saved, status: 'missing', value: null, reason: 'noData' })).toBe(
      'Sessions delivered now shows as missing: no data in Jira yet. Refresh the report to update the page.',
    );
  });
});

describe('first-run nudge', () => {
  it('uses the agreed words', () => {
    expect(NUDGE_TEXT).toBe('Cairn did not find the labels it expects on this board. Pick yours in Measures.');
  });

  it('fires only when MORE than half of the required measures are missing', () => {
    const r = (status: 'ok' | 'missing', required = true) => ({ required, status });
    expect(needsMeasureNudge([])).toBe(false);
    expect(needsMeasureNudge([r('missing', false)])).toBe(false);
    expect(needsMeasureNudge([r('missing'), r('ok')])).toBe(false); // exactly half
    expect(needsMeasureNudge([r('missing'), r('missing'), r('ok')])).toBe(true);
    expect(needsMeasureNudge([r('missing'), r('ok', false), r('ok', false), r('ok', false)])).toBe(true); // optional ones do not count
    expect(needsMeasureNudge([r('ok'), r('ok')])).toBe(false);
  });

  it('loads the measures whenever a required measure is missing', () => {
    expect(likelyNeedsNudge({})).toBe(false);
    expect(likelyNeedsNudge({ a: { requiredTotal: 4, missing: [] } })).toBe(false);
    expect(likelyNeedsNudge({ a: { requiredTotal: 4, missing: [{}] } })).toBe(true);
    expect(likelyNeedsNudge({ a: { requiredTotal: 0, missing: [] }, b: { requiredTotal: 2, missing: [{}] } })).toBe(true);
  });

  it('ignores the four universal measures, which always have data, when deciding to nudge', () => {
    const rows = [
      { id: 'children_enrolled', required: true, status: 'missing' as const },
      { id: 'sessions_delivered', required: true, status: 'missing' as const },
      { id: 'work_completed', required: true, status: 'ok' as const },
      { id: 'work_added', required: true, status: 'ok' as const },
      { id: 'work_open', required: true, status: 'ok' as const },
      { id: 'contributors', required: true, status: 'ok' as const },
    ];
    expect(needsMeasureNudge(rows)).toBe(true);
    expect(needsMeasureNudge(rows.map((r) => (r.id === 'sessions_delivered' ? { ...r, status: 'ok' as const } : r)))).toBe(false);
  });

  it('offers the best suggestion for each missing required measure, at most three', () => {
    const rows = [
      row({ id: 'a', label: 'A' }),
      row({ id: 'b', label: 'B', status: 'ok', value: 1 }),
      row({ id: 'c', label: 'C', required: false }),
      row({ id: 'd', label: 'D', suggestions: [] }),
      row({ id: 'e', label: 'E', suggestions: [suggestion(5), suggestion(1)] }),
      row({ id: 'f', label: 'F' }),
      row({ id: 'g', label: 'G' }),
    ];
    const chips = nudgeChips(rows);
    expect(chips.map((c) => c.metricId)).toEqual(['a', 'e', 'f']);
    expect(chips[1]!.suggestion.matches).toBe(5);
    expect(nudgeChips(rows, 1)).toHaveLength(1);
    expect(nudgeChips([])).toEqual([]);
  });

  it('counts changed measures', () => {
    expect(customCount([{ isCustom: true }, { isCustom: false }, { isCustom: true }])).toBe(2);
  });
});

describe('form choices', () => {
  const scan: EpicScan = {
    labels: [
      { label: 'tutoring', count: 6 },
      { label: 'cairn-gap', count: 1 },
      { label: 'cairn-sample', count: 1 },
    ],
    types: [{ type: 'Session', count: 6 }],
    numericFields: [{ field: 'Pupils', count: 6 }],
  };

  it('offers the board labels with counts and hides Cairn\'s own', () => {
    expect(labelChoices(scan, [])).toEqual([{ label: 'tutoring (6)', value: 'tutoring' }]);
  });

  it('keeps a selected value that is not on the board, so a saved rule is never silently dropped', () => {
    expect(labelChoices(scan, ['gone'])).toContainEqual({ label: 'gone', value: 'gone' });
    expect(typeChoices(scan, ['session', 'Other'])).toEqual([
      { label: 'Session (6)', value: 'Session' },
      { label: 'Other', value: 'Other' },
    ]);
    expect(fieldChoices(scan, 'Participants')).toEqual([
      { label: 'Pupils (6)', value: 'Pupils' },
      { label: 'Participants', value: 'Participants' },
    ]);
    expect(fieldChoices(scan, 'Pupils')).toHaveLength(1);
  });

  it('shows the keep-as-is status choice only when the rule needs it', () => {
    expect(statusOptions('done').map((o) => o.value)).toEqual(['done', 'open', 'any']);
    expect(statusOptions('keep').map((o) => o.value)).toEqual(['done', 'open', 'any', 'keep']);
  });

  it('every visible string is US English, sentence case words, no em dashes, no jargon', () => {
    const all = [
      ...HOW_OPTIONS.map((o) => o.label),
      ...statusOptions('keep').map((o) => o.label),
      ...WINDOW_OPTIONS.map((o) => o.label),
      ...AGG_OPTIONS.map((o) => o.label),
      ...LABEL_MODE_OPTIONS.map((o) => o.label),
      MANUAL_NOTE,
      NO_NUMBER_FIELDS_NOTE,
      NUDGE_TEXT,
    ];
    for (const s of all) {
      expect(s).not.toMatch(/—|–/);
      expect(s).not.toMatch(/metric|labeled/i);
    }
    expect(HOW_OPTIONS.map((o) => o.value)).toEqual(['count', 'field', 'people', 'manual']);
  });
});

describe('savedText after a reset', () => {
  it('says the measure is back to the default instead of reading like a save', () => {
    const t = savedText('Sessions delivered', { status: 'ok', value: 15, unit: 'sessions', reason: null, reportsToRefresh: [], note: '' } as never, true);
    expect(t).toBe("Sessions delivered is back to Cairn's default and now reads 15 sessions. The next report you build will use it.");
  });
});
