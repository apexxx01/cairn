/**
 * Copy and pure helpers for the Measures section of the Grant card. No Forge, React or clock imports,
 * so everything here is unit tested (test/measures-copy.test.ts).
 */
import type { MetricSource } from '../core/contracts';
import { describeMeasureSource, type EpicScan, type FormHow, type FormStatus, type MeasureForm, type Suggestion } from '../core/measures';
import { UNIVERSAL_METRIC_IDS } from '../core/profiles';
import { countOf, formatValue, reasonText, unitFor } from './copy';

// ---------------------------------------------------------------------------
// Resolver response shapes (mirror src/service.ts)
// ---------------------------------------------------------------------------

export interface MeasureRowView {
  id: string;
  label: string;
  unit: string | null;
  required: boolean;
  status: 'ok' | 'missing';
  value: number | null;
  reason: string | null;
  describe: string;
  source: MetricSource;
  evidenceUrl: string | null;
  evidenceJql: string | null;
  suggestions: Suggestion[];
  isCustom: boolean;
}

export interface MeasuresView {
  measures: MeasureRowView[];
  scan: EpicScan;
  periodLabel: string;
}

export interface PreviewView {
  status: 'ok' | 'missing';
  value: number | null;
  reason: string | null;
  count: number;
  sampleKeys: string[];
  evidenceUrl: string | null;
  evidenceJql: string | null;
  describe: string;
  unit: string | null;
}

export interface SavedView extends PreviewView {
  isCustom: boolean;
  reportsToRefresh: string[];
  note: string;
}

// ---------------------------------------------------------------------------
// Numbers and sentences
// ---------------------------------------------------------------------------

/** "214 children", or just "214" when the measure has no unit. */
export function valueWithUnit(value: number, unit: string | null): string {
  return unit ? `${formatValue(value)} ${unitFor(value, unit)}` : formatValue(value);
}

/** What the live preview says under the form. */
export function previewLine(p: PreviewView): string {
  if (p.reason === 'noValue') return 'You will enter this by hand. It shows as missing until a value is entered.';
  if (p.count === 0) {
    if (p.status === 'ok' && p.value !== null) return `Entered by hand. Current value: ${valueWithUnit(p.value, p.unit)}.`;
    return 'Matches 0 items. This measure would show as missing.';
  }
  const more = p.count - p.sampleKeys.length;
  const keys = p.sampleKeys.length > 0 ? `: ${p.sampleKeys.join(', ')}${more > 0 ? ` and ${more} more` : ''}` : '';
  let text = `Matches ${countOf(p.count, 'item', 'items')}${keys}.`;
  if (p.status === 'ok' && p.value !== null) text += ` The number would be ${valueWithUnit(p.value, p.unit)}.`;
  else text += ' None of them has a number to add up, so it would show as missing.';
  return text;
}

/** The condition part of a definition, without the date clause: "Done items labeled tutoring". */
export function shortSource(source: MetricSource): string {
  return describeMeasureSource(source).replace(/, (counted by|regardless of) .*$/, '').replace(/\.$/, '');
}

/** One suggestion chip: "Done items labeled tutoring (12 matches)". */
export function suggestionText(s: Suggestion): string {
  return `${shortSource(s.source)} (${s.matches} ${s.matches === 1 ? 'match' : 'matches'})`;
}

/** Value column of the measures list. */
export function measureValueText(row: Pick<MeasureRowView, 'status' | 'value' | 'unit' | 'reason'>): string {
  if (row.status === 'ok' && row.value !== null) return valueWithUnit(row.value, row.unit);
  return reasonText(row.reason);
}

function lowerFirst(s: string): string {
  return s.length === 0 ? s : s.charAt(0).toLowerCase() + s.slice(1);
}

/** After Save or Reset: the new number, then what to do about reports that were already built. */
export function savedText(
  label: string,
  saved: Pick<SavedView, 'status' | 'value' | 'unit' | 'reason' | 'reportsToRefresh' | 'note'>,
  wasReset = false,
): string {
  const lead = wasReset ? `${label} is back to Cairn's default and` : label;
  const now =
    saved.status === 'ok' && saved.value !== null
      ? `${lead} now reads ${valueWithUnit(saved.value, saved.unit)}.`
      : `${lead} now shows as missing: ${lowerFirst(reasonText(saved.reason))}.`;
  const next = saved.reportsToRefresh.length > 0 ? saved.note : 'The next report you build will use it.';
  return `${now} ${next}`;
}

export const NUDGE_TEXT = 'Cairn did not find the labels it expects on this board. Pick yours in Measures.';

// ---------------------------------------------------------------------------
// First-run nudge
// ---------------------------------------------------------------------------

/**
 * More than half of the funder-specific required measures are missing. The four universal measures (work completed,
 * added, still open, people involved) need no conventions, so they would hide the problem on a board that uses none
 * of Cairn's labels.
 */
export function needsMeasureNudge(rows: Array<Pick<MeasureRowView, 'required' | 'status'> & { id?: string }>): boolean {
  const required = rows.filter((r) => r.required && !(r.id && UNIVERSAL_METRIC_IDS.includes(r.id)));
  if (required.length === 0) return false;
  const missing = required.filter((r) => r.status === 'missing').length;
  return missing * 2 > required.length;
}

/**
 * Cheap check from the panel's readiness numbers, before the measures are loaded: worth fetching them now?
 * (Required items are counted per funder here, which is close enough to decide whether to look.)
 */
export function likelyNeedsNudge(readiness: Record<string, { requiredTotal: number; missing: unknown[] }>): boolean {
  // Any gap is worth a look: needsMeasureNudge makes the precise call once the measures are loaded.
  return Object.values(readiness).some((r) => r.requiredTotal > 0 && r.missing.length > 0);
}

export interface NudgeChip {
  metricId: string;
  label: string;
  suggestion: Suggestion;
}

/** The best suggestion for each missing required measure, at most `max`, in list order. */
export function nudgeChips(rows: MeasureRowView[], max = 3): NudgeChip[] {
  const out: NudgeChip[] = [];
  for (const r of rows) {
    if (out.length >= max) break;
    if (!r.required || r.status !== 'missing') continue;
    const best = r.suggestions[0];
    if (best) out.push({ metricId: r.id, label: r.label, suggestion: best });
  }
  return out;
}

export function customCount(rows: Array<Pick<MeasureRowView, 'isCustom'>>): number {
  return rows.filter((r) => r.isCustom).length;
}

// ---------------------------------------------------------------------------
// Form choices
// ---------------------------------------------------------------------------

export const HOW_OPTIONS: Array<{ label: string; value: FormHow }> = [
  { label: 'Count items', value: 'count' },
  { label: 'Add up a number field', value: 'field' },
  { label: 'Count different people', value: 'people' },
  { label: 'I will enter it by hand', value: 'manual' },
];

export function statusOptions(current: FormStatus): Array<{ label: string; value: FormStatus }> {
  const base: Array<{ label: string; value: FormStatus }> = [
    { label: 'Done only', value: 'done' },
    { label: 'Open only (to do or in progress)', value: 'open' },
    { label: 'Any status', value: 'any' },
  ];
  return current === 'keep' ? [...base, { label: 'Keep the current status rule', value: 'keep' }] : base;
}

export const WINDOW_OPTIONS: Array<{ label: string; value: MeasureForm['window'] }> = [
  { label: 'By the date it was resolved', value: 'resolved' },
  { label: 'By the date it was created', value: 'created' },
  { label: 'Not by date', value: 'none' },
];

export const AGG_OPTIONS: Array<{ label: string; value: MeasureForm['agg'] }> = [
  { label: 'Total', value: 'sum' },
  { label: 'Average', value: 'avg' },
  { label: 'Highest', value: 'max' },
];

export const LABEL_MODE_OPTIONS: Array<{ label: string; value: MeasureForm['labelMode'] }> = [
  { label: 'Any of these labels', value: 'any' },
  { label: 'All of these labels', value: 'all' },
];

/** Labels Cairn adds itself are not worth offering as a way to count the user's work. */
const HIDDEN_LABELS = new Set(['cairn-gap', 'cairn-sample']);

export function labelChoices(scan: EpicScan, selected: string[]): Array<{ label: string; value: string }> {
  const out = scan.labels.filter((l) => !HIDDEN_LABELS.has(l.label)).map((l) => ({ label: `${l.label} (${l.count})`, value: l.label }));
  for (const s of selected) if (!out.some((o) => o.value === s)) out.push({ label: s, value: s });
  return out;
}

export function typeChoices(scan: EpicScan, selected: string[]): Array<{ label: string; value: string }> {
  const out = scan.types.map((t) => ({ label: `${t.type} (${t.count})`, value: t.type }));
  for (const s of selected) if (!out.some((o) => o.value.toLowerCase() === s.toLowerCase())) out.push({ label: s, value: s });
  return out;
}

export function fieldChoices(scan: EpicScan, selected: string): Array<{ label: string; value: string }> {
  const out = scan.numericFields.map((f) => ({ label: `${f.field} (${f.count})`, value: f.field }));
  if (selected && !out.some((o) => o.value === selected)) out.push({ label: selected, value: selected });
  return out;
}

export const MANUAL_NOTE = 'For numbers Jira cannot count, like a CRM export or a paper sign-in sheet. The report says it was entered by hand, by whom and when, so nobody mistakes it for a Jira count.';
export const NO_NUMBER_FIELDS_NOTE = 'No number fields were found on the work in this epic.';
