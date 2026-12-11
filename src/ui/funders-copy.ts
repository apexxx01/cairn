/**
 * Copy and pure helpers for "Add a funder" (the dialog and the list in the setup form).
 * No Forge, React or clock imports, so everything here is unit tested (test/funders-copy.test.ts).
 * Tone: plain words for a grant writer. A funder is a funder, never a "template".
 */
import {
  CUSTOM_ID_PATTERN,
  MAX_CUSTOM_FUNDERS,
  MAX_FUNDER_NAME,
  MAX_LABEL,
  MAX_MEASURES,
  MAX_QUESTION,
  MAX_QUESTIONS,
  validateCustomFunder,
} from '../core/customFunders';
import { METRIC_LIBRARY, UNIVERSAL_METRIC_IDS } from '../core/profiles';
import { countOf } from './copy';
import type { ProfileOption } from './copy';

// ---------------------------------------------------------------------------
// Words
// ---------------------------------------------------------------------------

export const ADD_BUTTON = 'Add a funder';
export const ADD_TITLE = 'Add a funder';
export const ADD_INTRO =
  "Tell Cairn what this funder asks for. Pick the figures from Cairn's list, use the funder's own wording if it differs, and add any written questions from their form.";
export const EMPTY_NOTE =
  "Report to a funder that isn't on the list? Add it with the figures it asks for and its own written questions. It works like the others: build the report, refresh it, check it.";
export const NAME_LABEL = 'Funder name';
export const NAME_HELP = 'Shown in the report title, like "Reading Buddies: Hope Trust report".';
export const NAME_PLACEHOLDER = 'e.g. Hope Trust annual return';
export const MEASURES_LABEL = 'Which figures does the funder ask for?';
export const MEASURES_HELP = "Cairn counts these from the work in your epic. Pick as many as the funder's form needs.";
export const MEASURES_PLACEHOLDER = 'Choose figures';
export const MEASURES_EMPTY = 'No figures chosen yet. Pick at least one above.';
export const WORDING_LABEL = "The funder's wording";
export const REQUIRED_LABEL = 'The funder requires this figure';
export const REQUIRED_HELP = 'A required figure that Jira cannot back yet shows up as missing, so someone can add it before the deadline.';
export const QUESTIONS_LABEL = 'Written questions (optional)';
export const QUESTIONS_HELP = 'Questions from the funder that you answer in your own words. Each one gets its own heading on the report page.';
export const QUESTION_PLACEHOLDER = 'e.g. Tell us about one child whose reading grew this year.';
export const ADD_QUESTION = 'Add a question';
export const SUBMIT_LABEL = 'Add funder';
export const CANCEL_LABEL = 'Cancel';
export const YOURS_HEADING = 'Funders you added';
export const SAVING_LABEL = 'Adding the funder';

export const countText = (n: number, max: number): string => `${n} of ${max}`;

export const addedNotice = (name: string): string => `${name} is added and selected in the funder list above. Save the set-up to start building its report.`;
export const removedNotice = (name: string): string => `${name} is removed from your funders. Reports already built stay in Confluence.`;
export const removeAsk = (name: string): string => `Remove ${name}? Reports already built stay in Confluence.`;
export const limitNote = `You can add up to ${MAX_CUSTOM_FUNDERS} funders. Remove one you no longer report to before adding another.`;

/** "3 figures, 1 written question" */
export function describeFunder(p: Pick<ProfileOption, 'measureCount' | 'questionCount'>): string {
  const m = p.measureCount ?? 0;
  const q = p.questionCount ?? 0;
  return q > 0 ? `${countOf(m, 'figure', 'figures')}, ${countOf(q, 'written question', 'written questions')}` : countOf(m, 'figure', 'figures');
}

// ---------------------------------------------------------------------------
// The funders already on the site, from the epic card's state
// ---------------------------------------------------------------------------

export const customProfiles = (profiles: readonly ProfileOption[]): ProfileOption[] => profiles.filter((p) => p.custom === true);
export const canAddMore = (profiles: readonly ProfileOption[]): boolean => customProfiles(profiles).length < MAX_CUSTOM_FUNDERS;

/** What the funder picker shows: the funder's name, marked when the user added it. */
export const pickerLabel = (p: Pick<ProfileOption, 'shortName' | 'custom'>): string => (p.custom ? `${p.shortName} (yours)` : p.shortName);

// ---------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------

export interface MeasureChoice {
  metricId: string;
  label: string;
  required: boolean;
}

export interface FunderForm {
  name: string;
  measures: MeasureChoice[];
  questions: string[];
}

export const emptyForm = (): FunderForm => ({ name: '', measures: [], questions: [] });

export interface MeasureOption {
  label: string;
  value: string;
}

/** The library's measures as the picker lists them: program measures first, then the ones every epic can answer. */
export function measureOptions(): MeasureOption[] {
  const all = Object.values(METRIC_LIBRARY);
  const ordered = [...all.filter((d) => !UNIVERSAL_METRIC_IDS.includes(d.id)), ...all.filter((d) => UNIVERSAL_METRIC_IDS.includes(d.id))];
  return ordered.map((d) => ({ label: d.unit ? `${d.label} (${d.unit})` : d.label, value: d.id }));
}

export const libraryLabel = (metricId: string): string => METRIC_LIBRARY[metricId]?.label ?? metricId;
export const libraryNote = (metricId: string): string => METRIC_LIBRARY[metricId]?.description ?? '';

/** The picker's selection (in the order chosen) as form rows, keeping the wording and tick of any measure that stays. */
export function withChosen(form: FunderForm, chosenIds: readonly string[]): FunderForm {
  const measures = chosenIds
    .filter((id, i) => chosenIds.indexOf(id) === i && Object.prototype.hasOwnProperty.call(METRIC_LIBRARY, id))
    .slice(0, MAX_MEASURES)
    .map((id) => form.measures.find((m) => m.metricId === id) ?? { metricId: id, label: '', required: true });
  return { ...form, measures };
}

export const setWording = (form: FunderForm, metricId: string, label: string): FunderForm => ({
  ...form,
  measures: form.measures.map((m) => (m.metricId === metricId ? { ...m, label } : m)),
});
export const setRequired = (form: FunderForm, metricId: string, required: boolean): FunderForm => ({
  ...form,
  measures: form.measures.map((m) => (m.metricId === metricId ? { ...m, required } : m)),
});
export const setQuestion = (form: FunderForm, index: number, text: string): FunderForm => ({
  ...form,
  questions: form.questions.map((q, i) => (i === index ? text : q)),
});
export const addQuestion = (form: FunderForm): FunderForm =>
  form.questions.length >= MAX_QUESTIONS ? form : { ...form, questions: [...form.questions, ''] };
export const removeQuestion = (form: FunderForm, index: number): FunderForm => ({ ...form, questions: form.questions.filter((_, i) => i !== index) });

/** What the resolver takes. Blank questions are dropped here so an empty box never counts against the limit. */
export function toPayload(form: FunderForm): { name: string; measures: Array<{ metricId: string; label?: string; required: boolean }>; questions: string[] } {
  return {
    name: form.name,
    measures: form.measures.map((m) => ({ metricId: m.metricId, required: m.required, ...(m.label.trim() ? { label: m.label } : {}) })),
    questions: form.questions.filter((q) => q.trim().length > 0),
  };
}

export interface FormProblems {
  /** First problem to show under the funder name. */
  name: string | null;
  measures: string | null;
  /** Keyed by the measure's id. */
  wording: Record<string, string>;
  /** Keyed by the position in the form (blank boxes are counted, so a message lands under the box that caused it). */
  questions: Record<number, string>;
  count: number;
}

/**
 * The same check the server runs, so a mistake shows up before the person presses Add. The server checks again;
 * this is only for being helpful. `existing` are the funders already on the site (for the duplicate-name check).
 */
export function formProblems(form: FunderForm, existing: ReadonlyArray<Pick<ProfileOption, 'id' | 'name' | 'shortName'>>): FormProblems {
  const out: FormProblems = { name: null, measures: null, wording: {}, questions: {}, count: 0 };
  const payload = toPayload(form);
  const v = validateCustomFunder(payload, { id: 'custom_00000000', existing: existing.filter((e) => CUSTOM_ID_PATTERN.test(e.id)) });
  if (v.ok) return out;
  // Questions are sent without their blank boxes, so map a message back to the box it came from.
  const filled = form.questions.map((q, i) => ({ q, i })).filter((x) => x.q.trim().length > 0);
  for (const p of v.problems) {
    out.count++;
    const parts = p.field.split('.');
    if (parts[0] === 'name' || parts[0] === 'id') out.name ??= p.message;
    else if (parts[0] === 'measures' && parts.length === 1) out.measures ??= p.message;
    else if (parts[0] === 'measures') {
      const id = form.measures[Number(parts[1])]?.metricId;
      if (id) out.wording[id] ??= p.message;
      else out.measures ??= p.message;
    } else if (parts[0] === 'questions' && parts.length === 1) out.questions[-1] ??= p.message;
    else if (parts[0] === 'questions') {
      const box = filled[Number(parts[1])]?.i;
      if (box !== undefined) out.questions[box] ??= p.message;
    }
  }
  return out;
}

export const limits = { name: MAX_FUNDER_NAME, label: MAX_LABEL, question: MAX_QUESTION, questions: MAX_QUESTIONS, measures: MAX_MEASURES } as const;
